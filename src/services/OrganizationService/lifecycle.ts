import { Prisma } from "@/utils/prisma";

/**
 * Organization lifecycle: transfer, archive, restore, leave.
 *
 * Before this existed an organization could only ever be born. `ownerUserId`
 * was written once at creation and read by every permission check as an
 * unconditional grant, so ownership could not be moved and an org could not be
 * wound down, which is a large part of why an org read as a tag on a user
 * rather than an entity.
 *
 * Nothing here deletes. Archiving retains every row and makes the org
 * read-only; that is both the safer engineering choice and the right one for a
 * paid product, where destroying a customer's work on wind-down is a support
 * disaster and a chargeback magnet.
 */

export class OrgLifecycleError extends Error {
    constructor(
        message: string,
        public readonly reason:
            | "not-found"
            | "not-a-member"
            | "owner-cannot-leave"
            | "already-archived"
            | "not-archived"
            | "same-owner",
    ) {
        super(message);
        this.name = "OrgLifecycleError";
    }
}

/**
 * Move ownership to another active member.
 *
 * Both membership rows and `Organization.ownerUserId` must end up consistent:
 * permissions short-circuit on `ownerUserId` while the members list renders
 * `role`, so a partial write would show one person as owner and let a different
 * one act as owner. Written owner-row first, then the org, then the outgoing
 * owner, so any interruption leaves two owners (harmless, both hold every
 * permission) rather than none (an org nobody can administer).
 */
export const transferOrgOwnership = async (input: {
    orgId: string;
    toUserId: string;
    /** Role the outgoing owner keeps. They stay in the org by default. */
    outgoingRole?: "admin" | "manager" | "member";
}) => {
    const org = await Prisma.organization.findUnique({
        where: { id: input.orgId },
    });
    if (!org) throw new OrgLifecycleError("Organization not found.", "not-found");
    if (org.ownerUserId === input.toUserId) {
        throw new OrgLifecycleError(
            "That person already owns this organization.",
            "same-owner",
        );
    }

    const target = await Prisma.orgMembership.findUnique({
        where: { orgId_userId: { orgId: input.orgId, userId: input.toUserId } },
    });
    if (!target || target.status !== "active") {
        throw new OrgLifecycleError(
            "You can only transfer ownership to an active member.",
            "not-a-member",
        );
    }

    await Prisma.orgMembership.update({
        where: { orgId_userId: { orgId: input.orgId, userId: input.toUserId } },
        data: { role: "owner", status: "active" },
    });

    const updated = await Prisma.organization.update({
        where: { id: input.orgId },
        data: { ownerUserId: input.toUserId },
    });

    const previousOwner = await Prisma.orgMembership.findUnique({
        where: {
            orgId_userId: { orgId: input.orgId, userId: org.ownerUserId },
        },
    });
    if (previousOwner) {
        await Prisma.orgMembership.update({
            where: {
                orgId_userId: { orgId: input.orgId, userId: org.ownerUserId },
            },
            data: { role: input.outgoingRole ?? "admin" },
        });
    }

    return { organization: updated, previousOwnerUserId: org.ownerUserId };
};

/**
 * Archive an organization: read-only, hidden from switchers, discovery and its
 * public page. Every membership, document, listing and activity row is kept so
 * a restore is lossless.
 */
export const archiveOrganization = async (input: {
    orgId: string;
    actorUserId: string;
}) => {
    const org = await Prisma.organization.findUnique({
        where: { id: input.orgId },
    });
    if (!org) throw new OrgLifecycleError("Organization not found.", "not-found");
    if (org.status === "archived") {
        throw new OrgLifecycleError(
            "This organization is already archived.",
            "already-archived",
        );
    }
    return Prisma.organization.update({
        where: { id: input.orgId },
        data: {
            status: "archived",
            archivedAt: new Date(),
            archivedById: input.actorUserId,
            // An archived org must not keep appearing in talent/studio feeds.
            discoverable: false,
        },
    });
};

/** Bring an archived organization back. Its plan state is untouched. */
export const restoreOrganization = async (orgId: string) => {
    const org = await Prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) throw new OrgLifecycleError("Organization not found.", "not-found");
    if (org.status !== "archived") {
        throw new OrgLifecycleError(
            "This organization is not archived.",
            "not-archived",
        );
    }
    return Prisma.organization.update({
        where: { id: orgId },
        data: { status: "active", archivedAt: null, archivedById: null },
    });
};

/**
 * Leave an organization. The owner cannot leave, they must transfer ownership
 * or archive the org first, otherwise the org is left with an owner reference
 * pointing at someone who is no longer in it.
 *
 * The membership row is retained with `status: "left"` rather than deleted, so
 * the activity feed's historical attribution still resolves a name.
 */
export const leaveOrganization = async (input: {
    orgId: string;
    userId: string;
}) => {
    const org = await Prisma.organization.findUnique({
        where: { id: input.orgId },
    });
    if (!org) throw new OrgLifecycleError("Organization not found.", "not-found");
    if (org.ownerUserId === input.userId) {
        throw new OrgLifecycleError(
            "Transfer ownership or archive the organization before leaving it.",
            "owner-cannot-leave",
        );
    }
    const membership = await Prisma.orgMembership.findUnique({
        where: { orgId_userId: { orgId: input.orgId, userId: input.userId } },
    });
    if (!membership) {
        throw new OrgLifecycleError(
            "You are not a member of this organization.",
            "not-a-member",
        );
    }
    return Prisma.orgMembership.update({
        where: { orgId_userId: { orgId: input.orgId, userId: input.userId } },
        data: { status: "left", role: "member", permissions: [] },
    });
};

/**
 * Suspend a member without removing them. Suspended members keep their row and
 * their history but resolve zero permissions (see resolveOrgPermissions).
 * This is what a downgrade uses for over-limit seats: suspend, never delete.
 */
export const setMembershipStatus = async (input: {
    orgId: string;
    userId: string;
    status: "active" | "suspended";
}) => {
    const membership = await Prisma.orgMembership.findUnique({
        where: { orgId_userId: { orgId: input.orgId, userId: input.userId } },
    });
    if (!membership) {
        throw new OrgLifecycleError(
            "That person is not a member of this organization.",
            "not-a-member",
        );
    }
    const org = await Prisma.organization.findUnique({
        where: { id: input.orgId },
    });
    if (org && org.ownerUserId === input.userId) {
        throw new OrgLifecycleError(
            "The owner cannot be suspended.",
            "owner-cannot-leave",
        );
    }
    return Prisma.orgMembership.update({
        where: { orgId_userId: { orgId: input.orgId, userId: input.userId } },
        data: { status: input.status },
    });
};
