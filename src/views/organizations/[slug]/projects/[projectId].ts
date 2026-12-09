// View model for /organizations/:slug/projects/:projectId.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Three things here are decisions, not plumbing:
//
// - VinDB ids may contain spaces, so the param is used exactly as Express
//   decoded it. Never trim it.
// - Each read fails on its own, so one unavailable collection degrades a single
//   section instead of blanking the page, and `loadFailed` is what lets the
//   page say the numbers are incomplete.
// - Only work that is in NO project is offered for grouping. Pulling a deal
//   straight out of another project would quietly empty that project's board.

import {
    listOrgCases,
    listOrgDocuments,
    resolveOrgMemberNames,
} from "@/services/OrganizationService";
import {
    getOrgProject,
    listOrgProjectPeople,
    listOrgProjectTasks,
    normalizeProjectStatus,
    type OrgProjectPerson,
    type OrgProjectTask,
} from "@/services/OrgProjectService";
import { onlineUserIds } from "@/services/OrgActivityService";
import { Prisma } from "@/utils/prisma";
import { queryString } from "../../../_context";
import type { ViewLoader, ViewResult } from "../../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../../_org";

/**
 * Real faces where a face exists. The freshest AuthIdentity wins, the newest
 * identity snapshot is the fallback, and a person with neither keeps the
 * initials tile rather than being handed a stranger's picture.
 */
export const resolveMemberFaces = async (
    userIds: string[],
): Promise<Map<string, string>> => {
    const ids = Array.from(new Set(userIds.filter(Boolean)));
    const faces = new Map<string, string>();
    if (!ids.length) return faces;

    const [identities, snapshots] = await Promise.all([
        Prisma.authIdentity
            .findMany({
                where: { userId: { in: ids } },
                orderBy: { updatedAt: "desc" },
                select: { userId: true, avatarUrl: true },
            })
            .catch(() => [] as Array<{ userId: string; avatarUrl: string | null }>),
        Prisma.userIdentitySnapshot
            .findMany({
                where: { userId: { in: ids } },
                orderBy: { capturedAt: "desc" },
                select: { userId: true, avatarUrl: true },
            })
            .catch(() => [] as Array<{ userId: string; avatarUrl: string | null }>),
    ]);
    for (const row of [...identities, ...snapshots]) {
        if (!row.avatarUrl || faces.has(row.userId)) continue;
        faces.set(row.userId, row.avatarUrl);
    }
    return faces;
};

type CaseRow = Awaited<ReturnType<typeof listOrgCases>>[number];
type DocRow = Awaited<ReturnType<typeof listOrgDocuments>>[number];

export type OrgProjectDetailData = {
    org: OrgChrome;
    notFound: boolean;
    project: Awaited<ReturnType<typeof getOrgProject>> | null;
    status: ReturnType<typeof normalizeProjectStatus> | null;
    canManage: boolean;
    cases: CaseRow[];
    docs: DocRow[];
    /** Work in no project at all — the only work offered for grouping. */
    freeCases: CaseRow[];
    freeDocs: DocRow[];
    /** Whether the org owns any at all, which changes the empty-state copy. */
    orgHasCases: boolean;
    orgHasDocs: boolean;
    tasks: OrgProjectTask[];
    people: OrgProjectPerson[];
    names: Array<[string, string]>;
    faces: Array<[string, string]>;
    onlineUserIds: string[];
    loadFailed: boolean;
    activeDeals: number;
    openTasks: number;
    notices: {
        error: string | null;
        saved: boolean;
        moved: boolean;
        archived: boolean;
        restored: boolean;
    };
};

export const load: ViewLoader<OrgProjectDetailData> = async (
    ctx,
): Promise<ViewResult<OrgProjectDetailData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, permissions, isArchived } = resolved.chrome;

    const projectId = String(ctx.params.projectId ?? "");
    const project = projectId
        ? await getOrgProject(org.id, projectId)
        : null;

    const notices = {
        error: queryString(ctx, "error")?.slice(0, 200) ?? null,
        saved: queryString(ctx, "saved") === "1",
        moved: queryString(ctx, "moved") === "1",
        archived: queryString(ctx, "archived") === "1",
        restored: queryString(ctx, "restored") === "1",
    };

    const empty: OrgProjectDetailData = {
        org: resolved.chrome,
        notFound: true,
        project: null,
        status: null,
        canManage: false,
        cases: [],
        docs: [],
        freeCases: [],
        freeDocs: [],
        orgHasCases: false,
        orgHasDocs: false,
        tasks: [],
        people: [],
        names: [],
        faces: [],
        onlineUserIds: [],
        loadFailed: false,
        activeDeals: 0,
        openTasks: 0,
        notices,
    };

    if (!project) {
        return {
            kind: "view",
            status: 404,
            envelope: {
                shell: orgShell(
                    ctx,
                    resolved.context,
                    `Project not found - ${org.name}`,
                ),
                data: empty,
            },
        };
    }

    let loadFailed = false;
    const [allCases, allDocs] = await Promise.all([
        listOrgCases(org.id).catch(() => {
            loadFailed = true;
            return [] as CaseRow[];
        }),
        listOrgDocuments(org.id).catch(() => {
            loadFailed = true;
            return [] as DocRow[];
        }),
    ]);
    const cases = allCases.filter((row) => row.orgProjectId === project.id);
    const docs = allDocs.filter((row) => row.orgProjectId === project.id);
    const caseIds = cases.map((row) => row.id);
    const docIds = docs.map((row) => row.id);

    const [tasks, people] = await Promise.all([
        listOrgProjectTasks(caseIds).catch(() => {
            loadFailed = true;
            return [] as OrgProjectTask[];
        }),
        listOrgProjectPeople({
            orgId: org.id,
            caseIds,
            docIds,
            createdById: project.createdById,
        }).catch(() => {
            loadFailed = true;
            return [] as OrgProjectPerson[];
        }),
    ]);

    const peopleIds = people.map((person) => person.userId);
    const [names, faces] = await Promise.all([
        resolveOrgMemberNames(peopleIds).catch(
            () => new Map<string, string>(),
        ),
        resolveMemberFaces(peopleIds),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: orgShell(
                ctx,
                resolved.context,
                `${project.name} - ${org.name}`,
            ),
            data: {
                ...empty,
                notFound: false,
                project,
                status: normalizeProjectStatus(project.status),
                canManage:
                    permissions.includes("workspaces.manage") && !isArchived,
                cases,
                docs,
                freeCases: allCases.filter((row) => !row.orgProjectId),
                freeDocs: allDocs.filter((row) => !row.orgProjectId),
                orgHasCases: allCases.length > 0,
                orgHasDocs: allDocs.length > 0,
                tasks,
                people,
                names: [...names],
                faces: [...faces],
                onlineUserIds: onlineUserIds(org.id),
                loadFailed,
                activeDeals: cases.filter(
                    (row) =>
                        row.status !== "Completed" && row.status !== "Disputed",
                ).length,
                openTasks: tasks.filter(
                    (task) =>
                        !["done", "completed"].includes(
                            task.status.toLowerCase(),
                        ),
                ).length,
            },
        },
    };
};

export default load;
