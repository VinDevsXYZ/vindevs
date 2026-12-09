import { Prisma } from "@/utils/prisma";
import type { WebSession } from "@/services/AuthService/sessionStore";

/**
 * Role-based access control for VinAuth organizations.
 *
 * Effective permissions = the role's default set ∪ any extra grants stored on
 * the membership. The organization owner (and anyone with the "owner" role)
 * implicitly holds every permission. Ownership-only actions (delete the org,
 * transfer ownership, remove the last owner) are gated by an explicit
 * ownerUserId check at the call site, never by a grantable permission key.
 */

export const ORG_PERMISSIONS = [
    "org.manage", // edit org profile/settings
    "org.members.manage", // invite/remove members, set roles + permissions
    "org.billing", // billing / payouts
    "marketplace.post", // create marketplace listings as the org
    "marketplace.manage", // edit/remove the org's listings
    "workspaces.manage", // manage the org's workspaces / deal rooms
] as const;

export type OrgPermission = (typeof ORG_PERMISSIONS)[number];
export type OrgRole = "owner" | "admin" | "manager" | "member";

export const ORG_ROLES: OrgRole[] = ["owner", "admin", "manager", "member"];

export const ROLE_PERMISSIONS: Record<OrgRole, OrgPermission[]> = {
    owner: [...ORG_PERMISSIONS],
    admin: [
        "org.manage",
        "org.members.manage",
        "org.billing",
        "marketplace.post",
        "marketplace.manage",
        "workspaces.manage",
    ],
    manager: ["marketplace.post", "marketplace.manage", "workspaces.manage"],
    member: ["marketplace.post"],
};

export const isOrgRole = (value: unknown): value is OrgRole =>
    typeof value === "string" && (ORG_ROLES as string[]).includes(value);

export const normalizeRole = (value: unknown): OrgRole =>
    isOrgRole(value) ? value : "member";

export const isOrgPermission = (value: unknown): value is OrgPermission =>
    typeof value === "string" &&
    (ORG_PERMISSIONS as readonly string[]).includes(value);

export const sanitizePermissions = (values: unknown): OrgPermission[] =>
    Array.isArray(values)
        ? Array.from(new Set(values.filter(isOrgPermission)))
        : [];

type MembershipLike = {
    role: string;
    permissions: string[];
    status?: string | null;
} | null;
type OrgLike = { ownerUserId: string; status?: string | null } | null;

/** A membership only carries permissions once it is actually active. */
export const isActiveMembership = (membership: MembershipLike) =>
    Boolean(membership) && membership!.status === "active";

/**
 * Resolve the effective permission set for a user in an org.
 *
 * Membership status is decided HERE rather than at the call sites. An
 * `invited` or `suspended` row carries no permissions at all, previously
 * `status` was not even part of this function's input type, so a pending
 * invitee resolved the full permission set of the role they had been offered,
 * and `hasOrgPermission` (the marketplace posting gate) inherited that hole.
 */
export const resolveOrgPermissions = (
    membership: MembershipLike,
    org: OrgLike,
    userId: string,
): Set<OrgPermission> => {
    // An archived org is read-only for everyone, including its owner.
    if (org && org.status === "archived") return new Set();
    // The registered owner always holds everything.
    if (org && org.ownerUserId === userId) {
        return new Set(ORG_PERMISSIONS);
    }
    if (!isActiveMembership(membership)) return new Set();
    const role = normalizeRole(membership!.role);
    const set = new Set<OrgPermission>(ROLE_PERMISSIONS[role]);
    for (const grant of sanitizePermissions(membership!.permissions)) {
        set.add(grant);
    }
    return set;
};

export class OrgPermissionError extends Error {
    constructor(
        message: string,
        public readonly reason:
            | "no-session"
            | "not-found"
            | "not-member"
            | "forbidden" = "forbidden",
    ) {
        super(message);
        this.name = "OrgPermissionError";
    }
}

const loadOrgAndMembership = async (orgId: string, userId: string) => {
    const [org, membership] = await Promise.all([
        Prisma.organization.findUnique({ where: { id: orgId } }),
        Prisma.orgMembership.findUnique({
            where: { orgId_userId: { orgId, userId } },
        }),
    ]);
    return { org, membership };
};

/** Non-throwing permission check for a session against an org. */
export const hasOrgPermission = async (
    session: WebSession | null | undefined,
    orgId: string | null | undefined,
    perm: OrgPermission,
): Promise<boolean> => {
    if (!session || !orgId) return false;
    const { org, membership } = await loadOrgAndMembership(
        orgId,
        session.user.id,
    );
    if (!org) return false;
    return resolveOrgPermissions(membership, org, session.user.id).has(perm);
};

/**
 * Route guard: resolves the org + membership and asserts the permission, or
 * throws OrgPermissionError (map to 401/403/404 at the call site). Suspended
 * members are treated as non-members.
 */
export const requireOrgPermission = async (
    session: WebSession | null | undefined,
    orgId: string,
    perm: OrgPermission,
) => {
    if (!session) throw new OrgPermissionError("Not signed in.", "no-session");
    const { org, membership } = await loadOrgAndMembership(
        orgId,
        session.user.id,
    );
    if (!org) throw new OrgPermissionError("Organization not found.", "not-found");
    const isOwner = org.ownerUserId === session.user.id;
    // Anything that is not an active membership is treated as non-membership:
    // invited, declined and suspended rows all fail closed.
    if (!isOwner && !isActiveMembership(membership)) {
        throw new OrgPermissionError(
            "You are not a member of this organization.",
            "not-member",
        );
    }
    const permissions = resolveOrgPermissions(membership, org, session.user.id);
    if (!permissions.has(perm)) {
        throw new OrgPermissionError(
            "You do not have permission to do that.",
            "forbidden",
        );
    }
    return { org, membership, permissions };
};

/** Assert a session is the org owner (for owner-only, non-grantable actions). */
export const requireOrgOwner = async (
    session: WebSession | null | undefined,
    orgId: string,
) => {
    if (!session) throw new OrgPermissionError("Not signed in.", "no-session");
    const org = await Prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) throw new OrgPermissionError("Organization not found.", "not-found");
    if (org.ownerUserId !== session.user.id) {
        throw new OrgPermissionError("Owner only.", "forbidden");
    }
    return org;
};
