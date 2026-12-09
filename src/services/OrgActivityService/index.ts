import { EventEmitter } from "node:events";
import { Prisma, logPrismaError } from "@/utils/prisma";
import type { OrgPermission } from "@/services/OrganizationService/permissions";

/**
 * OrgActivityService, the activity heartbeat of an organization.
 *
 * Every meaningful org mutation records one row (fire-and-forget: recording
 * never throws into the caller's happy path) and emits it on an in-process
 * bus that the HQ SSE stream fans out to connected members. Presence is an
 * in-memory TTL map broadcast on the same bus. Single-process only, matches
 * the shipped spectator pattern; revisit for multi-instance deploys.
 *
 * The feed doubles as the organization's audit log, so two rules hold here
 * rather than at each surface: administrative categories are readable only by
 * the people who can perform them, and a privileged mutation carries the
 * before/after values it changed. "Someone updated permissions" is not an
 * audit trail, "who changed what, from what, to what" is.
 */

export type OrgActivityCategory =
    | "members"
    | "marketplace"
    | "workspace"
    | "projects"
    | "docs"
    | "assets"
    | "settings"
    | "general";

export const ORG_ACTIVITY_CATEGORIES: OrgActivityCategory[] = [
    "members",
    "marketplace",
    "workspace",
    "projects",
    "docs",
    "assets",
    "settings",
    "general",
];

/**
 * Categories that record who holds power in the organization and how it is
 * configured. A plain member may work in the org without being handed its
 * administrative history, so each of these needs the permission that performs
 * the mutation in the first place.
 */
export const PRIVILEGED_ACTIVITY_CATEGORIES: Partial<
    Record<OrgActivityCategory, OrgPermission>
> = {
    members: "org.members.manage",
    settings: "org.manage",
};

export const isOrgActivityCategory = (
    value: unknown,
): value is OrgActivityCategory =>
    typeof value === "string" &&
    (ORG_ACTIVITY_CATEGORIES as string[]).includes(value);

/** Categories a viewer holding `permissions` may read. Least privilege when
 *  the caller passes nothing, so a surface that forgets to say who is looking
 *  under-reports rather than leaks. */
export const visibleActivityCategories = (
    permissions?: ReadonlySet<OrgPermission>,
): OrgActivityCategory[] =>
    ORG_ACTIVITY_CATEGORIES.filter((category) => {
        const required = PRIVILEGED_ACTIVITY_CATEGORIES[category];
        return !required || Boolean(permissions?.has(required));
    });

/** One field a privileged mutation changed, in display form. */
export type OrgActivityChange = {
    field: string;
    label: string;
    before: string | null;
    after: string | null;
};

export type OrgActivityInput = {
    orgId: string;
    actorId: string;
    action: string;
    category?: OrgActivityCategory;
    targetId?: string | null;
    targetLabel?: string | null;
    targetHref?: string | null;
    metadata?: Record<string, unknown> | null;
    /** What the mutation changed. Pass `diffOrgActivityChanges(before, after)`. */
    changes?: OrgActivityChange[] | null;
};

export type OrgActivityEntry = {
    id: string;
    orgId: string;
    actorId: string;
    action: string;
    category: string;
    targetId: string | null;
    targetLabel: string | null;
    targetHref: string | null;
    metadata: Record<string, unknown> | null;
    /** Empty for the many actions that carry no field-level delta. */
    changes: OrgActivityChange[];
    createdAt: string; // ISO on the wire
};

export type OrgPresencePayload = {
    orgId: string;
    online: string[];
};

class OrgActivityBus extends EventEmitter {}
export const orgActivityBus = new OrgActivityBus();
orgActivityBus.setMaxListeners(0);

const BUFFER_LIMIT = 60;
const buffers = new Map<string, OrgActivityEntry[]>();

const PRESENCE_TTL_MS = 60_000;
const presence = new Map<string, Map<string, number>>();

/** Shallow-sanitize metadata so nothing unserializable or oversized lands in
 *  the Json column or the SSE payload. */
