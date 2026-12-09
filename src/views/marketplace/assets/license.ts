// View model for /marketplace/assets/license — the verified-seller badge.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Behind the Discord marketplace
// gate; the gate verdict comes from src/views/marketplace/_gate.ts, which
// records the impression.

import { getAssetSellerLicense } from "@/services/AssetMarketplaceService";
import type { ViewLoader, ViewResult } from "../../_types";
import { resolveMarketplaceGate } from "../_gate";

export type AssetLicenseData = {
    /** The caller's existing application, if they have one. */
    existing: Awaited<ReturnType<typeof getAssetSellerLicense>> | null;
};

export const load: ViewLoader<AssetLicenseData> = async (
    ctx,
): Promise<ViewResult<AssetLicenseData>> => {
    const gate = await resolveMarketplaceGate(ctx, {
        gate: "asset_license",
        path: "/marketplace/assets/license",
        title: "Verified Seller Badge",
    });
    if (!gate.ok) return gate.result;
    // hasDiscordMarketplaceAccess cannot pass without a session.
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: "/login?redirect=/marketplace/assets/license",
        };
    }

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Verified Seller Badge",
                navActive: "/marketplace",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                existing:
                    (await getAssetSellerLicense(ctx.session.user.id)) ?? null,
            },
        },
    };
};

export default load;
