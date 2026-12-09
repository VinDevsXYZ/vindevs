import { Prisma } from "@/utils/prisma";

/**
 * OrgProject, a lightweight project container that groups an organization's
 * workspaces/deals, documents and boards. Only meaningful in org context;
 * personal work never gets an orgProjectId. The container itself carries no
 * work, cases/docs reference it by id (nullable), so deleting a project
 * never destroys the underlying work.
 */

export type OrgProjectRecord = Awaited<
    ReturnType<typeof Prisma.orgProject.findUniqueOrThrow>
>;

export const PROJECT_STATUSES = ["active", "paused", "shipped", "archived"] as const;
export type OrgProjectStatus = (typeof PROJECT_STATUSES)[number];

/** Display vocabulary, kept beside the statuses so a page can never invent a
 *  fifth one or spell an existing one differently. */
export const PROJECT_STATUS_LABELS: Record<OrgProjectStatus, string> = {
    active: "Active",
    paused: "Paused",
    shipped: "Shipped",
    archived: "Archived",
};

export const normalizeProjectStatus = (value: unknown): OrgProjectStatus =>
    typeof value === "string" && (PROJECT_STATUSES as readonly string[]).includes(value)
        ? (value as OrgProjectStatus)
        : "active";

const clampText = (value: unknown, max: number): string | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, max) : null;
};

const slugify = (value: string) =>
    value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "project";

export const createOrgProject = async (input: {
    orgId: string;
    name: string;
    description?: string | null;
    createdById: string;
    coverUrl?: string | null;
}) => {
    const name = clampText(input.name, 80);
    if (!name) throw new Error("Project name is required.");
    return Prisma.orgProject.create({
        data: {
            orgId: input.orgId,
            name,
            slug: slugify(name),
            description: clampText(input.description, 600),
            coverUrl: clampText(input.coverUrl, 400),
            createdById: input.createdById,
        },
    });
};

/** All projects for an org, newest-updated first. Filtered in memory for
 *  old-row safety (orgId is a newly-added column). */
export const listOrgProjects = async (orgId: string): Promise<OrgProjectRecord[]> => {
    const rows = (await Prisma.orgProject.findMany({
        where: { orgId },
        orderBy: { updatedAt: "desc" },
        take: 200,
    })) as OrgProjectRecord[];
    return rows.filter((p) => p.orgId === orgId);
};

export const getOrgProject = async (orgId: string, projectId: string) => {
    const project = (await Prisma.orgProject.findUnique({
        where: { id: projectId },
    })) as OrgProjectRecord | null;
    if (!project || project.orgId !== orgId) return null;
    return project;
};

export const updateOrgProject = async (
    orgId: string,
    projectId: string,
    patch: {
        name?: string;
        description?: string | null;
        status?: string;
        coverUrl?: string | null;
        pinned?: boolean;
    },
) => {
    const project = await getOrgProject(orgId, projectId);
    if (!project) return null;
    const data: Record<string, unknown> = {};
    if (patch.name !== undefined) {
        const name = clampText(patch.name, 80);
        if (name) {
            data.name = name;
            data.slug = slugify(name);
        }
    }
    if (patch.description !== undefined)
        data.description = clampText(patch.description, 600);
    if (patch.status !== undefined) data.status = normalizeProjectStatus(patch.status);
    if (patch.coverUrl !== undefined) data.coverUrl = clampText(patch.coverUrl, 400);
    if (patch.pinned !== undefined) data.pinned = Boolean(patch.pinned);
    if (!Object.keys(data).length) return project;
    return Prisma.orgProject.update({ where: { id: project.id }, data });
};

export const countOrgProjects = async (orgId: string) =>
    (await listOrgProjects(orgId)).length;

/* -------------------------------------------------------------- grouping */

/**
 * Move one of the organization's own deals into a project, or out of every
 * project when `projectId` is null. Returns false when the work is not the
 * org's, so a caller can say so rather than reporting a write that never
 * happened.
 *
 * `createDealOffer` accepts an `orgProjectId` at creation time but nothing in
 * the product supplies one, so this is the only way work ever reaches a
 * project. The ids arrive from a form: ownership is proven from the rows
 * themselves, the case must already carry this org, and the project must
 * already belong to it, before a single field is written. Nothing about the
 * deal itself changes; only where it is grouped.
 */
export const setCaseProject = async (
    orgId: string,
    caseId: string,
    projectId: string | null,
): Promise<boolean> => {
    if (projectId && !(await getOrgProject(orgId, projectId))) return false;
    const record = (await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
    })) as { id: string; orgId: string | null } | null;
    if (!record || record.orgId !== orgId) return false;
    await Prisma.middlemanCase.update({
        where: { id: record.id },
        data: { orgProjectId: projectId },
    });
    return true;
};

