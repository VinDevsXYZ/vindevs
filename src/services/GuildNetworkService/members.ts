import { Prisma } from "@/utils/prisma";
import type { NetworkApplication, NetworkMember } from "@/../generated/prisma";

import { LIMITS, NETWORK_RULES_VERSION } from "./definitions";
import { checkInvite } from "./invites";

/**
 * NetworkMember lifecycle, the communities in the network.
 *
 * A NetworkMember is NOT `model Guild`. `Guild` is a Discord server the bot
 * configures; a NetworkMember is an independent community that has joined the
 * network, and it may have no bot at all. `discordGuildId` is the optional
 * bridge between them, and it is @unique so one Discord server can never be
 * claimed by two listings.
 */

const SLUG_MAX = 48;

const slugify = (value: string) =>
    value
        .normalize("NFKD")
        .replace(/[^\w\s-]/g, "")
        .trim()
        .replace(/[\s_]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "")
        .toLowerCase()
        .slice(0, SLUG_MAX);

/** Slugs that would shadow a real route under /network/<slug>. */
const RESERVED_SLUGS = new Set([
    "apply",
    "application",
    "applications",
    "dashboard",
    "rules",
    "standards",
    "partners",
    "partner",
    "guilds",
    "guild",
    "directory",
    "join",
    "new",
    "edit",
    "settings",
    "billing",
    "api",
    "staff",
    "admin",
]);

/**
 * Allocate a unique slug.
 *
 * `Guild.slug` is @unique with no collision handling anywhere, so registering
 * a second server whose name normalises to an existing slug throws a raw
 * Prisma unique-constraint error that surfaces as a 500. This does the loop
 * that model never got.
 */
export const allocateSlug = async (name: string, excludeId?: string) => {
    const base = slugify(name) || "guild";
    for (let attempt = 0; attempt < 50; attempt += 1) {
        const candidate =
            attempt === 0 ? base : `${base}-${attempt + 1}`.slice(0, SLUG_MAX);
        if (RESERVED_SLUGS.has(candidate)) continue;
        const clash = await Prisma.networkMember.findUnique({
            where: { slug: candidate },
            select: { id: true },
        });
        if (!clash || (excludeId && clash.id === excludeId)) return candidate;
    }
    // 50 collisions on one name is not a real case; fall back to something
    // guaranteed unique rather than throwing at the end of an approval.
    return `${base.slice(0, 30)}-${Date.now().toString(36)}`;
};

/**
 * Create (or re-activate) the network member an approved application earns.
 *
 * Idempotent on `discordGuildId`: approving a second application for a server
 * already in the network updates that listing rather than creating a duplicate
 * that would fail the unique constraint.
 */
export const createMemberFromApplication = async (input: {
    application: NetworkApplication;
    actorId: string;
}): Promise<{ member: NetworkMember; created: boolean }> => {
    const { application } = input;
    const now = new Date();

    const tier = application.kind === "PARTNER" ? "PARTNER" : "GUILD";

    const existing = application.discordGuildId
        ? await Prisma.networkMember.findUnique({
              where: { discordGuildId: application.discordGuildId },
          })
        : application.memberId
          ? await Prisma.networkMember.findUnique({
                where: { id: application.memberId },
            })
          : null;

    if (existing) {
        const member = await Prisma.networkMember.update({
            where: { id: existing.id },
            data: {
                name: application.communityName,
                tier,
                status: "ACTIVE",
                inviteUrl: application.inviteUrl,
                inviteCode: application.inviteCode,
                inviteValid: application.inviteValid,
                inviteCheckedAt: application.inviteCheckedAt,
                inviteMemberCount: application.inviteMemberCount,
                rulesUrl: application.rulesUrl,
                rulesSummary: application.rulesSummary,
                networkRulesVersion: application.networkRulesVersion,
                networkRulesAcceptedAt:
                    existing.networkRulesAcceptedAt ?? now,
                networkRulesAcceptedBy:
                    existing.networkRulesAcceptedBy ?? application.applicantId,
                // Re-activating clears a previous suspension's fields, but
                // never touches `verified`, verification is a separate,
                // superuser-only decision that an approval does not grant.
                suspendedAt: null,
                suspendedById: null,
                suspendedReason: null,
            },
        });
        await ensureMemberRole({
            memberId: member.id,
            userId: application.applicantId,
            role: "owner",
        });
        return { member, created: false };
    }

    const slug = await allocateSlug(application.communityName);

    const member = await Prisma.networkMember.create({
        data: {
            slug,
            name: application.communityName,
            discordGuildId: application.discordGuildId,
            ownerUserId: application.applicantId,
            tier,
            status: "ACTIVE",
            inviteUrl: application.inviteUrl,
            inviteCode: application.inviteCode,
            inviteValid: application.inviteValid,
            inviteCheckedAt: application.inviteCheckedAt,
            inviteMemberCount: application.inviteMemberCount,
            rulesUrl: application.rulesUrl,
            rulesSummary: application.rulesSummary,
            networkRulesVersion:
                application.networkRulesVersion || NETWORK_RULES_VERSION,
            networkRulesAcceptedAt: now,
            networkRulesAcceptedBy: application.applicantId,
        },
    });

    await ensureMemberRole({
        memberId: member.id,
        userId: application.applicantId,
        role: "owner",
    });

    if (application.memberId !== member.id) {
        await Prisma.networkApplication.update({
            where: { id: application.id },
            data: { memberId: member.id },
        });
    }

    return { member, created: true };
};

