import { Prisma } from "@/utils/prisma";

export type SubmissionScope = "marketplace" | "portfolio";

export type SubmissionMuteStatus = {
    active: boolean;
    until: Date | null;
    reason: string | null;
    byId: string | null;
};

export const resolveSubmissionMute = (
    profile: {
        marketplaceMuteUntil?: Date | null;
        marketplaceMuteReason?: string | null;
        marketplaceMuteById?: string | null;
        portfolioMuteUntil?: Date | null;
        portfolioMuteReason?: string | null;
        portfolioMuteById?: string | null;
    } | null,
    scope: SubmissionScope
): SubmissionMuteStatus => {
    if (!profile) {
        return { active: false, until: null, reason: null, byId: null };
    }

    const now = Date.now();
    if (scope === "marketplace") {
        const until = profile.marketplaceMuteUntil ?? null;
        const active = until ? until.getTime() > now : false;
        return {
            active,
            until: active ? until : null,
            reason: active ? profile.marketplaceMuteReason ?? null : null,
            byId: active ? profile.marketplaceMuteById ?? null : null,
        };
    }

    const until = profile.portfolioMuteUntil ?? null;
    const active = until ? until.getTime() > now : false;
    return {
        active,
        until: active ? until : null,
        reason: active ? profile.portfolioMuteReason ?? null : null,
        byId: active ? profile.portfolioMuteById ?? null : null,
    };
};

export const getSubmissionMute = async (
    userId: string,
    scope: SubmissionScope
) => {
    const profile = await Prisma.userProfile.findUnique({
        where: { discordId: userId },
        select: {
            marketplaceMuteUntil: true,
            marketplaceMuteReason: true,
            marketplaceMuteById: true,
            portfolioMuteUntil: true,
            portfolioMuteReason: true,
            portfolioMuteById: true,
        },
    });
    return resolveSubmissionMute(profile, scope);
};
