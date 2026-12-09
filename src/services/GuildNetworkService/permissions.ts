import { Prisma } from "@/utils/prisma";
import type { WebSession } from "@/services/AuthService/sessionStore";

/**
 * Guild-scoped RBAC for the VinDevs Guild & Partner Network.
 *
 * This is a NEW authorization layer and it is deliberately not any of the
 * existing ones:
 *
 *   - It is NOT staff. A community operator is not VinDevs staff, holds no
 *     StaffDepartmentAssignment, and must never resolve a StaffAccessSnapshot.
 *     Paying for Partner status can never mint staff access.
 *   - It is NOT Discord roles. Network membership does not require the bot,
 *     and the staff snapshot's Discord-role fallback was deliberately removed
 *     from this codebase. Nothing here reads a Discord role.
 *   - It is NOT org RBAC. An Organization is a VinAuth commercial entity; a
 *     NetworkMember is an independent community. Same shape, different subject.
 *   - It is NOT the entitlement gate. This answers "may this person act for
 *     this community"; entitlements.ts answers "does this community's plan
 *     cover the feature". Commercial actions require BOTH, checking only one
 *     is a real bug class (see canManageNetworkBilling).
 *
 * `NetworkMember.ownerUserId` is the VinDevs account that owns the listing. It
 * is deliberately not `Guild.ownerId`: that is the Discord server owner, can
 * be a different person, and falls back to the literal string "unknown" on
 * create. Never authorize against it.
 */

export const NETWORK_PERMISSIONS = [
    /** Edit the listing: name, tagline, about, links, focus areas. */
    "network.profile.edit",
    /** Replace or re-validate the community's Discord invite. */
    "network.invite.manage",
    /** Submit and withdraw applications on behalf of the community. */
    "network.application.submit",
    /** Add, remove and re-role the people who can act for the community. */
    "network.members.manage",
    /** Start a Partner subscription and read billing state. */
    "network.billing",
    /** Submit events and request event support. */
    "network.events.submit",
    /** Read the contribution/earnings surface. */
    "network.earnings.read",
    /** Leave the network. Owner-only in practice; see requireNetworkOwner. */
    "network.leave",
] as const;

export type NetworkPermission = (typeof NETWORK_PERMISSIONS)[number];

export type NetworkRole = "owner" | "admin" | "member";

export const NETWORK_ROLES: NetworkRole[] = ["owner", "admin", "member"];

export const NETWORK_ROLE_LABELS: Record<NetworkRole, string> = {
    owner: "Owner",
    admin: "Admin",
    member: "Member",
};

export const NETWORK_ROLE_PERMISSIONS: Record<
    NetworkRole,
    NetworkPermission[]
> = {
    owner: [...NETWORK_PERMISSIONS],
    admin: [
        "network.profile.edit",
        "network.invite.manage",
        "network.application.submit",
        "network.members.manage",
        "network.events.submit",
        "network.earnings.read",
    ],
    // A "member" is someone listed as acting for the community, a staff
    // member of that Guild, not a member of the Discord server. Read-only
    // plus the ability to put an event forward.
    member: ["network.events.submit"],
};

export const isNetworkRole = (value: unknown): value is NetworkRole =>
    typeof value === "string" && (NETWORK_ROLES as string[]).includes(value);

export const normalizeNetworkRole = (value: unknown): NetworkRole =>
    isNetworkRole(value) ? value : "member";

type RoleRowLike = {
    role: string;
    status?: string | null;
} | null;

type MemberLike = {
    ownerUserId: string;
    status?: string | null;
} | null;

/**
 * A role row only carries permissions once it is actually active.
 *
 * Org RBAC shipped a real bug where `invited` and `suspended` rows resolved
 * the full permission set of the role they had been offered. Status is decided
 * here, once, so no call site can reintroduce it.
 */
export const isActiveNetworkRole = (row: RoleRowLike) =>
    Boolean(row) && row!.status === "active";

/**
 * Effective permissions for a user against a network member.
 *
 * Pure and synchronous so a directory or dashboard render can call it per row
 * without a query each time.
 */
export const resolveNetworkPermissions = (
    row: RoleRowLike,
    member: MemberLike,
    userId: string,
): Set<NetworkPermission> => {
    if (!member) return new Set();

    // A suspended community is read-only for everyone including its owner.
    // Suspension is a moderation state: it must not be escapable by the person
    // being moderated.
    if (member.status === "SUSPENDED") return new Set();

    // A community that has left keeps nothing. The row is retained for history.
    if (member.status === "LEFT") return new Set();

    // The registered listing owner always holds everything else.
    if (member.ownerUserId === userId) {
        return new Set(NETWORK_PERMISSIONS);
    }

    if (!isActiveNetworkRole(row)) return new Set();
    return new Set(NETWORK_ROLE_PERMISSIONS[normalizeNetworkRole(row!.role)]);
};

