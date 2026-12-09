import { Prisma } from "@/utils/prisma";
import {
    formatMarketplaceWorkflowStatus,
    getMarketplaceStatusGuidance,
    resolveMarketplaceStatus,
    type MarketplaceStatus,
} from "@/services/MarketplaceStatusService";

export type ReviewTrackingItem = {
    id: string;
    kind: string;
    title: string;
    status: MarketplaceStatus;
    workflowStatus: string;
    reviewer: string;
    nextStep: string;
    expectedWait: string;
    updatedAt: Date;
    href?: string;
};

const reviewInfo = (kind: string, statusValue: unknown, reviewerId?: string | null) => {
    const workflowStatus = formatMarketplaceWorkflowStatus(statusValue);
    const status = resolveMarketplaceStatus(statusValue, { reviewerId });
    const guidance = getMarketplaceStatusGuidance(status, statusValue);
    const complete =
        status === "Approved" || status === "Rejected" || status === "Archived";

    return {
        status,
        workflowStatus,
        reviewer: reviewerId || (complete ? "Review team" : "Unassigned review queue"),
        nextStep: guidance.nextStep,
        expectedWait: complete
            ? "Complete"
            : kind === "Verification request"
              ? "Usually within a few minutes"
              : kind === "Report"
                ? "Usually within 1-3 days"
                : guidance.expectedWait,
    };
};

export const getUserReviewTracking = async (
    userId: string
): Promise<ReviewTrackingItem[]> => {
    // This aggregator has no plugin mechanism: every queue a user can be
    // waiting on has to be added to this Promise.all by hand, or the applicant
    // sees nothing on their "my reviews" surface.
    const [
        posts,
        portfolios,
        assets,
        skills,
        staffApplications,
        reports,
        verifications,
        networkApplications,
    ] = await Promise.all([
            Prisma.marketplacePost.findMany({
                where: { author_id: userId },
                orderBy: { updatedAt: "desc" },
                take: 8,
                select: {
                    post_id: true,
                    post_title: true,
                    post_status: true,
                    reviewer_id: true,
                    updatedAt: true,
                },
            }),
            Prisma.portfolio.findMany({
                where: { discordId: userId },
                orderBy: { updatedAt: "desc" },
                take: 4,
                select: {
                    id: true,
                    title: true,
                    slug: true,
                    status: true,
                    reviewerId: true,
                    updatedAt: true,
                },
            }),
            Prisma.assetListing.findMany({
                where: { sellerId: userId },
                orderBy: { updatedAt: "desc" },
                take: 8,
                select: {
                    id: true,
                    title: true,
                    status: true,
                    updatedAt: true,
                    reviews: {
                        orderBy: { createdAt: "desc" },
                        take: 1,
                        select: { reviewerId: true },
                    },
                },
            }),
            Prisma.skillApplication.findMany({
                where: { applicantId: userId },
                orderBy: { updatedAt: "desc" },
                take: 6,
                select: {
                    id: true,
                    skillKey: true,
                    status: true,
                    reviewerId: true,
                    updatedAt: true,
                },
            }),
            Prisma.staffApplication.findMany({
                where: { applicantId: userId },
                orderBy: { updatedAt: "desc" },
                take: 6,
                select: {
                    id: true,
                    departmentKey: true,
                    status: true,
                    reviewerId: true,
                    updatedAt: true,
                },
            }),
            Prisma.portfolioReport.findMany({
                where: { reporterId: userId },
                orderBy: { createdAt: "desc" },
                take: 6,
                select: { id: true, reason: true, createdAt: true },
            }),
            Prisma.linkingSession.findMany({
                where: { discordId: userId },
                take: 6,
                select: { stateId: true, stateStatus: true },
            }),
            Prisma.networkApplication.findMany({
                where: { applicantId: userId },
                orderBy: { updatedAt: "desc" },
                take: 6,
                select: {
                    id: true,
                    communityName: true,
                    status: true,
                    reviewerId: true,
                    updatedAt: true,
                },
            }),
        ]);

    const items: ReviewTrackingItem[] = [];
    const push = (
        base: Omit<
            ReviewTrackingItem,
            "status" | "workflowStatus" | "reviewer" | "nextStep" | "expectedWait"
        >,
        status: unknown,
        reviewerId?: string | null
    ) => items.push({ ...base, ...reviewInfo(base.kind, status, reviewerId) });

    posts.forEach((item) =>
        push(
            {
                id: item.post_id,
                kind: "Marketplace post",
                title: item.post_title || "Marketplace post",
                updatedAt: item.updatedAt,
                href: `/marketplace?post=${item.post_id}`,
            },
            item.post_status,
            item.reviewer_id
        )
    );
    portfolios.forEach((item) =>
        push(
            {
                id: item.id,
                kind: "Portfolio",
                title: item.title || "Portfolio",
                updatedAt: item.updatedAt,
                href: `/portfolios/${item.slug}`,
            },
            item.status,
            item.reviewerId
        )
    );
    assets.forEach((item) =>
        push(
            {
                id: item.id,
                kind: "Asset",
                title: item.title,
                updatedAt: item.updatedAt,
                href: `/marketplace/assets/${item.id}`,
            },
            item.status,
            item.reviews[0]?.reviewerId
        )
    );
    skills.forEach((item) =>
        push(
            {
                id: item.id,
                kind: "Skill role application",
                title: item.skillKey,
                updatedAt: item.updatedAt,
                href: "/profile/admissions",
            },
            item.status,
            item.reviewerId
        )
    );
    staffApplications.forEach((item) =>
        push(
            {
                id: item.id,
                kind: "Staff application",
                title: item.departmentKey,
                updatedAt: item.updatedAt,
                href: "/profile/admissions",
            },
            item.status,
            item.reviewerId
        )
    );
    reports.forEach((item) =>
        push(
            {
                id: item.id,
                kind: "Report",
                title: item.reason || "Portfolio report",
                updatedAt: item.createdAt,
            },
            "Received"
        )
    );
    verifications.forEach((item) =>
        push(
            {
                id: item.stateId,
                kind: "Verification request",
                title: "Roblox verification",
                updatedAt: new Date(),
                href: "/verify",
            },
            item.stateStatus
        )
    );
    networkApplications.forEach((item) =>
        push(
            {
                id: item.id,
                kind: "Network application",
                title: item.communityName,
                updatedAt: item.updatedAt,
                href: `/network/applications/${item.id}`,
            },
            item.status,
            // Deliberately not passed: `reviewerId` is a superuser's Discord
            // id, and this row renders on the applicant's own surface.
            // resolveMarketplaceStatus only uses it to decide "assigned vs
            // unassigned", which is not information the applicant is owed.
            null
        )
    );

    return items
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, 30);
};
