import { Prisma } from "@/utils/prisma";
import {
    cleanBlockUrl,
    cleanShortText,
    getWorkspaceDocument,
    type WorkspaceDocumentRecord,
} from "./index";

/** Living Documents, the optional structured envelope on a document.
 *
 *  A document stays a plain document; this layer adds OPTIONAL structure
 *  (status, roles, decision log, references, dependencies, workspace links,
 *  sharing permissions) stored as one stringified-JSON column (livingJson).
 *  Everything here follows the repo's JSON-in-string rules: clamp/allowlist
 *  on write (invalid -> reject, never destroy), try/catch + shape-check on
 *  read (malformed -> null, never throw).
 *
 *  The envelope is SERVER-authoritative and saved through its own endpoint;
 *  it never rides the world autosave, so suggestion applies and structure
 *  edits can't be clobbered by a stale block-payload save.
 *
 *  Permissions deliberately reuse the EXISTING workspace access model
 *  (case membership via resolveMiddlemanCaseAccess, org RBAC via
 *  OrganizationService) instead of a parallel per-user ACL: a doc opts in
 *  to sharing with its linked workspace, and what participants may do is
 *  a handful of booleans resolved against their case role.
 */

export const LIVING_STATUS_KEYS = [
    "draft",
    "in_review",
    "approved",
    "deprecated",
    "archived",
] as const;
export type LivingStatus = (typeof LIVING_STATUS_KEYS)[number];

export const LIVING_REFERENCE_KINDS = [
    "task",
    "doc",
    "workspace",
    "asset",
    "github",
    "figma",
    "discord",
    "url",
] as const;

export const LIVING_DEPENDENCY_RELS = [
    "depends_on",
    "supersedes",
    "replaces",
    "blocks",
] as const;

const LIVING_DEPENDENCY_KINDS = new Set(["doc", "task", "url"]);

const ROLES_MAX = 20;
const DECISIONS_MAX = 100;
const REFERENCES_MAX = 100;
const DEPENDENCIES_MAX = 50;
const TASK_LINKS_MAX = 50;
const ID_MAX = 128; // VinDB ids are verbatim (may contain spaces); over-long ids are dropped, never truncated.
const LIVING_TOTAL_MAX = 120_000;
const ENTRY_ID_PATTERN = /^[a-z]{1,2}_[a-z0-9]{4,16}$/;

export type LivingRole = { key: string; label: string; note?: string };
export type LivingDecision = {
    id: string;
    title: string;
    detail?: string;
    decidedAt: string;
    decidedBy: { id: string; name: string };
};
export type LivingReference = {
    id: string;
    kind: (typeof LIVING_REFERENCE_KINDS)[number];
    label: string;
    href?: string;
    targetId?: string;
};
export type LivingDependency = {
    id: string;
    rel: (typeof LIVING_DEPENDENCY_RELS)[number];
    kind: "doc" | "task" | "url";
    label: string;
    href?: string;
    targetId?: string;
};
export type LivingWorkspacePermissions = {
    read: boolean;
    comment: boolean;
    suggest: boolean;
    edit: boolean;
    approve: boolean;
};
export type LivingEnvelope = {
    v: 1;
    status: LivingStatus | null;
    roles: LivingRole[];
    decisions: LivingDecision[];
    references: LivingReference[];
    dependencies: LivingDependency[];
    links: { taskIds: string[] };
    permissions?: { workspace: LivingWorkspacePermissions };
};

export type LivingActor = { id: string; name: string };

const cleanEntryId = (value: unknown) =>
    typeof value === "string" && ENTRY_ID_PATTERN.test(value) ? value : null;

const cleanVerbatimId = (value: unknown) =>
    typeof value === "string" && value.length > 0 && value.length <= ID_MAX
        ? value
        : null;

const slugifyRoleKey = (value: string) =>
    value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40);

const parseDateIso = (value: unknown): string | null => {
    if (typeof value !== "string" && !(value instanceof Date)) return null;
    const t = new Date(value as string | Date).getTime();
    if (!Number.isFinite(t)) return null;
    return new Date(t).toISOString();
};

type NormalizeOptions =
    | { mode: "stored" }
    | {
          mode: "write";
          previous: LivingEnvelope | null;
          actor: LivingActor | null;
      };

