// View model for /organizations/:slug/workspaces — the org's protected deals.
//
// Phase 2 of docs/frontend-rebuild-plan.md. "Active" and "closed" are split
// here: Completed and Disputed both count as closed, which is a product rule
// rather than a rendering one.

import { listOrgCases } from "@/services/OrganizationService";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgWorkspacesData = {
    org: OrgChrome;
    active: Awaited<ReturnType<typeof listOrgCases>>;
    closed: Awaited<ReturnType<typeof listOrgCases>>;
    total: number;
};

const CLOSED = new Set(["Completed", "Disputed"]);

export const load: ViewLoader<OrgWorkspacesData> = async (
    ctx,
): Promise<ViewResult<OrgWorkspacesData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org } = resolved.chrome;

    const cases = await listOrgCases(org.id);

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `${org.name} workspaces`),
            data: {
                org: resolved.chrome,
                active: cases.filter((entry) => !CLOSED.has(entry.status)),
                closed: cases.filter((entry) => CLOSED.has(entry.status)),
                total: cases.length,
            },
        },
    };
};

export default load;
