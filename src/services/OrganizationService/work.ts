import { Prisma } from "@/utils/prisma";
import { deriveCaseStatus } from "@/services/CaseService";

/** Resolve display names for a set of user principals (org members, actors). */
export const resolveOrgMemberNames = async (
    userIds: string[],
): Promise<Map<string, string>> => {
    const unique = Array.from(new Set(userIds.filter(Boolean)));
    if (!unique.length) return new Map();
    const rows = await Prisma.authIdentity.findMany({
        where: { userId: { in: unique } },
        select: { userId: true, displayName: true, email: true },
    });
    const map = new Map<string, string>();
    for (const row of rows) {
        if (!map.has(row.userId)) {
            map.set(row.userId, row.displayName || row.email || row.userId);
        }
    }
    return map;
};

/**
 * Org work aggregator, read helpers that surface an organization's owned
 * work (deals/workspaces, documents, listings, assets, boards) for the HQ.
 * VinDB has no server-side aggregation; every rollup is findMany + reduce,
 * and org-scoped equality filters are re-checked in memory for old-row
 * safety (orgId columns were added after existing rows were written).
 */

const firstLine = (value: string | null | undefined, max = 80): string => {
    if (!value) return "";
    const stripped = value.replace(/\s+/g, " ").trim();
    return stripped.length > max ? `${stripped.slice(0, max - 1)}…` : stripped;
};

const usd = (value: number | null | undefined): string | null =>
    typeof value === "number" && Number.isFinite(value) && value > 0
        ? `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`
        : null;

export type OrgCaseSummary = {
    id: string;
    title: string;
    status: string;
    dealValue: string | null;
    updatedAt: Date;
    orgProjectId: string | null;
};

/** Org-owned protected deals / workspaces. */
export const listOrgCases = async (orgId: string): Promise<OrgCaseSummary[]> => {
    const records = (await Prisma.middlemanCase.findMany({
        where: { orgId },
        include: { messages: { orderBy: { createdAt: "asc" }, take: 1 } },
        orderBy: { updatedAt: "desc" },
        take: 100,
    })) as Array<{
        id: string;
        orgId: string | null;
        orgProjectId: string | null;
        status: string;
        paymentStatus: string | null;
        paymentAmountUsd: number | null;
        updatedAt: Date;
        messages: Array<{ content: string | null }>;
    }>;
    return records
        .filter((r) => r.orgId === orgId)
        .map((r) => ({
            id: r.id,
            title:
                firstLine(r.messages[0]?.content) || "Protected workspace",
            status: deriveCaseStatus({
                status: r.status as never,
                paymentStatus: r.paymentStatus,
            }),
            dealValue: usd(r.paymentAmountUsd),
            updatedAt: r.updatedAt,
            orgProjectId: r.orgProjectId ?? null,
        }));
};

export type OrgDocSummary = {
    id: string;
    title: string;
    icon: string | null;
    summary: string | null;
    updatedAt: Date;
    orgProjectId: string | null;
};

/** Org-owned documents (ownerOrgId set, not archived). */
export const listOrgDocuments = async (orgId: string): Promise<OrgDocSummary[]> => {
    const docs = (await Prisma.workspaceDocument.findMany({
        where: { ownerOrgId: orgId },
        orderBy: { updatedAt: "desc" },
        take: 200,
    })) as Array<{
        id: string;
        ownerOrgId: string | null;
        orgProjectId: string | null;
        title: string;
        icon: string | null;
        summary: string | null;
        archivedAt: Date | null;
        updatedAt: Date;
    }>;
    return docs
        .filter((d) => d.ownerOrgId === orgId && !d.archivedAt)
        .map((d) => ({
            id: d.id,
            title: d.title || "Untitled document",
            icon: d.icon ?? null,
            summary: d.summary ?? null,
            updatedAt: d.updatedAt,
            orgProjectId: d.orgProjectId ?? null,
        }));
};

