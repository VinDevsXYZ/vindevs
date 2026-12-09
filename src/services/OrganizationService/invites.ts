import { Prisma } from "@/utils/prisma";
import {
    createVerificationToken,
    hashVerificationToken,
} from "@/services/AuthService/verificationTokens";
import { addMember } from "./members";
import { assertSeatAvailable } from "./entitlements";
import {
    normalizeRole,
    sanitizePermissions,
    type OrgPermission,
    type OrgRole,
} from "./permissions";

/** Invitations one org may have waiting at any one time. */
const MAX_PENDING_INVITES_PER_ORG = 20;
/** Invitations one actor may send in a rolling hour, across every org. */
const MAX_INVITES_PER_ACTOR_HOUR = 10;
const INVITE_RATE_WINDOW_MS = 60 * 60 * 1000;
/** How long a decline holds off the next invitation from the same org. */
export const INVITE_DECLINE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Drop unredeemed links that have run out. assertSeatAvailable counts every
 * invite with no acceptedAt, expired or not, and nothing else ever clears
 * them, so without this a free Workroom that minted two links nobody used
 * would sit at its ceiling permanently, with no surface to take them back.
 * The tokens are already dead (acceptInvite refuses an expired one).
 */
export const releaseExpiredInvites = async (orgId: string) =>
    Prisma.orgInvite.deleteMany({
        where: { orgId, acceptedAt: null, expiresAt: { lte: new Date() } },
    });

/**
 * Invite budgets. An invite is a message sent on the org's behalf (the link
 * form can carry an email address), so without a ceiling the invite POST is a
 * free spam relay. Both budgets are counted off rows that already exist,
 * pending memberships, unredeemed invites, so nothing new has to be stored.
 */
const assertInviteBudget = async (orgId: string, actorId: string) => {
    const now = new Date();
    const since = new Date(now.getTime() - INVITE_RATE_WINDOW_MS);
    const [pendingMembers, pendingLinks, actorLinks, actorInvites] =
        await Promise.all([
            Prisma.orgMembership.count({ where: { orgId, status: "invited" } }),
            Prisma.orgInvite.count({
                where: { orgId, acceptedAt: null, expiresAt: { gt: now } },
            }),
            Prisma.orgInvite.count({
                where: { invitedById: actorId, createdAt: { gte: since } },
            }),
            // OrgMembership has no createdAt, but joinedAt is stamped on every
            // status change, so on an `invited` row it is when it was sent.
            Prisma.orgMembership.count({
                where: {
                    invitedById: actorId,
                    status: "invited",
                    joinedAt: { gte: since },
                },
            }),
        ]);

    if (pendingMembers + pendingLinks >= MAX_PENDING_INVITES_PER_ORG) {
        throw new Error(
            `This organization already has ${MAX_PENDING_INVITES_PER_ORG} invitations waiting. Wait for some to be accepted or to expire before sending more.`,
        );
    }
    if (actorLinks + actorInvites >= MAX_INVITES_PER_ACTOR_HOUR) {
        throw new Error(
            `You've sent ${MAX_INVITES_PER_ACTOR_HOUR} invitations in the last hour. Try again a little later.`,
        );
    }
};

/**
 * Invite a member by Discord ID, creates (or refreshes) a pending
 * OrgMembership (status:"invited") the invitee accepts from their profile. No
 * schema migration: reuses OrgMembership.status. Works even for a Discord ID
 * with no VinDevs account yet, the pending row surfaces on their first login.
 */
export const inviteMemberByDiscordId = async (
    orgId: string,
    discordId: string,
    role: OrgRole,
    opts: { permissions?: OrgPermission[]; invitedById: string },
) => {
    const target = discordId.trim();
    if (!target) throw new Error("Enter a Discord user ID.");
    await releaseExpiredInvites(orgId);
    await assertInviteBudget(orgId, opts.invitedById);
    const existing = await Prisma.orgMembership.findUnique({
        where: { orgId_userId: { orgId, userId: target } },
    });
    // A pending invite already holds its seat, so re-sending one (a role fix, a
    // nudge) must not be refused by the seat it is itself occupying.
    if (existing?.status !== "invited") await assertSeatAvailable(orgId);
    // Guard: addMember upserts, never flip an ACTIVE member back to invited.
    if (existing?.status === "active") {
        throw new Error("That user is already a member of this organization.");
    }
    if (existing?.status === "suspended") {
        throw new Error(
            "That person is suspended in this organization. Reinstate them from the members page instead.",
        );
    }
    // A "no" has to mean something for a while, otherwise declining just
    // restarts the invite. The cooldown lapses, it is not a permanent block.
    if (existing?.status === "declined") {
        const declinedAt = new Date(existing.joinedAt).getTime();
        if (Date.now() - declinedAt < INVITE_DECLINE_COOLDOWN_MS) {
            throw new Error(
                "That person declined an invitation to this organization recently. Reach out to them directly before inviting again.",
            );
        }
    }
    return addMember(orgId, target, normalizeRole(role), {
        status: "invited",
        permissions: opts.permissions,
        invitedById: opts.invitedById,
        // The seat was just checked above, don't count the org twice.
        skipSeatCheck: true,
    });
};

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Create an invite. The RAW token is returned exactly once (for the email /
 * copyable link); only its sha256 hash is stored.
 */
export const createInvite = async (
    orgId: string,
    input: {
        email?: string | null;
        role: OrgRole;
        permissions?: OrgPermission[];
        invitedById: string;
    },
) => {
    // An unredeemed link holds a seat (assertSeatAvailable counts them), so the
    // ceiling is enforced when the link is minted, not when it is used. Only a
    // live link holds one.
    await releaseExpiredInvites(orgId);
    await assertSeatAvailable(orgId);
    await assertInviteBudget(orgId, input.invitedById);
    const { raw, hash, expiresAt } = createVerificationToken(INVITE_TTL_MS);
    const invite = await Prisma.orgInvite.create({
        data: {
            orgId,
            token: hash,
            email: input.email?.trim().toLowerCase() || null,
            role: normalizeRole(input.role),
            permissions: sanitizePermissions(input.permissions),
            invitedById: input.invitedById,
            expiresAt,
        },
    });
    return { invite, rawToken: raw };
};

export const findInviteByRawToken = async (rawToken: string) => {
    if (!rawToken) return null;
    return Prisma.orgInvite.findUnique({
        where: { token: hashVerificationToken(rawToken) },
        include: { organization: true },
    });
};

/**
 * Accept an invite for `userId`. Validates it exists, is unaccepted, and is not
 * expired; then creates/activates the membership and stamps the invite.
 */
export const acceptInvite = async (rawToken: string, userId: string) => {
    const invite = await findInviteByRawToken(rawToken);
    if (!invite) throw new Error("This invite link is not valid.");
    if (invite.acceptedAt) throw new Error("This invite has already been used.");
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
        throw new Error("This invite has expired.");
    }

    const membership = await addMember(
        invite.orgId,
        userId,
        normalizeRole(invite.role),
        {
            invitedById: invite.invitedById,
            permissions: sanitizePermissions(invite.permissions),
            status: "active",
            // The seat was reserved when this invite was created; charging it
            // again here would lock the invitee out of their own seat.
            skipSeatCheck: true,
        },
    );

    await Prisma.orgInvite.update({
        where: { id: invite.id },
        data: { acceptedAt: new Date(), acceptedByUserId: userId },
    });

    return { org: invite.organization, membership };
};