/** Defensive normalization of an untrusted envelope. Returns null for
 *  anything that is not a v1 envelope object; clamps/drops entries instead
 *  of throwing.
 *
 *  Decision authorship is SERVER-stamped in write mode: a decision id not
 *  present in the previous stored envelope gets decidedAt=now/decidedBy=
 *  actor, and an existing id keeps its stored stamp verbatim, the client
 *  can never forge who recorded a decision or when. */
export const normalizeLivingPayload = (
    value: unknown,
    options: NormalizeOptions
): LivingEnvelope | null => {
    try {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
            return null;
        }
        const raw = value as Record<string, unknown>;
        if (Number(raw.v) !== 1) return null;

        const status =
            typeof raw.status === "string" &&
            (LIVING_STATUS_KEYS as readonly string[]).includes(raw.status)
                ? (raw.status as LivingStatus)
                : null;

        const roles: LivingRole[] = [];
        if (Array.isArray(raw.roles)) {
            const seen = new Set<string>();
            for (const entry of raw.roles) {
                if (roles.length >= ROLES_MAX) break;
                if (!entry || typeof entry !== "object") continue;
                const r = entry as Record<string, unknown>;
                const label = cleanShortText(r.label, 60);
                if (!label) continue;
                const key =
                    (typeof r.key === "string" &&
                        slugifyRoleKey(r.key)) ||
                    slugifyRoleKey(label);
                if (!key || seen.has(key)) continue;
                seen.add(key);
                const role: LivingRole = { key, label };
                const note = cleanShortText(r.note, 200);
                if (note) role.note = note;
                roles.push(role);
            }
        }

        const previousDecisions = new Map<string, LivingDecision>();
        if (options.mode === "write" && options.previous) {
            for (const d of options.previous.decisions) {
                previousDecisions.set(d.id, d);
            }
        }
        const decisions: LivingDecision[] = [];
        if (Array.isArray(raw.decisions)) {
            const seen = new Set<string>();
            for (const entry of raw.decisions) {
                if (decisions.length >= DECISIONS_MAX) break;
                if (!entry || typeof entry !== "object") continue;
                const d = entry as Record<string, unknown>;
                const id = cleanEntryId(d.id);
                if (!id || seen.has(id)) continue;

                // A decision log is append-only: an EXISTING decision keeps its
                // stored title/detail/stamp verbatim so a shared editor cannot
                // rewrite the recorded text while it stays attributed to the
                // original decider. Only brand-new ids take client text (and
                // get a fresh server stamp).
                if (options.mode === "write") {
                    const prior = previousDecisions.get(id);
                    if (prior) {
                        seen.add(id);
                        decisions.push(prior);
                        continue;
                    }
                }

                const title = cleanShortText(d.title, 200);
                if (!title) continue;

                let decidedAt: string | null = null;
                let decidedBy: { id: string; name: string } | null = null;
                if (options.mode === "stored") {
                    decidedAt = parseDateIso(d.decidedAt);
                    const byRaw = (
                        d.decidedBy && typeof d.decidedBy === "object"
                            ? d.decidedBy
                            : {}
                    ) as Record<string, unknown>;
                    const byId = cleanVerbatimId(byRaw.id);
                    if (!decidedAt || !byId) continue;
                    decidedBy = {
                        id: byId,
                        name: cleanShortText(byRaw.name, 80) || "Unknown",
                    };
                } else if (options.actor) {
                    decidedAt = new Date().toISOString();
                    decidedBy = {
                        id: options.actor.id,
                        name:
                            cleanShortText(options.actor.name, 80) || "Unknown",
                    };
                } else {
                    // No actor to attribute a brand-new decision to.
                    continue;
                }
                seen.add(id);
                const decision: LivingDecision = {
                    id,
                    title,
                    decidedAt,
                    decidedBy,
                };
                const detail = cleanShortText(d.detail, 2000);
                if (detail) decision.detail = detail;
                decisions.push(decision);
            }
        }

        const references: LivingReference[] = [];
        if (Array.isArray(raw.references)) {
            const seen = new Set<string>();
            for (const entry of raw.references) {
                if (references.length >= REFERENCES_MAX) break;
                if (!entry || typeof entry !== "object") continue;
                const r = entry as Record<string, unknown>;
                const id = cleanEntryId(r.id);
                const label = cleanShortText(r.label, 120);
                const kind =
                    typeof r.kind === "string" &&
                    (LIVING_REFERENCE_KINDS as readonly string[]).includes(
                        r.kind
                    )
                        ? (r.kind as LivingReference["kind"])
                        : null;
                if (!id || seen.has(id) || !label || !kind) continue;
                seen.add(id);
                const reference: LivingReference = { id, kind, label };
                const href = cleanBlockUrl(r.href);
                if (href) reference.href = href;
                const targetId = cleanVerbatimId(r.targetId);
                if (targetId) reference.targetId = targetId;
                references.push(reference);
            }
        }

        const dependencies: LivingDependency[] = [];
        if (Array.isArray(raw.dependencies)) {
            const seen = new Set<string>();
            for (const entry of raw.dependencies) {
                if (dependencies.length >= DEPENDENCIES_MAX) break;
                if (!entry || typeof entry !== "object") continue;
                const d = entry as Record<string, unknown>;
                const id = cleanEntryId(d.id);
                const label = cleanShortText(d.label, 120);
                const rel =
                    typeof d.rel === "string" &&
                    (LIVING_DEPENDENCY_RELS as readonly string[]).includes(
                        d.rel
                    )
                        ? (d.rel as LivingDependency["rel"])
                        : null;
                const kind =
                    typeof d.kind === "string" &&
                    LIVING_DEPENDENCY_KINDS.has(d.kind)
                        ? (d.kind as LivingDependency["kind"])
                        : null;
                if (!id || seen.has(id) || !label || !rel || !kind) continue;
                seen.add(id);
                const dependency: LivingDependency = { id, rel, kind, label };
                const href = cleanBlockUrl(d.href);
                if (href) dependency.href = href;
                const targetId = cleanVerbatimId(d.targetId);
                if (targetId) dependency.targetId = targetId;
                dependencies.push(dependency);
            }
        }

        const taskIds: string[] = [];
        const linksRaw = (
            raw.links && typeof raw.links === "object" ? raw.links : {}
        ) as Record<string, unknown>;
        if (Array.isArray(linksRaw.taskIds)) {
            const seen = new Set<string>();
            for (const entry of linksRaw.taskIds) {
                if (taskIds.length >= TASK_LINKS_MAX) break;
                const id = cleanVerbatimId(entry);
                if (!id || seen.has(id)) continue;
                seen.add(id);
                taskIds.push(id);
            }
        }

        let permissions: LivingEnvelope["permissions"];
        const permsRaw = (
            raw.permissions && typeof raw.permissions === "object"
                ? raw.permissions
                : {}
        ) as Record<string, unknown>;
        const wsRaw = (
            permsRaw.workspace && typeof permsRaw.workspace === "object"
                ? permsRaw.workspace
                : null
        ) as Record<string, unknown> | null;
        if (wsRaw) {
            const workspace: LivingWorkspacePermissions = {
                read: wsRaw.read === true,
                comment: wsRaw.comment === true,
                suggest: wsRaw.suggest === true,
                edit: wsRaw.edit === true,
                approve: wsRaw.approve === true,
            };
            // Sharing with no read is meaningless; drop the subtree so
            // "no permissions key" stays the single source of truth for
            // "private to the owner" (legacy docs must stay private).
            if (workspace.read) {
                permissions = { workspace };
            }
        }

        const envelope: LivingEnvelope = {
            v: 1,
            status,
            roles,
            decisions,
            references,
            dependencies,
            links: { taskIds },
        };
        if (permissions) envelope.permissions = permissions;
        if (JSON.stringify(envelope).length > LIVING_TOTAL_MAX) return null;
        return envelope;
    } catch {
        return null;
    }
};