export type OrgListingSummary = {
    id: string;
    title: string;
    status: string;
    role: string | null;
    category: string | null;
    audience: string | null;
    createdAt: Date;
};

/** Marketplace listings published under this org (any status). */
export const listOrgListings = async (
    orgId: string,
): Promise<OrgListingSummary[]> => {
    const posts = (await Prisma.marketplacePost.findMany({
        where: { post_org_id: orgId },
        orderBy: { createdAt: "desc" },
        take: 100,
    })) as Array<{
        post_id: string;
        post_org_id: string | null;
        post_title: string | null;
        post_status: string;
        post_role: string | null;
        post_category: string | null;
        post_audience: string | null;
        createdAt: Date;
    }>;
    return posts
        .filter((p) => p.post_org_id === orgId)
        .map((p) => ({
            id: p.post_id,
            title: p.post_title || "Untitled listing",
            status: p.post_status,
            role: p.post_role ?? null,
            category: p.post_category ?? null,
            audience: p.post_audience ?? null,
            createdAt: p.createdAt,
        }));
};

export type OrgAssetSummary = {
    id: string;
    title: string;
    status: string;
    thumbnailUrl: string | null;
    priceUsd: number | null;
    createdAt: Date;
};

/** Asset-store listings owned by this org. */
export const listOrgAssets = async (orgId: string): Promise<OrgAssetSummary[]> => {
    const assets = (await Prisma.assetListing.findMany({
        where: { orgId },
        orderBy: { createdAt: "desc" },
        take: 100,
    })) as Array<{
        id: string;
        orgId: string | null;
        title: string;
        status: string;
        thumbnailUrl: string | null;
        priceUsd: number | null;
        createdAt: Date;
    }>;
    return assets
        .filter((a) => a.orgId === orgId)
        .map((a) => ({
            id: a.id,
            title: a.title,
            status: String(a.status),
            thumbnailUrl: a.thumbnailUrl ?? null,
            priceUsd: a.priceUsd ?? null,
            createdAt: a.createdAt,
        }));
};

export type OrgBoardTask = {
    id: string;
    caseId: string;
    title: string;
    status: string;
    updatedAt: Date;
};

/** Board tasks across the org's owned cases. */
export const listOrgBoardTasks = async (
    orgId: string,
): Promise<OrgBoardTask[]> => {
    const cases = await listOrgCases(orgId);
    const caseIds = cases.map((c) => c.id);
    if (!caseIds.length) return [];
    const tasks = (await Prisma.middlemanTask.findMany({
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
    const idSet = new Set(caseIds);
    return tasks
        .filter((t) => idSet.has(t.caseId))
        .map((t) => ({
            id: t.id,
            caseId: t.caseId,
            title: t.title,
            status: t.status,
            updatedAt: t.updatedAt,
        }));
};

export type OrgWorkSummary = {
    workspaces: number;
    activeDeals: number;
    documents: number;
    listings: number;
    assets: number;
    boards: number;
    dealValueUsd: number;
};

/** Counts + totals for the HQ header and section badges. */
export const orgWorkSummary = async (orgId: string): Promise<OrgWorkSummary> => {
    const [cases, docs, listings, assets, tasks] = await Promise.all([
        listOrgCases(orgId),
        listOrgDocuments(orgId),
        listOrgListings(orgId),
        listOrgAssets(orgId),
        listOrgBoardTasks(orgId),
    ]);
    const activeDeals = cases.filter(
        (c) => c.status !== "Completed" && c.status !== "Disputed",
    ).length;
    const dealValueUsd = cases.reduce((sum, c) => {
        const n = c.dealValue ? Number(c.dealValue.replace(/[^0-9.]/g, "")) : 0;
        return sum + (Number.isFinite(n) ? n : 0);
    }, 0);
    return {
        workspaces: cases.length,
        activeDeals,
        documents: docs.length,
        listings: listings.length,
        assets: assets.length,
        boards: tasks.length,
        dealValueUsd,
    };
};
