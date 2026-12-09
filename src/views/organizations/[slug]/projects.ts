// View model for /organizations/:slug/projects.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The deal and document counts per project come from the same two org-scoped
// reads every other section makes, so a card can say what is actually inside a
// project rather than only when it was last touched. Either read may fail on
// its own, and `loadFailed` is what lets the page say the counts are
// incomplete instead of printing zeros.

import {
    listOrgCases,
    listOrgDocuments,
} from "@/services/OrganizationService";
import { listOrgProjects } from "@/services/OrgProjectService";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgProjectsData = {
    org: OrgChrome;
    projects: Awaited<ReturnType<typeof listOrgProjects>>;
    /** projectId → count, as entries because a Map does not survive JSON. */
    dealCounts: Array<[string, number]>;
    docCounts: Array<[string, number]>;
    /** True when a count read failed, so the numbers are understated. */
    loadFailed: boolean;
    canManage: boolean;
};

const countByProject = <T extends { orgProjectId: string | null }>(
    rows: T[],
): Array<[string, number]> => {
    const counts = new Map<string, number>();
    for (const row of rows) {
        if (!row.orgProjectId) continue;
        counts.set(row.orgProjectId, (counts.get(row.orgProjectId) ?? 0) + 1);
    }
    return [...counts];
};

export const load: ViewLoader<OrgProjectsData> = async (
    ctx,
): Promise<ViewResult<OrgProjectsData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, permissions } = resolved.chrome;

    let loadFailed = false;
    const [projects, cases, docs] = await Promise.all([
        listOrgProjects(org.id),
        listOrgCases(org.id).catch(() => {
            loadFailed = true;
            return [] as Awaited<ReturnType<typeof listOrgCases>>;
        }),
        listOrgDocuments(org.id).catch(() => {
            loadFailed = true;
            return [] as Awaited<ReturnType<typeof listOrgDocuments>>;
        }),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `${org.name} projects`),
            data: {
                org: resolved.chrome,
                projects,
                dealCounts: countByProject(cases),
                docCounts: countByProject(docs),
                loadFailed,
                canManage: permissions.includes("workspaces.manage"),
            },
        },
    };
};

export default load;
