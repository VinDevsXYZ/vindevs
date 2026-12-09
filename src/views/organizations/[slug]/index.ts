// View model for /organizations/:slug — the organization's HQ overview.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Two things worth keeping as written. The activity feed is read WITH the
// viewer's permissions: without them it falls back to least privilege and
// drops member and settings rows even for the owner. And the summary numbers
// are derived from the data already fetched rather than from orgWorkSummary,
// which would re-run the same org-scoped queries.

import {
    listMembers,
    listOrgAssets,
    listOrgCases,
    listOrgDocuments,
    listOrgListings,
    resolveOrgMemberNames,
} from "@/services/OrganizationService";
import { listOrgProjects } from "@/services/OrgProjectService";
import {
    listOrgActivity,
    onlineUserIds,
} from "@/services/OrgActivityService";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgOverviewData = {
    org: OrgChrome;
    members: Awaited<ReturnType<typeof listMembers>>;
    cases: Awaited<ReturnType<typeof listOrgCases>>;
    projects: Awaited<ReturnType<typeof listOrgProjects>>;
    listings: Awaited<ReturnType<typeof listOrgListings>>;
    docs: Awaited<ReturnType<typeof listOrgDocuments>>;
    assets: Awaited<ReturnType<typeof listOrgAssets>>;
    activity: Awaited<ReturnType<typeof listOrgActivity>>;
    /** Member and actor display names, as entries (a Map is not JSON). */
    names: Array<[string, string]>;
    onlineUserIds: string[];
    summary: {
        activeDeals: number;
        completedDeals: number;
        listings: number;
        activeMembers: number;
    };
    can: {
        manageMembers: boolean;
        post: boolean;
        manageOrg: boolean;
        runProjects: boolean;
    };
};

export const load: ViewLoader<OrgOverviewData> = async (
    ctx,
): Promise<ViewResult<OrgOverviewData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, permissions } = resolved.chrome;
    const viewerPermissions = resolved.context.permissions;

    const [members, cases, projects, listings, docs, assets, activity] =
        await Promise.all([
            listMembers(org.id),
            listOrgCases(org.id),
            listOrgProjects(org.id),
            listOrgListings(org.id),
            listOrgDocuments(org.id),
            listOrgAssets(org.id),
            // Without the viewer's permissions the feed falls back to least
            // privilege and drops member/settings rows even for the owner.
            listOrgActivity(org.id, { limit: 12, viewerPermissions }),
        ]);

    const names = await resolveOrgMemberNames([
        ...members.map((member) => member.userId),
        ...activity.map((entry) => entry.actorId),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, org.name, org.tagline ?? undefined),
            data: {
                org: resolved.chrome,
                members,
                cases,
                projects,
                listings,
                docs,
                assets,
                activity,
                names: [...names],
                onlineUserIds: onlineUserIds(org.id),
                summary: {
                    activeDeals: cases.filter(
                        (entry) =>
                            entry.status !== "Completed" &&
                            entry.status !== "Disputed",
                    ).length,
                    completedDeals: cases.filter(
                        (entry) => entry.status === "Completed",
                    ).length,
                    listings: listings.length,
                    activeMembers: members.filter(
                        (member) => member.status === "active",
                    ).length,
                },
                can: {
                    manageMembers: permissions.includes("org.members.manage"),
                    post: permissions.includes("marketplace.post"),
                    manageOrg: permissions.includes("org.manage"),
                    runProjects: permissions.includes("workspaces.manage"),
                },
            },
        },
    };
};

export default load;
