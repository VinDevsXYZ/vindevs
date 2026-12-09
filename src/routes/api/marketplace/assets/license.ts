import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { fetchUserProfile } from "@/services/secondProfileService";
import { shouldBypassRobloxVerification } from "@/services/AuthService/localTestProfiles";
import { submitSellerLicenseApplication } from "@/services/AssetMarketplaceService";
import { sanitizeOptionalText, sanitizeUserText } from "@/utils/textFilter";

const splitList = (value: unknown) => {
    if (Array.isArray(value)) {
        return value
            .map((item) => sanitizeUserText(String(item)).trim())
            .filter(Boolean);
    }
    if (typeof value !== "string") return [];
    return value
        .split(",")
        .map((item) => sanitizeUserText(item).trim())
        .filter(Boolean);
};

export async function GET(_req: Request, res: Response) {
    return res.json({
        success: true,
        required: false,
        label: "Verified Seller badge",
        message:
            "Seller Licenses are no longer required. This endpoint accepts optional Verified Seller badge requests.",
    });
}

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const profile = await fetchUserProfile(session.user.id);
    if (!profile?.robloxId && !shouldBypassRobloxVerification(session)) {
        return res.status(403).json({
            success: false,
            error: "Verify your Roblox account before requesting a seller badge.",
        });
    }

    const summary =
        typeof req.body?.summary === "string"
            ? sanitizeUserText(req.body.summary).trim().slice(0, 1200)
            : "";
    const ownershipProof =
        typeof req.body?.ownershipProof === "string"
            ? sanitizeUserText(req.body.ownershipProof).trim().slice(0, 1200)
            : "";
    const supportPlan =
        typeof req.body?.supportPlan === "string"
            ? sanitizeUserText(req.body.supportPlan).trim().slice(0, 1200)
            : "";

    if (summary.length < 20 || ownershipProof.length < 20 || supportPlan.length < 20) {
        return res.status(400).json({
            success: false,
            error:
                "Summary, ownership proof, and support plan must each be at least 20 characters.",
        });
    }

    try {
        const badge = await submitSellerLicenseApplication({
            sellerId: session.user.id,
            skillRole: sanitizeOptionalText(
                typeof req.body?.skillRole === "string" ? req.body.skillRole : null
            ),
            portfolioUrl: sanitizeOptionalText(
                typeof req.body?.portfolioUrl === "string"
                    ? req.body.portfolioUrl
                    : null
            ),
            assetTypes: splitList(req.body?.assetTypes),
            collaborators: splitList(req.body?.collaborators),
            watermarkText: null,
            watermarkUrl: null,
            applicationData: {
                badgeLabel: "Verified Seller badge",
                summary,
                ownershipProof,
                supportPlan,
            },
        });

        return res.json({
            success: true,
            badge,
        });
    } catch (error) {
        console.error("Failed to submit verified seller badge request:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to submit badge request.",
        });
    }
}