/** True when the envelope carries no structure at all; stored as null so a
 *  plain document remains a plain row. */
export const isLivingEnvelopeEmpty = (envelope: LivingEnvelope) =>
    !envelope.status &&
    !envelope.roles.length &&
    !envelope.decisions.length &&
    !envelope.references.length &&
    !envelope.dependencies.length &&
    !envelope.links.taskIds.length &&
    !envelope.permissions;

/** Read-side guard: livingJson is opaque in the DB; only a well-formed v1
 *  envelope comes back, anything else is null (legacy rows have no
 *  livingJson at all). */
export const parseLivingJson = (
    value: string | null | undefined
): LivingEnvelope | null => {
    if (typeof value !== "string" || !value) return null;
    try {
        return normalizeLivingPayload(JSON.parse(value), { mode: "stored" });
    } catch {
        return null;
    }
};

/* ---- Access resolution --------------------------------------------------- */

export type WorkspaceDocCapabilities = {
    isOwner: boolean;
    canRead: boolean;
    canComment: boolean;
    canSuggest: boolean;
    canEdit: boolean;
    canApprove: boolean;
    canArchive: boolean;
};

export type WorkspaceDocAccess = {
    doc: WorkspaceDocumentRecord & { livingJson?: string | null };
    living: LivingEnvelope | null;
    caps: WorkspaceDocCapabilities;
};