const sanitizeMetadata = (
    meta: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null => {
    if (!meta || typeof meta !== "object") return null;
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, value] of Object.entries(meta)) {
        if (count >= 20) break;
        if (value === null || value === undefined) continue;
        if (typeof value === "string") {
            out[key] = value.slice(0, 400);
        } else if (typeof value === "number" || typeof value === "boolean") {
            out[key] = value;
        } else {
            continue;
        }
        count += 1;
    }
    return Object.keys(out).length ? out : null;
};

/** Fields beyond this are almost certainly a whole record being dumped in. */
const MAX_CHANGES = 12;

const humanizeField = (field: string): string => {
    const spaced = field
        .replace(/[_.]+/g, " ")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .trim();
    return spaced ? spaced[0]!.toUpperCase() + spaced.slice(1) : field;
};

/** Render one value for the audit line. Arrays (permission sets, skills) are
 *  joined rather than dropped, they are exactly what a manager needs to see. */
const changeValue = (value: unknown): string | null => {
    if (value === null || value === undefined || value === "") return null;
    if (Array.isArray(value)) {
        const parts = value
            .filter(
                (item) =>
                    typeof item === "string" ||
                    typeof item === "number" ||
                    typeof item === "boolean",
            )
            .map((item) => String(item));
        return parts.length ? parts.join(", ").slice(0, 200) : null;
    }
    if (value instanceof Date) return value.toISOString();
    if (typeof value === "boolean") return value ? "on" : "off";
    if (typeof value === "number") return String(value);
    if (typeof value === "string") return value.slice(0, 200);
    return null;
};

/**
 * Build the delta a mutation should record. Unchanged fields are dropped, so a
 * settings save that only moved the tagline records only the tagline.
 */
export const diffOrgActivityChanges = (
    before: Record<string, unknown> | null | undefined,
    after: Record<string, unknown> | null | undefined,
    labels?: Record<string, string>,
): OrgActivityChange[] => {
    // A string would enumerate as character indices, which is how you end up
    // with an audit line reading "0: a → b".
    const fieldsOf = (value: unknown) =>
        value && typeof value === "object" && !Array.isArray(value)
            ? Object.keys(value as Record<string, unknown>)
            : [];
    const fields = new Set([...fieldsOf(before), ...fieldsOf(after)]);
    const out: OrgActivityChange[] = [];
    for (const field of fields) {
        if (out.length >= MAX_CHANGES) break;
        const from = changeValue(before?.[field]);
        const to = changeValue(after?.[field]);
        if (from === to) continue;
        out.push({
            field,
            label: labels?.[field] ?? humanizeField(field),
            before: from,
            after: to,
        });
    }
    return out;
};

const sanitizeChanges = (
    changes: OrgActivityChange[] | null | undefined,
): OrgActivityChange[] => {
    if (!Array.isArray(changes)) return [];
    const out: OrgActivityChange[] = [];
    for (const change of changes) {
        if (out.length >= MAX_CHANGES) break;
        if (!change || typeof change.field !== "string" || !change.field) continue;
        const before = changeValue(change.before);
        const after = changeValue(change.after);
        if (before === after) continue;
        out.push({
            field: change.field.slice(0, 60),
            label: (change.label || humanizeField(change.field)).slice(0, 60),
            before,
            after,
        });
    }
    return out;
};

const readChanges = (metadata: unknown): OrgActivityChange[] =>
    metadata && typeof metadata === "object"
        ? sanitizeChanges(
              (metadata as { changes?: OrgActivityChange[] }).changes ?? null,
          )
        : [];

type OrgActivityRow = {
    id: string;
    orgId: string;
    actorId: string;
    action: string;
    category: string;
    targetId: string | null;
    targetLabel: string | null;
    targetHref: string | null;
    metadata: unknown;
    createdAt: Date;
};

const toEntry = (row: OrgActivityRow): OrgActivityEntry => ({
    id: row.id,
    orgId: row.orgId,
    actorId: row.actorId,
    action: row.action,
    category: row.category,
    targetId: row.targetId ?? null,
    targetLabel: row.targetLabel ?? null,
    targetHref: row.targetHref ?? null,
    metadata:
        row.metadata && typeof row.metadata === "object"
            ? (row.metadata as Record<string, unknown>)
            : null,
    changes: readChanges(row.metadata),
    createdAt: new Date(row.createdAt).toISOString(),
});

