import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasAnyDepartmentOf,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { reviewSellerLicense } from "@/services/AssetMarketplaceService";
import { sanitizeOptionalText } from "@/utils/textFilter";
import { recordEngagementEvent } from "@/services/EngagementGiveawayService";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const access = await resolveStaffAccessSnapshot(session.user.id);
    const isAuthorized =
        isSuperuser ||
        hasAnyDepartmentOf(access, ["marketplace", "admissions_evaluators"]);
    if (!isAuthorized) {
        return res.status(403).json({
            success: false,
            error: "Marketplace + Admissions access required.",
        });
    }

    const sellerId = req.params.sellerId;
    if (!sellerId) {
        return res.status(400).json({
            success: false,
            error: "Missing seller id.",
        });
    }

    const statusRaw =
        typeof req.body?.status === "string"
            ? req.body.status.trim().toUpperCase()
            : "";
    const status =
        statusRaw === "APPROVED" ||
        statusRaw === "REJECTED" ||
        statusRaw === "REVOKED"
            ? statusRaw
            : null;

    if (!status) {
        return res.status(400).json({
            success: false,
            error: "Invalid badge decision.",
        });
    }
    if (status === "REVOKED" && !isSuperuser) {
        return res.status(403).json({
            success: false,
            error: "Only superusers can revoke Verified Seller badges.",
        });
    }

    const tierRaw =
        typeof req.body?.tier === "string"
            ? req.body.tier.trim().toUpperCase()
            : "";
    const tier =
        tierRaw === "BASE" || tierRaw === "SENIOR" ? tierRaw : undefined;

    const notes = sanitizeOptionalText(
        typeof req.body?.notes === "string" ? req.body.notes : null
    );

    try {
        const license = await reviewSellerLicense({
            sellerId,
            reviewerId: session.user.id,
            status,
            tier,
            notes: notes ?? null,
        });

        if (status === "APPROVED") {
            void recordEngagementEvent({
                source: "WEBSITE",
                targetKey: "verified_seller_badge",
                triggerKey: "approved",
                userId: sellerId,
                metadata: {
                    tier: tier ?? null,
                },
            }).catch((error) => {
                console.error("Failed to record verified seller badge engagement event:", error);
            });
        }

        return res.json({ success: true, license });
    } catch (error) {
        console.error("Failed to review verified seller badge:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to review seller badge.",
        });
    }
}
