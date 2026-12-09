import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import {
    canManageVinDevsStaff,
    getGuildById,
} from "@/services/GuildService";
import {
    getSkillRoleKeyLabel,
    isSkillReviewer,
} from "@/services/SkillRoleService";
import { isAdmissionsEvaluator } from "@/services/AdmissionsService";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";

const normalizeScope = (value: string | undefined | null) => {
    const normalized = (value || "").toLowerCase();
    return normalized === "review" ? "review" : "mine";
};

const resolveGuildName = async (guildId: string, cache: Map<string, string>) => {
    if (cache.has(guildId)) return cache.get(guildId) ?? guildId;
    const guild = await getGuildById(guildId);
    if (guild?.name) {
        cache.set(guildId, guild.name);
        return guild.name;
    }
    cache.set(guildId, guildId);
    return guildId;
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const scope = normalizeScope(typeof req.query.scope === "string" ? req.query.scope : undefined);
    const guildId = typeof req.query.guildId === "string" ? req.query.guildId : undefined;

    try {
        if (scope === "review") {
            const canReviewAll = canManageVinDevsStaff(session.user.id);
            const admissionsAccess = await isAdmissionsEvaluator(session.user.id);
            const reviewerForGuild = guildId
                ? await isSkillReviewer(session.user.id, guildId)
                : false;
            if (!canReviewAll && !admissionsAccess && !reviewerForGuild) {
                return res.status(403).json({
                    success: false,
                    error: "Not permitted to review skill applications.",
                });
            }

            const where: any = { status: "Pending" };
            if (guildId) where.guildId = guildId;

            const applications = await Prisma.skillApplication.findMany({
                where,
                orderBy: { createdAt: "desc" },
                take: 100,
            });
            const guildNameCache = new Map<string, string>();

            const enriched = await Promise.all(
                applications.map(async (application) => {
                    const skillLabel = await getSkillRoleKeyLabel(
                        application.guildId,
                        application.skillKey
                    );
                    const guildName = await resolveGuildName(application.guildId, guildNameCache);
                    return {
                        id: application.id,
                        applicantId: application.applicantId,
                        guildId: application.guildId,
                        guildName,
                        skillKey: application.skillKey,
                        skillLabel,
                        status: application.status,
                        overallStatus: resolveMarketplaceStatus(application.status, {
                            reviewerId: application.reviewerId,
                        }),
                        reviewerId: application.reviewerId,
                        reviewerMessage: application.reviewerMessage,
                        motivation: application.motivation,
                        applicationData: application.applicationData ?? null,
                        createdAt: application.createdAt,
                        updatedAt: application.updatedAt,
                    };
                })
            );

            return res.json({ success: true, applications: enriched });
        }

        const applications = await Prisma.skillApplication.findMany({
            where: { applicantId: session.user.id },
            orderBy: { createdAt: "desc" },
        });
        const guildNameCache = new Map<string, string>();

        const enriched = await Promise.all(
            applications.map(async (application) => {
                const skillLabel = await getSkillRoleKeyLabel(
                    application.guildId,
                    application.skillKey
                );
                const guildName = await resolveGuildName(application.guildId, guildNameCache);
                return {
                    id: application.id,
                    guildId: application.guildId,
                    guildName,
                    skillKey: application.skillKey,
                    skillLabel,
                    status: application.status,
                    overallStatus: resolveMarketplaceStatus(application.status, {
                        reviewerId: application.reviewerId,
                    }),
                    reviewerMessage: application.reviewerMessage,
                    createdAt: application.createdAt,
                    updatedAt: application.updatedAt,
                    approvedAt: application.approvedAt,
                };
            })
        );

        return res.json({ success: true, applications: enriched });
    } catch (error) {
        console.error("Failed to fetch skill applications:", error);
        return res.status(500).json({
            success: false,
            error: "Unable to load skill applications at this time.",
        });
    }
}