/** The document half of {@link setCaseProject}. */
export const setDocumentProject = async (
    orgId: string,
    documentId: string,
    projectId: string | null,
): Promise<boolean> => {
    if (projectId && !(await getOrgProject(orgId, projectId))) return false;
    const record = (await Prisma.workspaceDocument.findUnique({
        where: { id: documentId },
    })) as { id: string; ownerOrgId: string | null } | null;
    if (!record || record.ownerOrgId !== orgId) return false;
    await Prisma.workspaceDocument.update({
        where: { id: record.id },
        data: { orgProjectId: projectId },
    });
    return true;
};

/* ------------------------------------------------------------- contents */

export type OrgProjectTask = {
    id: string;
    caseId: string;
    title: string;
    status: string;
    updatedAt: Date;
};

/** Board tasks under a project, addressed through the deals it groups. Tasks
 *  hang off cases, so a project's board is the union of its deals' boards. */
export const listOrgProjectTasks = async (
    caseIds: string[],
): Promise<OrgProjectTask[]> => {
    if (!caseIds.length) return [];
    const rows = (await Prisma.middlemanTask.findMany({
        where: { caseId: { in: caseIds } },
        orderBy: { updatedAt: "desc" },
        take: 300,
    })) as Array<{
        id: string;
        caseId: string;
        title: string;
        status: string;
        updatedAt: Date;
    }>;
    const allowed = new Set(caseIds);
    return rows
        .filter((t) => allowed.has(t.caseId))
        .map((t) => ({
            id: t.id,
            caseId: t.caseId,
            title: t.title,
            status: t.status,
            updatedAt: t.updatedAt,
        }));
};

export type OrgProjectPerson = {
    userId: string;
    /** Org role, or null for a counterparty who is not in the organization. */
    role: string | null;
    title: string | null;
    deals: number;
    documents: number;
    isCreator: boolean;
};

/**
 * Who is actually on a project: the two sides of every deal it groups, the
 * owner of every document in it, and whoever created it.
 *
 * A project has no membership table of its own, and giving it one would let a
 * roster claim people who have never touched the work. Derived from the work
 * itself, the list is true by construction, including the client on the other
 * side of a deal, who is on the project without being in the organization.
 */
export const listOrgProjectPeople = async (input: {
    orgId: string;
    caseIds: string[];
    docIds: string[];
    createdById?: string | null;
}): Promise<OrgProjectPerson[]> => {
    const [caseRows, docRows, memberships] = await Promise.all([
        input.caseIds.length
            ? (Prisma.middlemanCase.findMany({
                  where: { id: { in: input.caseIds } },
                  select: { id: true, clientId: true, developerId: true },
              }) as Promise<
                  Array<{ id: string; clientId: string; developerId: string }>
              >)
            : Promise.resolve([]),
        input.docIds.length
            ? (Prisma.workspaceDocument.findMany({
                  where: { id: { in: input.docIds } },
                  select: { id: true, ownerId: true },
              }) as Promise<Array<{ id: string; ownerId: string }>>)
            : Promise.resolve([]),
        Prisma.orgMembership.findMany({
            where: { orgId: input.orgId, status: "active" },
        }) as Promise<
            Array<{
                orgId: string;
                userId: string;
                role: string;
                title: string | null;
            }>
        >,
    ]);

    const people = new Map<string, OrgProjectPerson>();
    const touch = (userId: string | null | undefined) => {
        if (!userId) return null;
        const existing = people.get(userId);
        if (existing) return existing;
        const entry: OrgProjectPerson = {
            userId,
            role: null,
            title: null,
            deals: 0,
            documents: 0,
            isCreator: userId === input.createdById,
        };
        people.set(userId, entry);
        return entry;
    };

    const allowedCases = new Set(input.caseIds);
    for (const row of caseRows) {
        if (!allowedCases.has(row.id)) continue;
        for (const side of [row.clientId, row.developerId]) {
            const entry = touch(side);
            if (entry) entry.deals += 1;
        }
    }
    const allowedDocs = new Set(input.docIds);
    for (const row of docRows) {
        if (!allowedDocs.has(row.id)) continue;
        const entry = touch(row.ownerId);
        if (entry) entry.documents += 1;
    }
    touch(input.createdById);

    // orgId is re-checked in memory for old-row safety, as everywhere else.
    for (const member of memberships) {
        if (member.orgId !== input.orgId) continue;
        const entry = people.get(member.userId);
        if (!entry) continue;
        entry.role = member.role;
        entry.title = member.title ?? null;
    }

    return Array.from(people.values()).sort((a, b) => {
        const involvement =
            b.deals + b.documents - (a.deals + a.documents);
        if (involvement !== 0) return involvement;
        if (a.isCreator !== b.isCreator) return a.isCreator ? -1 : 1;
        return a.userId.localeCompare(b.userId);
    });
};
