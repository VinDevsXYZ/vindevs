// View model for /organizations/:slug/members.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// `includeInactive` is tied to the management capability on purpose: a manager
// sees the declined and departed rows so a refused invite reads as a decision
// rather than as a person who vanished, and everyone else sees the roster.
// That is a read decision, so the flag resolves here and the page does not get
// to choose.

import {
    listMembers,
    ORG_PERMISSIONS,
    ORG_ROLES,
    resolveOrgMemberNames,
    sanitizePermissions,
    type OrgPermission,
} from "@/services/OrganizationService";
import { onlineUserIds } from "@/services/OrgActivityService";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgMemberRow = {
    userId: string;
    name: string;
    role: string;
    title: string | null;
    status: string;
    /** The registered owner, not merely someone holding the owner role. */
    isRegisteredOwner: boolean;
    /** Declined or left: kept as a record, resolves no permissions. */
    isHistory: boolean;
    online: boolean;
    /** Extra grants on top of the role, sanitized. */
    grants: OrgPermission[];
    /** The reversible half of removal, when it applies at all. */
    statusAction: { action: "suspend" | "reinstate"; label: string } | null;
};

export type OrgMembersData = {
    org: OrgChrome;
    members: OrgMemberRow[];
    activeCount: number;
    canManage: boolean;
    /** The role and permission vocabularies the management form offers. */
    roles: readonly string[];
    permissionKeys: readonly OrgPermission[];
};

export const load: ViewLoader<OrgMembersData> = async (
    ctx,
): Promise<ViewResult<OrgMembersData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, permissions } = resolved.chrome;
    const canManage = permissions.includes("org.members.manage");

    const members = await listMembers(org.id, { includeInactive: canManage });
    const names = await resolveOrgMemberNames(
        members.map((member) => member.userId),
    );
    const online = new Set(onlineUserIds(org.id));

    const rows: OrgMemberRow[] = members.map((member) => {
        const isHistory =
            member.status === "declined" || member.status === "left";
        return {
            userId: member.userId,
            name: names.get(member.userId) ?? member.userId,
            role: member.role,
            title: member.title ?? null,
            status: member.status,
            isRegisteredOwner:
                member.role === "owner" && org.ownerUserId === member.userId,
            isHistory,
            online: online.has(member.userId),
            grants: sanitizePermissions(member.permissions),
            statusAction:
                member.status === "active"
                    ? { action: "suspend", label: "Suspend" }
                    : member.status === "suspended"
                      ? { action: "reinstate", label: "Reinstate" }
                      : null,
        };
    });

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `${org.name} members`),
            data: {
                org: resolved.chrome,
                members: rows,
                activeCount: rows.filter((row) => row.status === "active")
                    .length,
                canManage,
                roles: ORG_ROLES,
                permissionKeys: ORG_PERMISSIONS,
            },
        },
    };
};

export default load;