export const ensureMemberRole = async (input: {
    memberId: string;
    userId: string;
    role: "owner" | "admin" | "member";
    invitedById?: string | null;
}) =>
    Prisma.networkMemberRole.upsert({
        where: {
            memberId_userId: {
                memberId: input.memberId,
                userId: input.userId,
            },
        },
        create: {
            memberId: input.memberId,
            userId: input.userId,
            role: input.role,
            status: "active",
            invitedById: input.invitedById ?? null,
        },
        update: { role: input.role, status: "active" },
    });

export const getMemberBySlug = (slug: string) =>
    Prisma.networkMember.findUnique({ where: { slug } });

export const getMemberById = (id: string) =>
    Prisma.networkMember.findUnique({ where: { id } });

export const getMemberByDiscordGuildId = (discordGuildId: string) =>
    Prisma.networkMember.findUnique({ where: { discordGuildId } });

/** Public directory read. Only ACTIVE communities are ever listed. */
export const listDirectory = async (options: {
    tier?: "GUILD" | "PARTNER" | "ALL";
    query?: string | null;
    take?: number;
} = {}) => {
    const tier = options.tier ?? "ALL";
    const members = await Prisma.networkMember.findMany({
        where: {
            status: "ACTIVE",
            ...(tier === "ALL" ? {} : { tier }),
        },
        // Partners first, then verified, then most recently joined. Presence
        // in the network is not for sale, but Partner infrastructure includes
        // enhanced presence, which is ordering, never exclusivity.
        orderBy: [
            { tier: "desc" },
            { verified: "desc" },
            { createdAt: "desc" },
        ],
        take: Math.min(Math.max(options.take ?? 120, 1), 200),
    });

    const query = options.query?.trim().toLowerCase();
    if (!query) return members;

    return members.filter((member) =>
        [member.name, member.tagline, member.about, ...member.focusAreas]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(query)),
    );
};

/**
 * Active members per tier, in groupBy's return shape.
 *
 * This used to be a real `groupBy`. VinDB does not implement that operation,
 * and FallbackDatabase.intercept() passes an unsupported operation straight
 * through to the primary Prisma client — which has had no reachable server
 * since Mongo was retired. So every call sat for the driver's full server
 * selection timeout (~30s) and then threw, and both callers wrap this in a
 * `.catch()`, so the failure was invisible: `/network`, a public page, simply
 * took 30 seconds to render and showed no counts.
 *
 * `findMany` + an in-memory tally is the supported equivalent. The directory
 * is small (one row per community in the network) and the shape is kept
 * identical so callers are unchanged.
 */
export const countDirectory = async (): Promise<
    Array<{ tier: NetworkMember["tier"]; _count: { _all: number } }>
> => {
    const rows = await Prisma.networkMember.findMany({
        where: { status: "ACTIVE" },
        select: { tier: true },
    });

    const tally = new Map<NetworkMember["tier"], number>();
    for (const row of rows) {
        tally.set(row.tier, (tally.get(row.tier) ?? 0) + 1);
    }

    return [...tally].map(([tier, count]) => ({
        tier,
        _count: { _all: count },
    }));
};