export class NetworkPermissionError extends Error {
    constructor(
        message: string,
        public readonly reason:
            | "no-session"
            | "not-found"
            | "not-member"
            | "suspended"
            | "forbidden" = "forbidden",
    ) {
        super(message);
        this.name = "NetworkPermissionError";
    }
}

/** HTTP status for a NetworkPermissionError, so every route maps it the same. */
export const networkPermissionStatus = (error: NetworkPermissionError) => {
    switch (error.reason) {
        case "no-session":
            return 401;
        case "not-found":
            return 404;
        default:
            return 403;
    }
};

const loadMemberAndRole = async (memberId: string, userId: string) => {
    const [member, row] = await Promise.all([
        Prisma.networkMember.findUnique({ where: { id: memberId } }),
        Prisma.networkMemberRole.findUnique({
            where: { memberId_userId: { memberId, userId } },
        }),
    ]);
    return { member, row };
};

/** Non-throwing check. Returns false for anonymous, missing and suspended. */
export const hasNetworkPermission = async (
    session: WebSession | null | undefined,
    memberId: string | null | undefined,
    permission: NetworkPermission,
): Promise<boolean> => {
    if (!session || !memberId) return false;
    const { member, row } = await loadMemberAndRole(memberId, session.user.id);
    if (!member) return false;
    return resolveNetworkPermissions(row, member, session.user.id).has(
        permission,
    );
};

/**
 * Route guard. Throws NetworkPermissionError; map with
 * networkPermissionStatus() at the call site.
 */
export const requireNetworkPermission = async (
    session: WebSession | null | undefined,
    memberId: string,
    permission: NetworkPermission,
) => {
    if (!session) {
        throw new NetworkPermissionError("Not signed in.", "no-session");
    }
    const { member, row } = await loadMemberAndRole(memberId, session.user.id);
    if (!member) {
        throw new NetworkPermissionError("Community not found.", "not-found");
    }
    if (member.status === "SUSPENDED") {
        throw new NetworkPermissionError(
            "This community is suspended from the network.",
            "suspended",
        );
    }
    const isOwner = member.ownerUserId === session.user.id;
    if (!isOwner && !isActiveNetworkRole(row)) {
        throw new NetworkPermissionError(
            "You do not act for this community.",
            "not-member",
        );
    }
    const permissions = resolveNetworkPermissions(
        row,
        member,
        session.user.id,
    );
    if (!permissions.has(permission)) {
        throw new NetworkPermissionError(
            "You do not have permission to do that.",
            "forbidden",
        );
    }
    return { member, role: row, permissions };
};

/**
 * Owner-only actions that must never become a grantable permission: transfer
 * the listing, delete it, remove the last owner.
 */
export const requireNetworkOwner = async (
    session: WebSession | null | undefined,
    memberId: string,
) => {
    if (!session) {
        throw new NetworkPermissionError("Not signed in.", "no-session");
    }
    const member = await Prisma.networkMember.findUnique({
        where: { id: memberId },
    });
    if (!member) {
        throw new NetworkPermissionError("Community not found.", "not-found");
    }
    if (member.ownerUserId !== session.user.id) {
        throw new NetworkPermissionError(
            "Only the listing owner can do that.",
            "forbidden",
        );
    }
    return member;
};

/** Every network membership a user can act for, most recent first. */
export const listNetworkMembershipsForUser = async (userId: string) => {
    const [owned, roles] = await Promise.all([
        Prisma.networkMember.findMany({
            where: { ownerUserId: userId, status: { not: "LEFT" } },
            orderBy: { createdAt: "desc" },
        }),
        Prisma.networkMemberRole.findMany({
            where: { userId, status: "active" },
            orderBy: { createdAt: "desc" },
        }),
    ]);

    const seen = new Set(owned.map((member) => member.id));
    const extraIds = roles
        .map((row) => row.memberId)
        .filter((id) => !seen.has(id));

    const extra = extraIds.length
        ? await Prisma.networkMember.findMany({
              where: { id: { in: extraIds }, status: { not: "LEFT" } },
              orderBy: { createdAt: "desc" },
          })
        : [];

    const roleByMemberId = new Map(roles.map((row) => [row.memberId, row]));

    return [...owned, ...extra].map((member) => ({
        member,
        role: (member.ownerUserId === userId
            ? "owner"
            : normalizeNetworkRole(
                  roleByMemberId.get(member.id)?.role,
              )) as NetworkRole,
    }));
};
