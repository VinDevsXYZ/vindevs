import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { sendVerificationGuideToUser } from "@/services/VerificationGuideService";
import { getUserFeaturePreference } from "@/services/FeaturePreferenceService";
import { Prisma } from "@/utils/prisma";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    try {
        const [preference, profile] = await Promise.all([
            getUserFeaturePreference(session.user.id).catch(() => null),
            Prisma.userProfile
                .findUnique({
                    where: { discordId: session.user.id },
                    select: { marketplaceTermsAcceptedAt: true },
                })
                .catch(() => null),
        ]);
        const sent = await sendVerificationGuideToUser(session.user.id, {
            intent: preference?.onboardingIntent ?? null,
            termsAcceptedAt: profile?.marketplaceTermsAcceptedAt ?? null,
        });
        if (!sent) {
            return res.status(400).json({
                success: false,
                error: "Onboarding guide is not configured yet.",
            });
        }
        return res.json({ success: true });
    } catch (error) {
        console.error("Failed to resend onboarding guide:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to send onboarding guide.",
        });
    }
}