const trimTo = (value: unknown, max: number) =>
    typeof value === "string" ? value.trim().slice(0, max) : "";

const normalizeLinks = (value: unknown) => {
    if (!Array.isArray(value)) return [];
    const out: Array<{ label: string; url: string }> = [];
    for (const entry of value) {
        if (!entry || typeof entry !== "object") continue;
        const rawUrl = trimTo((entry as { url?: unknown }).url, 300);
        if (!rawUrl) continue;
        try {
            const url = new URL(
                rawUrl.includes("://") ? rawUrl : `https://${rawUrl}`,
            );
            if (!["http:", "https:"].includes(url.protocol)) continue;
            out.push({
                label:
                    trimTo(
                        (entry as { label?: unknown }).label,
                        LIMITS.linkLabel,
                    ) || url.hostname,
                url: url.toString(),
            });
        } catch {
            continue;
        }
        if (out.length >= LIMITS.links) break;
    }
    return out;
};

const normalizeList = (value: unknown, max: number, itemMax: number) =>
    Array.isArray(value)
        ? Array.from(
              new Set(
                  value
                      .map((entry) => trimTo(entry, itemMax))
                      .filter(Boolean),
              ),
          ).slice(0, max)
        : [];

/**
 * Update the public listing. Callers must already have checked
 * `network.profile.edit`, this function does not authorize.
 */
export const updateMemberProfile = async (
    memberId: string,
    input: Record<string, unknown>,
) =>
    Prisma.networkMember.update({
        where: { id: memberId },
        data: {
            tagline: trimTo(input.tagline, LIMITS.tagline) || null,
            about: trimTo(input.about, LIMITS.about) || null,
            focusAreas: normalizeList(
                input.focusAreas,
                LIMITS.focusAreas,
                LIMITS.focusArea,
            ),
            highlights: normalizeList(
                input.highlights,
                LIMITS.highlights,
                LIMITS.highlight,
            ),
            links: normalizeLinks(input.links) as never,
            rulesUrl: trimTo(input.rulesUrl, LIMITS.rulesUrl) || null,
            rulesSummary:
                trimTo(input.rulesSummary, LIMITS.rulesSummary) || null,
        },
    });

/**
 * Re-check a stored invite and record the outcome.
 *
 * Invites expire and get revoked, so a directory that assumes the link it
 * stored still works will publish dead "Join" buttons. `inviteFailureCount`
 * lets a sweep escalate rather than flapping on one bad check.
 */
export const revalidateMemberInvite = async (memberId: string) => {
    const member = await Prisma.networkMember.findUnique({
        where: { id: memberId },
    });
    if (!member) return null;

    const check = await checkInvite(member.inviteUrl);
    // A Discord outage is not the community's fault: leave the record alone.
    if (check.unavailable) return member;

    return Prisma.networkMember.update({
        where: { id: member.id },
        data: {
            inviteValid: check.ok,
            inviteCheckedAt: check.checkedAt,
            inviteMemberCount: check.memberCount ?? member.inviteMemberCount,
            inviteCode: check.code ?? member.inviteCode,
            inviteFailureCount: check.ok ? 0 : member.inviteFailureCount + 1,
        },
    });
};

/** Superuser action. Verification is never granted by a payment path. */
export const setMemberVerified = async (input: {
    memberId: string;
    verified: boolean;
    actorId: string;
}) =>
    Prisma.networkMember.update({
        where: { id: input.memberId },
        data: {
            verified: input.verified,
            verifiedAt: input.verified ? new Date() : null,
            verifiedById: input.verified ? input.actorId : null,
        },
    });

/** Superuser action. Suspension drops every entitlement while keeping the row. */
export const setMemberSuspended = async (input: {
    memberId: string;
    suspended: boolean;
    reason?: string | null;
    actorId: string;
}) =>
    Prisma.networkMember.update({
        where: { id: input.memberId },
        data: input.suspended
            ? {
                  status: "SUSPENDED",
                  suspendedAt: new Date(),
                  suspendedById: input.actorId,
                  suspendedReason:
                      input.reason?.trim().slice(0, LIMITS.reviewerMessage) ??
                      null,
              }
            : {
                  status: "ACTIVE",
                  suspendedAt: null,
                  suspendedById: null,
                  suspendedReason: null,
              },
    });
