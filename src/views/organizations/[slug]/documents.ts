// View model for /organizations/:slug/documents.
//
// Phase 2 of docs/frontend-rebuild-plan.md.

import { listOrgDocuments } from "@/services/OrganizationService";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgDocumentsData = {
    org: OrgChrome;
    docs: Awaited<ReturnType<typeof listOrgDocuments>>;
    /** workspaces.manage — whether this viewer can start a new document. */
    canManage: boolean;
};

export const load: ViewLoader<OrgDocumentsData> = async (
    ctx,
): Promise<ViewResult<OrgDocumentsData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, permissions } = resolved.chrome;

    const docs = await listOrgDocuments(org.id);

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `${org.name} documents`),
            data: {
                org: resolved.chrome,
                docs,
                canManage: permissions.includes("workspaces.manage"),
            },
        },
    };
};

export default load;
