import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { Prisma } from "@/utils/prisma";

export async function canReviewFeedReports(userId: string) {
    if (canManageVinDevsStaff(userId)) return true;
    const access = await resolveStaffAccessSnapshot(userId).catch(() => null);
    return Boolean(access && hasDepartment(access, "administration"));
}

export const reportFeedPost = (
    post: { id: string; body: string },
    reporterId: string,
    reason: string,
) =>
    Prisma.feedReport.upsert({
        where: { postId_reporterId: { postId: post.id, reporterId } },
        create: { postId: post.id, reporterId, postBody: post.body, reason },
        update: {},
    });

export const readFeedReports = () =>
    Prisma.feedReport.findMany({
        where: { resolvedAt: null },
        select: { id: true, postBody: true, reason: true, createdAt: true },
        orderBy: { createdAt: "asc" },
        take: 50,
    });

export const resolveFeedReport = (
    id: string,
    reviewer: string,
    decision: "dismiss" | "remove",
) =>
    Prisma.$transaction(async (tx) => {
        const report = await tx.feedReport.findFirst({
            where: { id, resolvedAt: null },
            select: { postId: true },
        });
        if (!report) return false;
        const now = new Date();
        const resolved = await tx.feedReport.updateMany({
            where: { id, resolvedAt: null },
            data: { resolvedAt: now, resolvedBy: reviewer, decision },
        });
        if (!resolved.count) return false;
        if (decision === "remove") {
            await tx.feedPost.updateMany({
                where: { id: report.postId, deletedAt: null },
                data: { deletedAt: now },
            });
            await tx.feedReport.updateMany({
                where: { postId: report.postId, resolvedAt: null },
                data: { resolvedAt: now, resolvedBy: reviewer, decision },
            });
        }
        return true;
    });