const pushBuffer = (entry: OrgActivityEntry) => {
    const list = buffers.get(entry.orgId) ?? [];
    list.push(entry);
    if (list.length > BUFFER_LIMIT) list.splice(0, list.length - BUFFER_LIMIT);
    buffers.set(entry.orgId, list);
};

/** Record an org activity. Never throws, a failed write must not break the
 *  mutation that triggered it. Returns the entry (or null on failure). */
export const recordOrgActivity = async (
    input: OrgActivityInput,
): Promise<OrgActivityEntry | null> => {
    if (!input.orgId || !input.action) return null;
    try {
        // A caller may hand over a typed delta or the two states it diffed from;
        // either way the delta is what gets stored, because sanitizeMetadata
        // drops nested objects and the "who changed what" would vanish with them.
        const meta = input.metadata ?? null;
        const changes = input.changes
            ? sanitizeChanges(input.changes)
            : diffOrgActivityChanges(
                  meta?.before as Record<string, unknown> | undefined,
                  meta?.after as Record<string, unknown> | undefined,
              );
        const scalars = sanitizeMetadata(meta);
        const metadata =
            changes.length || scalars
                ? { ...(scalars ?? {}), ...(changes.length ? { changes } : {}) }
                : null;

        const row = (await Prisma.orgActivity.create({
            data: {
                orgId: input.orgId,
                actorId: input.actorId,
                action: input.action,
                category: input.category ?? "general",
                targetId: input.targetId ?? null,
                targetLabel: input.targetLabel ?? null,
                targetHref: input.targetHref ?? null,
                // Json column, the codebase casts dynamic objects `as any`.
                metadata: (metadata ?? undefined) as never,
            },
        })) as OrgActivityRow;
        const entry = toEntry(row);
        pushBuffer(entry);
        orgActivityBus.emit("activity", entry);
        return entry;
    } catch (error) {
        try {
            logPrismaError("OrgActivityService.recordOrgActivity", error);
        } catch {
            /* logging is best-effort */
        }
        return null;
    }
};

/** Fire-and-forget wrapper for call sites that don't want to await. */
export const emitOrgActivity = (input: OrgActivityInput): void => {
    void recordOrgActivity(input);
};

export type OrgActivityQuery = {
    limit?: number;
    /** Rows to skip, for paging back through the log. */
    offset?: number;
    /** Restrict to one category. Ignored when the viewer may not read it. */
    category?: string;
    /** Effective org permissions of the person reading. See
     *  visibleActivityCategories: omitting this means least privilege. */
    viewerPermissions?: ReadonlySet<OrgPermission>;
    /** Oldest instant the viewer's plan lets them see. null = no floor. */
    since?: Date | null;
};

const MAX_ACTIVITY_PAGE = 200;

const clampLimit = (limit: number | undefined, fallback: number) =>
    Math.min(Math.max(Math.trunc(limit ?? fallback) || fallback, 1), MAX_ACTIVITY_PAGE);

const queryCategories = (opts?: OrgActivityQuery): OrgActivityCategory[] => {
    const visible = visibleActivityCategories(opts?.viewerPermissions);
    return opts?.category
        ? visible.filter((category) => category === opts.category)
        : visible;
};

/**
 * The filter belongs in the query, not in memory. Taking the newest N rows and
 * then filtering them was a silent liar: any org busy enough to push its member
 * changes past the window answered "no activity" for the members filter while
 * the rows sat in the table. Both indexes on OrgActivity cover this.
 */
const activityWhere = (orgId: string, opts?: OrgActivityQuery) => {
    const where: Record<string, unknown> = {
        orgId,
        category: { in: queryCategories(opts) },
    };
    if (opts?.since) where.createdAt = { gte: opts.since };
    return where;
};

