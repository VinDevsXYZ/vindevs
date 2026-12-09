import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    ONBOARDING_INTENTS,
    getUserFeaturePreference,
    setUserOnboardingIntent,
    type OnboardingIntent,
} from "@/services/FeaturePreferenceService";
import { Prisma } from "@/utils/prisma";
import { recordMarketplaceTermsAcceptance } from "@/services/MarketplaceService/userData";

const normalizeIntent = (value: unknown): OnboardingIntent | null | undefined => {
    if (value === null) return null;
    if (typeof value !== "string") return undefined;
    const cleaned = value.trim().toLowerCase();
    if (!cleaned) return null;
    return (ONBOARDING_INTENTS as readonly string[]).includes(cleaned)
        ? (cleaned as OnboardingIntent)
        : undefined;
};

const readMarketplaceTermsAcceptedAt = async (userId: string) => {
    const profile = await Prisma.userProfile.findUnique({
        where: { discordId: userId },
        select: { marketplaceTermsAcceptedAt: true },
    });
    return profile?.marketplaceTermsAcceptedAt ?? null;
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    try {
        const [preference, acceptedAt] = await Promise.all([
            getUserFeaturePreference(session.user.id),
            readMarketplaceTermsAcceptedAt(session.user.id),
        ]);
        return res.json({
            success: true,
            onboardingIntent: preference.onboardingIntent,
            experimentalEnabled: preference.experimentalEnabled,
            termsAccepted: Boolean(acceptedAt),
            termsAcceptedAt: acceptedAt,
        });
    } catch (error) {
        console.error("Failed to load onboarding preference:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to load onboarding preference.",
        });
    }
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const intent = normalizeIntent(req.body?.intent);
    if (intent === undefined) {
        return res.status(400).json({
            success: false,
            error: "intent must be creator, buyer, both, or empty.",
        });
    }
    const acceptTerms =
        req.body?.acceptTerms === true || req.body?.acceptTerms === "true";

    try {
        const updated = await setUserOnboardingIntent(session.user.id, intent);
        let acceptedAt = await readMarketplaceTermsAcceptedAt(session.user.id);

        if (acceptTerms && !acceptedAt) {
            acceptedAt = await recordMarketplaceTermsAcceptance(session.user.id);
            if (!acceptedAt) {
                return res.status(500).json({
                    success: false,
                    error: "Failed to record marketplace terms acceptance.",
                });
            }
        }

        return res.json({
            success: true,
            onboardingIntent: updated.onboardingIntent,
            experimentalEnabled: updated.experimentalEnabled,
            termsAccepted: Boolean(acceptedAt),
            termsAcceptedAt: acceptedAt,
        });
    } catch (error) {
        console.error("Failed to save onboarding preference:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to save onboarding preference.",
        });
    }
}