const OWNER_CAPS: WorkspaceDocCapabilities = {
    isOwner: true,
    canRead: true,
    canComment: true,
    canSuggest: true,
    canEdit: true,
    canApprove: true,
    canArchive: true,
};

const NO_CAPS: WorkspaceDocCapabilities = {
    isOwner: false,
    canRead: false,
    canComment: false,
    canSuggest: false,
    canEdit: false,
    canApprove: false,
    canArchive: false,
};

/** The single access gate for workspace documents. Replaces the owner-only
 *  getWorkspaceDocument on every surface that supports sharing.
 *
 *  - Owner: everything (archived docs stay reachable read-only).
 *  - Workspace sharing (opt-in): doc.workspaceId + livingJson permissions ->
 *    case participants get exactly the granted booleans; case admins
 *    (dispute staff / superuser) get read when read is granted.
 *  - Org docs: active org members read; workspaces.manage holders get
 *    comment/suggest/edit/approve. (Fixes the org-HQ links that previously
 *    404'd for everyone but the creator.)
 */
export const resolveWorkspaceDocAccess = async (
    docId: string,
    userId: string
): Promise<WorkspaceDocAccess | null> => {
    const doc = (await Prisma.workspaceDocument.findUnique({
        where: { id: docId },
    })) as (WorkspaceDocumentRecord & { livingJson?: string | null }) | null;
    if (!doc) return null;

    const living = parseLivingJson(doc.livingJson ?? null);

    if (doc.ownerId === userId) {
        if (doc.archivedAt) {
            return {
                doc,
                living,
                caps: { ...NO_CAPS, isOwner: true, canRead: true },
            };
        }
        return { doc, living, caps: { ...OWNER_CAPS } };
    }
    if (doc.archivedAt) return null;

    // Workspace sharing path (explicit opt-in via the permissions subtree).
    const workspacePerms = living?.permissions?.workspace;
    if (doc.workspaceId && workspacePerms?.read) {
        try {
            const { resolveMiddlemanCaseAccess } = await import(
                "@/services/MiddlemanService/access"
            );
            const access = await resolveMiddlemanCaseAccess(
                doc.workspaceId,
                userId
            );
            if (access.status === 200 && access.roles) {
                if (access.roles.isParticipant) {
                    return {
                        doc,
                        living,
                        caps: {
                            isOwner: false,
                            canRead: true,
                            canComment: workspacePerms.comment,
                            canSuggest: workspacePerms.suggest,
                            canEdit: workspacePerms.edit,
                            canApprove: workspacePerms.approve,
                            canArchive: false,
                        },
                    };
                }
                if (access.roles.isAdmin) {
                    // Dispute staff / superuser: read-only visibility.
                    return {
                        doc,
                        living,
                        caps: { ...NO_CAPS, canRead: true },
                    };
                }
            }
        } catch (error) {
            console.warn("[living-docs] workspace access check failed", error);
        }
    }

    // Org docs: membership grants read, workspaces.manage grants the rest.
    if (doc.ownerOrgId) {
        try {
            const { getOrgWithMembership, resolveOrgPermissions } =
                await import("@/services/OrganizationService");
            const context = await getOrgWithMembership(doc.ownerOrgId, userId);
            if (context?.org) {
                // Only a fully-joined member counts: an "invited" (not yet
                // accepted) or "suspended" membership must NOT grant document
                // access.
                const membership =
                    context.membership &&
                    context.membership.status === "active"
                        ? context.membership
                        : null;
                const isOrgOwner = context.org.ownerUserId === userId;
                if (membership || isOrgOwner) {
                    const permissions = resolveOrgPermissions(
                        membership,
                        context.org,
                        userId
                    );
                    const manages = permissions.has("workspaces.manage");
                    return {
                        doc,
                        living,
                        caps: {
                            isOwner: false,
                            canRead: true,
                            canComment: manages,
                            canSuggest: manages,
                            canEdit: manages,
                            canApprove: manages,
                            canArchive: false,
                        },
                    };
                }
            }
        } catch (error) {
            console.warn("[living-docs] org access check failed", error);
        }
    }

    return null;
};

