// Act on one organization membership: remove, suspend, reinstate, or change
// role and permissions.
//
// Ported from the POST half of src/routes/organizations/[slug]/members.ts in
// Phase 2 of docs/frontend-rebuild-plan.md. The privilege-escalation guards are
// the reason this file is worth reading closely: `org.members.manage` must not
// be a path to full control of the organization.

import { Prisma } from "@/utils/prisma";
import {
    assertSeatAvailable,
    normalizeRole,
    releaseExpiredInvites,
    removeMember,
    resolveOrgMemberNames,
    ROLE_PERMISSIONS,
    sanitizePermissions,
    setMemberPermissions,
    setMembershipStatus,
    updateMemberRole,
    type OrgPermission,
} from "@/services/OrganizationService";
import {
    diffOrgActivityChanges,
    recordOrgActivity,
} from "@/services/OrgActivityService";
import { done, invalid, reject, type Action } from "../_types";
import { resolveOrgForAction } from "./_guard";

export const manageOrgMember: Action = async (ctx) => {
    const guard = await resolveOrgForAction(ctx, {
        permission: "org.members.manage",
    });
    if (!guard.ok) return guard.result;
    const { org, permissions: callerPermissions, isOwner } = guard.target;

    const action = typeof ctx.body.action === "string" ? ctx.body.action : "";
    // VinDB ids can contain spaces, so the value is taken exactly as sent.
    const userId = typeof ctx.body.userId === "string" ? ctx.body.userId : "";
    if (!userId) return reject(400, "Missing member.");

    // The registered owner's row can only be changed by the registered owner.
    if (!isOwner && userId === org.ownerUserId) {
        return reject(403, "Only the owner can change the owner.");
    }

    const membersUrl = `/organizations/${org.slug}/members`;
    const fail = (message: string) => invalid(membersUrl, message);

    const targetName = async () => {
        const names = await resolveOrgMemberNames([userId]);
        return names.get(userId) ?? userId;
    };

    /**
     * The subset rule the `update` branch applies to a grant, applied to a
     * takedown. Acting ON a member is as privileged as acting AS them: without
     * this, a manager holding only `org.members.manage` could remove or suspend
     * an admin (or a second owner) and inherit the org by attrition.
     */
    const denyIfOutranked = async () => {
        if (isOwner) return null;
        const target = await Prisma.orgMembership.findUnique({
            where: { orgId_userId: { orgId: org.id, userId } },
        });
        if (!target) return null;
        if (normalizeRole(target.role) === "owner") {
            return "Only the owner can act on an owner.";
        }
        const held = new Set<OrgPermission>([
            ...ROLE_PERMISSIONS[normalizeRole(target.role)],
            ...sanitizePermissions(target.permissions),
        ]);
        for (const perm of held) {
            if (!callerPermissions.has(perm)) {
                return "You can't act on a member who holds permissions you don't.";
            }
        }
        return null;
    };

    try {
        if (action === "remove") {
            const denied = await denyIfOutranked();
            if (denied) return fail(denied);
            await removeMember(org.id, userId);
            void recordOrgActivity({
                orgId: org.id,
                actorId: ctx.session.user.id,
                action: "member.removed",
                category: "members",
                targetId: userId,
                targetLabel: await targetName(),
            });
            return done(`${membersUrl}?removed=1`, { userId });
        }

        if (action === "suspend" || action === "reinstate") {
            const denied = await denyIfOutranked();
            if (denied) return fail(denied);
            const reinstating = action === "reinstate";
            const target = await Prisma.orgMembership.findUnique({
                where: { orgId_userId: { orgId: org.id, userId } },
            });
            // Suspension switches an accepted seat off and back on. A pending
            // invite is not an accepted seat: suspending one and reinstating it
            // would hand out a membership the invitee never agreed to.
            if (target?.status !== (reinstating ? "suspended" : "active")) {
                return fail(
                    reinstating
                        ? "Only a suspended member can be reinstated."
                        : "Only an active member can be suspended.",
                );
            }
            // A suspended row holds no seat, so coming back has to fit under
            // the plan's ceiling exactly as a new member would.
            if (reinstating) {
                await releaseExpiredInvites(org.id);
                await assertSeatAvailable(org.id);
            }
            await setMembershipStatus({
                orgId: org.id,
                userId,
                status: reinstating ? "active" : "suspended",
            });
            void recordOrgActivity({
                orgId: org.id,
                actorId: ctx.session.user.id,
                action: reinstating
                    ? "member.reinstated"
                    : "member.suspended",
                category: "members",
                targetId: userId,
                targetLabel: await targetName(),
            });
            return done(
                `${membersUrl}?${reinstating ? "reinstated" : "suspended"}=1`,
                { userId, status: reinstating ? "active" : "suspended" },
            );
        }

        if (action === "update") {
            const role = normalizeRole(ctx.body.role);
            const rawPerms = ctx.body.permissions;
            const permissions = sanitizePermissions(
                Array.isArray(rawPerms) ? rawPerms : rawPerms ? [rawPerms] : [],
            );

            // Privilege-escalation guard: a non-owner manager may never assign
            // the owner role, nor grant a role/permission set that exceeds
            // their OWN effective permissions (otherwise `org.members.manage`
            // alone would be a path to full org control, self-promotion
            // included).
            if (!isOwner) {
                if (role === "owner") {
                    return fail("Only the owner can assign the owner role.");
                }
                const denied = await denyIfOutranked();
                if (denied) return fail(denied);
                const resulting = new Set<OrgPermission>([
                    ...ROLE_PERMISSIONS[role],
                    ...permissions,
                ]);
                for (const perm of resulting) {
                    if (!callerPermissions.has(perm)) {
                        return fail(
                            "You can't grant a permission you don't hold yourself.",
                        );
                    }
                }
            }

            const before = await Prisma.orgMembership.findUnique({
                where: { orgId_userId: { orgId: org.id, userId } },
            });
            await updateMemberRole(org.id, userId, role);
            await setMemberPermissions(org.id, userId, permissions);
            const roleChanged = before?.role !== role;
            void recordOrgActivity({
                orgId: org.id,
                actorId: ctx.session.user.id,
                action: roleChanged
                    ? "member.role_changed"
                    : "member.permissions_changed",
                category: "members",
                targetId: userId,
                targetLabel: await targetName(),
                metadata: { role },
                // "Someone updated permissions" is not an audit trail; the
                // activity page renders one line per field from this.
                changes: diffOrgActivityChanges(
                    {
                        role: before?.role ?? null,
                        permissions: [...(before?.permissions ?? [])].sort(),
                    },
                    { role, permissions: [...permissions].sort() },
                    { role: "Role", permissions: "Extra permissions" },
                ),
            });
            return done(`${membersUrl}?saved=1`, { userId, role });
        }

        return reject(400, "Unknown action.");
    } catch (error) {
        // Seat ceilings (OrgPlanError), lifecycle refusals and last-owner
        // guards are all answers to the manager, not server faults.
        const message =
            error instanceof Error ? error.message : "Action failed.";
        return fail(message);
    }
};
