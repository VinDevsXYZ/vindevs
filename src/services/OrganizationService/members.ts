import { Prisma } from "@/utils/prisma";
import { assertSeatAvailable } from "./entitlements";
import {
    normalizeRole,
    sanitizePermissions,
    type OrgPermission,
    type OrgRole,
} from "./permissions";

/** Statuses kept only as history: the person is not on the team any more. */
const INACTIVE_STATUSES = ["declined", "left"];

/** How many active owners an org has (used to protect the last owner). */
const activeOwnerCount = async (orgId: string, excludeUserId?: string) => {
    const owners = await Prisma.orgMembership.findMany({
        where: { orgId, role: "owner", status: "active" },
        select: { userId: true },
    });
    return owners.filter((o) => o.userId !== excludeUserId).length;
};

/**
 * Roster for an org. Declined and left rows are retained (see
 * declinePendingMembership) but are history, not team, so every caller that
 * renders or counts people gets the roster without them unless it asks.
 */
export const listMembers = (orgId: string, opts?: { includeInactive?: boolean }) =>
    Prisma.orgMembership.findMany({
        where: opts?.includeInactive
            ? { orgId }
            : { orgId, status: { notIn: INACTIVE_STATUSES } },
        orderBy: [{ role: "asc" }, { joinedAt: "asc" }],
    });

export const addMember = async (
    orgId: string,
    userId: string,
    role: OrgRole,
    opts?: {
        title?: string | null;
        invitedById?: string | null;
        permissions?: OrgPermission[];
        status?: "active" | "invited";
        /** The seat is already accounted for by the caller (see below). */
        skipSeatCheck?: boolean;
    },
) => {
    const normalizedRole = normalizeRole(role);
    const existing = await Prisma.orgMembership.findUnique({
        where: { orgId_userId: { orgId, userId } },
    });
    // Only a write that consumes a NEW seat is charged one. An `invited` row is
    // already counted against the limit, so accepting it must not be refused by
    // the very seat it is holding; a declined/left/suspended row holds nothing
    // and coming back has to fit under the ceiling like anyone else.
    const holdsSeat =
        existing?.status === "active" || existing?.status === "invited";
    if (!holdsSeat && !opts?.skipSeatCheck) {
        await assertSeatAvailable(orgId);
    }
    return Prisma.orgMembership.upsert({
        where: { orgId_userId: { orgId, userId } },
        create: {
            orgId,
            userId,
            role: normalizedRole,
            status: opts?.status ?? "active",
            title: opts?.title ?? null,
            invitedById: opts?.invitedById ?? null,
            permissions: sanitizePermissions(opts?.permissions),
        },
        update: {
            role: normalizedRole,
            status: opts?.status ?? "active",
            ...(opts?.title !== undefined ? { title: opts.title } : {}),
            ...(opts?.permissions !== undefined
                ? { permissions: sanitizePermissions(opts.permissions) }
                : {}),
        },
    });
};

export const updateMemberRole = async (
    orgId: string,
    userId: string,
    role: OrgRole,
) => {
    const normalizedRole = normalizeRole(role);
    // Demoting the last owner would orphan the org, block it.
    if (normalizedRole !== "owner") {
        const current = await Prisma.orgMembership.findUnique({
            where: { orgId_userId: { orgId, userId } },
        });
        if (
            current?.role === "owner" &&
            (await activeOwnerCount(orgId, userId)) === 0
        ) {
            throw new Error("An organization must keep at least one owner.");
        }
    }
    return Prisma.orgMembership.update({
        where: { orgId_userId: { orgId, userId } },
        data: { role: normalizedRole },
    });
};

export const setMemberPermissions = (
    orgId: string,
    userId: string,
    permissions: OrgPermission[],
) =>
    Prisma.orgMembership.update({
        where: { orgId_userId: { orgId, userId } },
        data: { permissions: sanitizePermissions(permissions) },
    });

/** All pending (status:"invited") org invitations addressed to a user. */
export const listPendingInvitesForUser = (userId: string) =>
    Prisma.orgMembership.findMany({
        where: { userId, status: "invited" },
        include: { organization: true },
        orderBy: { joinedAt: "desc" },
    });

/** Count of a user's outstanding pending invitations (for a profile badge). */
export const countPendingInvitesForUser = async (userId: string) =>
    Prisma.orgMembership.count({ where: { userId, status: "invited" } });

/** Accept a pending membership (flip invited → active). */
export const acceptPendingMembership = async (orgId: string, userId: string) => {
    const membership = await Prisma.orgMembership.findUnique({
        where: { orgId_userId: { orgId, userId } },
    });
    if (!membership || membership.status !== "invited") {
        throw new Error("No pending invitation for this organization.");
    }
    return Prisma.orgMembership.update({
        where: { orgId_userId: { orgId, userId } },
        data: { status: "active", joinedAt: new Date() },
    });
};

/**
 * Decline a pending membership. The row is kept as `status:"declined"` instead
 * of being deleted: deleting it left no trace of the "no", so the same org
 * could re-send the same invite the moment it was refused. `joinedAt` is
 * restamped as the last status change (acceptPendingMembership does the same)
 * so the re-invite cooldown in invites.ts has a timestamp to measure from.
 * A declined row carries no permissions and no standing (see permissions.ts).
 */
export const declinePendingMembership = async (
    orgId: string,
    userId: string,
) => {
    const membership = await Prisma.orgMembership.findUnique({
        where: { orgId_userId: { orgId, userId } },
    });
    if (!membership || membership.status !== "invited") return;
    return Prisma.orgMembership.update({
        where: { orgId_userId: { orgId, userId } },
        data: {
            status: "declined",
            role: "member",
            permissions: [],
            joinedAt: new Date(),
        },
    });
};

export const removeMember = async (orgId: string, userId: string) => {
    const membership = await Prisma.orgMembership.findUnique({
        where: { orgId_userId: { orgId, userId } },
    });
    if (!membership) return;
    if (
        membership.role === "owner" &&
        (await activeOwnerCount(orgId, userId)) === 0
    ) {
        throw new Error("Cannot remove the last owner of an organization.");
    }
    await Prisma.orgMembership.delete({
        where: { orgId_userId: { orgId, userId } },
    });
};