/* ---- Living envelope persistence ----------------------------------------- */

/** Persist a living envelope for a document the caller can edit.
 *  - `input === null` clears the envelope entirely.
 *  - A structurally invalid input is a REJECT (returns {ok:false}), never a
 *    destructive clear, malformed clients must not wipe stored structure.
 *  - The permissions subtree is owner-only: non-owner editors keep the
 *    stored subtree no matter what they send. */
export const updateWorkspaceDocLiving = async (options: {
    docId: string;
    userId: string;
    actorName: string;
    living: unknown;
}): Promise<
    | { ok: true; living: LivingEnvelope | null }
    | { ok: false; status: number; error: string }
> => {
    const access = await resolveWorkspaceDocAccess(
        options.docId,
        options.userId
    );
    if (!access || !access.caps.canRead) {
        return { ok: false, status: 404, error: "Document not found." };
    }
    if (!access.caps.canEdit) {
        return {
            ok: false,
            status: 403,
            error: "You do not have edit access to this document.",
        };
    }

    if (options.living === null) {
        if (!access.caps.isOwner) {
            return {
                ok: false,
                status: 403,
                error: "Only the owner can remove document structure.",
            };
        }
        await Prisma.workspaceDocument.update({
            where: { id: access.doc.id },
            data: { livingJson: null },
        });
        return { ok: true, living: null };
    }

    const normalized = normalizeLivingPayload(options.living, {
        mode: "write",
        previous: access.living,
        actor: { id: options.userId, name: options.actorName },
    });
    if (!normalized) {
        return { ok: false, status: 400, error: "Invalid document structure." };
    }

    // Non-owners can never touch sharing; restore the stored subtree.
    if (!access.caps.isOwner) {
        if (access.living?.permissions) {
            normalized.permissions = access.living.permissions;
        } else {
            delete normalized.permissions;
        }
    }

    // KNOWN LIMITATION (last-writer-wins): a structure-panel save is a full
    // replace built from the client's loaded snapshot, so two people editing
    // the SAME shared doc's structure within the debounce window can clobber
    // each other's additions. This is bounded and recoverable: decisions are
    // preserved by id (append-only above), suggestion approvals go through
    // applyLivingPatch which MERGES against the freshly-read envelope (never
    // this replace), and dropped items survive as DocSuggestion history rows.
    // Full optimistic concurrency (a rev token + refetch-and-reapply) is
    // deferred until shared-doc co-editing is common enough to warrant it.
    const store = isLivingEnvelopeEmpty(normalized) ? null : normalized;
    await Prisma.workspaceDocument.update({
        where: { id: access.doc.id },
        data: { livingJson: store ? JSON.stringify(store) : null },
    });

    // A shared editor changed the structure, let the owner know (deduped;
    // createUserNotification suppresses self-notifications anyway).
    if (!access.caps.isOwner) {
        notifyDocActivity({
            ownerId: access.doc.ownerId,
            actorId: options.userId,
            actorName: options.actorName,
            docId: access.doc.id,
            docTitle: access.doc.title,
            what: "updated the structure of",
        });
    }
    return { ok: true, living: store };
};

