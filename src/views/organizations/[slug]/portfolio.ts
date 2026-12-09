// View model for /organizations/:slug/portfolio.
//
// Phase 2 of docs/frontend-rebuild-plan.md. The contributor list is the ACTIVE
// membership only — a suspended or pending member is not credited on the
// organization's work.

import {
    listMembers,
    resolveOrgMemberNames,
} from "@/services/OrganizationService";
import {
    findOrgPortfolio,
    type OrgPortfolioRow,
} from "@/actions/organizations/manageOrgPortfolio";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgPortfolioContributor = {
    userId: string;
    name: string;
    role: string;
    title: string | null;
    isRegisteredOwner: boolean;
};

export type OrgPortfolioData = {
    org: OrgChrome;
    portfolio: OrgPortfolioRow | null;
    contributors: OrgPortfolioContributor[];
    /** org.manage — whether this viewer can create or publish it. */
    canManage: boolean;
};

export const load: ViewLoader<OrgPortfolioData> = async (
    ctx,
): Promise<ViewResult<OrgPortfolioData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, permissions } = resolved.chrome;

    const [portfolio, members] = await Promise.all([
        findOrgPortfolio(org.id),
        listMembers(org.id),
    ]);
    const names = await resolveOrgMemberNames(
        members.map((member) => member.userId),
    );

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `${org.name} portfolio`),
            data: {
                org: resolved.chrome,
                portfolio,
                contributors: members
                    .filter((member) => member.status === "active")
                    .map((member) => ({
                        userId: member.userId,
                        name: names.get(member.userId) ?? member.userId,
                        role: member.role,
                        title: member.title ?? null,
                        // The row says "owner" for anyone with the owner role;
                        // only one of them is the registered owner.
                        isRegisteredOwner:
                            member.role === "owner" &&
                            org.ownerUserId === member.userId,
                    })),
                canManage: permissions.includes("org.manage"),
            },
        },
    };
};

export default load;