export const listOrgActivity = async (
    orgId: string,
    opts?: OrgActivityQuery,
): Promise<OrgActivityEntry[]> => {
    if (!orgId) return [];
    const allowed = new Set<string>(queryCategories(opts));
    if (!allowed.size) return [];
    const offset = Math.max(Math.trunc(opts?.offset ?? 0) || 0, 0);
    const rows = (await Prisma.orgActivity.findMany({
        where: activityWhere(orgId, opts),
        orderBy: { createdAt: "desc" },
        take: clampLimit(opts?.limit, 40),
        ...(offset ? { skip: offset } : {}),
    })) as OrgActivityRow[];
    // Belt and braces: this feed is now an access-controlled surface, so it
    // re-checks the two things a permissive engine could get wrong.
    return rows
        .filter((row) => row.orgId === orgId && allowed.has(row.category))
        .map(toEntry);
};

export const countOrgActivity = async (
    orgId: string,
    opts?: OrgActivityQuery,
): Promise<number> => {
    if (!orgId || !queryCategories(opts).length) return 0;
    return Prisma.orgActivity.count({ where: activityWhere(orgId, opts) });
};

export type OrgActivityPage = {
    entries: OrgActivityEntry[];
    /** Rows matching the filter inside the retention window. */
    total: number;
    /** Rows the plan's retention window hides. 0 when history is unlimited. */
    hiddenByRetention: number;
    offset: number;
    limit: number;
    hasMore: boolean;
};

/** One page of the log plus the counts a paginated, retention-limited page has
 *  to state out loud. */
export const listOrgActivityPage = async (
    orgId: string,
    opts?: OrgActivityQuery,
): Promise<OrgActivityPage> => {
    const limit = clampLimit(opts?.limit, 25);
    const offset = Math.max(Math.trunc(opts?.offset ?? 0) || 0, 0);
    const [entries, total, allTime] = await Promise.all([
        listOrgActivity(orgId, { ...opts, limit, offset }),
        countOrgActivity(orgId, opts),
        opts?.since
            ? countOrgActivity(orgId, { ...opts, since: null })
            : Promise.resolve(0),
    ]);
    return {
        entries,
        total,
        hiddenByRetention: opts?.since ? Math.max(allTime - total, 0) : 0,
        offset,
        limit,
        hasMore: offset + entries.length < total,
    };
};

/** Row counts per category for the filter chips, so the page never offers a
 *  filter that leads to an empty screen. */
export const countOrgActivityByCategory = async (
    orgId: string,
    opts?: OrgActivityQuery,
): Promise<Record<string, number>> => {
    const categories = queryCategories({ ...opts, category: undefined });
    const counts = await Promise.all(
        categories.map((category) =>
            countOrgActivity(orgId, { ...opts, category }),
        ),
    );
    const out: Record<string, number> = {};
    categories.forEach((category, index) => {
        out[category] = counts[index] ?? 0;
    });
    return out;
};

export const bufferedOrgActivity = (orgId: string): OrgActivityEntry[] =>
    buffers.get(orgId) ?? [];

// -------------------------------------------------------------- presence

export const onlineUserIds = (orgId: string): string[] => {
    const map = presence.get(orgId);
    if (!map) return [];
    const cutoff = Date.now() - PRESENCE_TTL_MS;
    const out: string[] = [];
    for (const [userId, ts] of map) {
        if (ts >= cutoff) out.push(userId);
        else map.delete(userId);
    }
    return out;
};

/** Heartbeat: mark a member present, persist lastSeenAt (best-effort), and
 *  broadcast the fresh online roster on the activity bus. */
export const markPresence = (orgId: string, userId: string): string[] => {
    let map = presence.get(orgId);
    if (!map) {
        map = new Map();
        presence.set(orgId, map);
    }
    const wasOffline = !map.has(userId);
    map.set(userId, Date.now());
    // Persist lastSeenAt without blocking the ping response.
    void Prisma.orgMembership
        .update({
            where: { orgId_userId: { orgId, userId } },
            data: { lastSeenAt: new Date() },
        })
        .catch(() => {
            /* actor may be owner-without-membership or a stale row */
        });
    const online = onlineUserIds(orgId);
    if (wasOffline) {
        orgActivityBus.emit("presence", { orgId, online } as OrgPresencePayload);
    }
    return online;
};