/** Fire-and-forget owner notification for shared-doc activity. */
export const notifyDocActivity = (options: {
    ownerId: string;
    actorId: string;
    actorName: string;
    docId: string;
    docTitle: string;
    what: string;
}) => {
    void (async () => {
        try {
            const { createUserNotification } = await import(
                "@/services/UserNotificationService"
            );
            await createUserNotification({
                userId: options.ownerId,
                actorId: options.actorId,
                kind: "DOC_ACTIVITY",
                title: "Document updated",
                body: `${options.actorName} ${options.what} “${options.docTitle}”.`,
                targetHref: `/workspaces/documents/${encodeURIComponent(options.docId)}`,
                dedupe: {
                    actorId: options.actorId,
                    targetHref: `/workspaces/documents/${encodeURIComponent(options.docId)}`,
                    sinceMs: 6 * 60 * 60 * 1000,
                },
            });
        } catch (error) {
            console.warn("[living-docs] owner notification failed", error);
        }
    })();
};

/** Server-side envelope merge used by the suggestion apply step. Merges the
 *  patch into the stored envelope (creating one when absent) and persists.
 *  Decision entries are stamped with the approver. */
export const applyLivingPatch = async (options: {
    docId: string;
    actor: LivingActor;
    patch: {
        status?: LivingStatus;
        roles?: Array<{ label: string; note?: string }>;
        references?: Array<Omit<LivingReference, "id">>;
        dependencies?: Array<Omit<LivingDependency, "id">>;
        decision?: { title: string; detail?: string };
        taskIds?: string[];
    };
}): Promise<LivingEnvelope | null> => {
    const doc = (await Prisma.workspaceDocument.findUnique({
        where: { id: options.docId },
    })) as (WorkspaceDocumentRecord & { livingJson?: string | null }) | null;
    if (!doc) return null;

    const current: LivingEnvelope = parseLivingJson(doc.livingJson ?? null) ?? {
        v: 1,
        status: null,
        roles: [],
        decisions: [],
        references: [],
        dependencies: [],
        links: { taskIds: [] },
    };

    // If the target collection is already at its cap, normalizeLivingPayload
    // would SILENTLY drop the appended entry (it fills from the current
    // entries first). Return null so the caller records a failure instead of
    // a false success where nothing was actually added.
    if (options.patch.roles?.length && current.roles.length >= ROLES_MAX) {
        return null;
    }
    if (options.patch.decision && current.decisions.length >= DECISIONS_MAX) {
        return null;
    }
    if (
        options.patch.references?.length &&
        current.references.length >= REFERENCES_MAX
    ) {
        return null;
    }
    if (
        options.patch.dependencies?.length &&
        current.dependencies.length >= DEPENDENCIES_MAX
    ) {
        return null;
    }
    if (
        options.patch.taskIds?.length &&
        current.links.taskIds.length >= TASK_LINKS_MAX
    ) {
        return null;
    }

    const generatedId = (prefix: string) =>
        `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

    const draft: Record<string, unknown> = {
        v: 1,
        status: options.patch.status ?? current.status,
        roles: [
            ...current.roles,
            ...(options.patch.roles ?? []).map((r) => ({
                key: slugifyRoleKey(r.label),
                label: r.label,
                note: r.note,
            })),
        ],
        decisions: [
            ...current.decisions,
            ...(options.patch.decision
                ? [
                      {
                          id: generatedId("d"),
                          title: options.patch.decision.title,
                          detail: options.patch.decision.detail,
                      },
                  ]
                : []),
        ],
        references: [
            ...current.references,
            ...(options.patch.references ?? []).map((r) => ({
                ...r,
                id: generatedId("r"),
            })),
        ],
        dependencies: [
            ...current.dependencies,
            ...(options.patch.dependencies ?? []).map((d) => ({
                ...d,
                id: generatedId("p"),
            })),
        ],
        links: {
            taskIds: [
                ...current.links.taskIds,
                ...(options.patch.taskIds ?? []),
            ],
        },
        permissions: current.permissions,
    };

    const normalized = normalizeLivingPayload(draft, {
        mode: "write",
        previous: current,
        actor: options.actor,
    });
    if (!normalized) return null;

    const store = isLivingEnvelopeEmpty(normalized) ? null : normalized;
    await Prisma.workspaceDocument.update({
        where: { id: options.docId },
        data: { livingJson: store ? JSON.stringify(store) : null },
    });
    return store;
};

/* ---- Workspace-side surfacing (task -> related documents) ---------------- */

export type WorkspaceLinkedDoc = {
    id: string;
    title: string;
    icon: string | null;
    status: LivingStatus | null;
    updatedAt: Date | string;
    /** True when the doc explicitly links the queried task. */
    linked: boolean;
    /** Up to 3 recent decision titles, newest first. */
    decisions: string[];
};

/** Documents shared into a workspace (case), for the task drawer and any
 *  future case surfaces. Only docs whose owner explicitly opted into
 *  workspace sharing (permissions.workspace.read) are visible, the owner's
 *  private drafts never leak. The caller must already hold case access. */
export const listDocsSharedToWorkspace = async (
    caseId: string,
    options?: { taskId?: string | null }
): Promise<WorkspaceLinkedDoc[]> => {
    // Equality on a concrete workspaceId is safe under VinDB (only
    // null-equality is unreliable); archived filtering stays in memory.
    const docs = (await Prisma.workspaceDocument.findMany({
        where: { workspaceId: caseId },
        orderBy: { updatedAt: "desc" },
    })) as Array<WorkspaceDocumentRecord & { livingJson?: string | null }>;

    const out: WorkspaceLinkedDoc[] = [];
    for (const doc of docs) {
        if (doc.archivedAt) continue;
        const living = parseLivingJson(doc.livingJson ?? null);
        if (!living?.permissions?.workspace.read) continue;
        const taskId = options?.taskId ?? null;
        const linked = taskId
            ? living.links.taskIds.includes(taskId) ||
              living.references.some(
                  (r) => r.kind === "task" && r.targetId === taskId
              )
            : false;
        out.push({
            id: doc.id,
            title: doc.title,
            icon: doc.icon ?? null,
            status: living.status,
            updatedAt: doc.updatedAt,
            linked,
            decisions: living.decisions
                .slice(-3)
                .reverse()
                .map((d) => d.title),
        });
        if (out.length >= 50) break;
    }
    // Docs that explicitly link the task float to the top.
    return out.sort((a, b) => Number(b.linked) - Number(a.linked));
};

export type SharedWithUserDoc = {
    id: string;
    title: string;
    icon: string | null;
    status: LivingStatus | null;
    workspaceId: string;
    workspaceTitle: string;
    updatedAt: Date | string;
};

/** Documents other people shared into workspaces the user belongs to,
 *  the discovery surface for shared specs on the documents home. One
 *  superset query over the user's case ids, permissions checked in memory. */
export const listDocsSharedWithUser = async (
    userId: string
): Promise<SharedWithUserDoc[]> => {
    try {
        const { listCasesForUser } = await import("@/services/CaseService");
        const cases = await listCasesForUser(userId);
        if (!cases.length) return [];
        const titles = new Map<string, string>(
            cases.map((c) => [c.id, c.title ?? "Workspace"])
        );
        const docs = (await Prisma.workspaceDocument.findMany({
            where: { workspaceId: { in: cases.map((c) => c.id) } },
            orderBy: { updatedAt: "desc" },
        })) as Array<WorkspaceDocumentRecord & { livingJson?: string | null }>;
        const out: SharedWithUserDoc[] = [];
        for (const doc of docs) {
            if (doc.archivedAt || doc.ownerId === userId) continue;
            const living = parseLivingJson(doc.livingJson ?? null);
            if (!living?.permissions?.workspace.read) continue;
            out.push({
                id: doc.id,
                title: doc.title,
                icon: doc.icon ?? null,
                status: living.status,
                workspaceId: doc.workspaceId ?? "",
                workspaceTitle: titles.get(doc.workspaceId ?? "") ?? "Workspace",
                updatedAt: doc.updatedAt,
            });
            if (out.length >= 30) break;
        }
        return out;
    } catch (error) {
        console.warn("[living-docs] shared-with-user listing failed", error);
        return [];
    }
};

/** Convenience for pages that already hold an owner-scoped doc: parse and
 *  return the envelope (or null). */
export const getLivingForDoc = async (docId: string, ownerId: string) => {
    const doc = await getWorkspaceDocument(docId, ownerId);
    if (!doc) return null;
    return parseLivingJson(
        (doc as WorkspaceDocumentRecord & { livingJson?: string | null })
            .livingJson ?? null
    );
};
