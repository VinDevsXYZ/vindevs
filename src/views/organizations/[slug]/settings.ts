// View model for /organizations/:slug/settings.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// `canManage` and `canEdit` are separate on purpose. An archived org resolves
// NO permissions at all, so "can this person edit" and "is this org editable"
// are different questions: the whole page renders read-only while archived,
// for everyone, the owner included. Collapsing them would either hide the
// settings from an owner who could restore the org, or offer edits the write
// path refuses.
//
// The transfer candidates are loaded only for an owner of a live org, because
// that is the only case in which the picker is offered at all.

import {
    listMembers,
    resolveOrgMemberNames,
} from "@/services/OrganizationService";
import { queryString } from "../../_context";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgTransferCandidate = { userId: string; label: string };

export type OrgSettingsData = {
    org: OrgChrome;
    canManage: boolean;
    canEdit: boolean;
    /** Active members other than the owner, for an ownership transfer. */
    transferCandidates: OrgTransferCandidate[];
    /** ?done= marker from a completed action, and ?error= from a refused one. */
    done: string | null;
    failure: string | null;
};

/** Active members other than the owner, with display names, for a transfer. */
const eligibleOwners = async (
    orgId: string,
    ownerUserId: string,
): Promise<OrgTransferCandidate[]> => {
    const rows = (await listMembers(orgId)).filter(
        (member) => member.status === "active" && member.userId !== ownerUserId,
    );
    const names = await resolveOrgMemberNames(rows.map((row) => row.userId));
    return rows.map((row) => ({
        userId: row.userId,
        label: `${names.get(row.userId) ?? row.userId} - ${row.role}`,
    }));
};

export const load: ViewLoader<OrgSettingsData> = async (
    ctx,
): Promise<ViewResult<OrgSettingsData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, permissions, isArchived, isOwner } = resolved.chrome;

    const canManage = permissions.includes("org.manage");
    const failure = queryString(ctx, "error");

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `Settings - ${org.name}`),
            data: {
                org: resolved.chrome,
                canManage,
                canEdit: canManage && !isArchived,
                transferCandidates:
                    isOwner && !isArchived
                        ? await eligibleOwners(org.id, org.ownerUserId)
                        : [],
                done: queryString(ctx, "done") ?? null,
                failure: failure ? failure.slice(0, 240) : null,
            },
        },
    };
};

export default load;
