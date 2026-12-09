// Attach one of the caller's own asset listings to the organization.
//
// Ported from the POST half of src/routes/organizations/[slug]/assets.ts in
// Phase 2 of docs/frontend-rebuild-plan.md. Org-owned assets are a paid
// feature, so the guard answers 402 with the billing page when the plan does
// not hold it.

import { attachAssetListingToOrg } from "@/services/AssetMarketplaceService";
import { recordOrgActivity } from "@/services/OrgActivityService";
import { done, type Action } from "../_types";
import { resolveOrgForAction } from "./_guard";

export const attachOrgAsset: Action = async (ctx) => {
    const guard = await resolveOrgForAction(ctx, {
        permission: "marketplace.post",
        feature: "assets.orgOwned",
    });
    if (!guard.ok) return guard.result;
    const { org } = guard.target;
    const back = `/organizations/${org.slug}/assets`;

    const listingId =
        typeof ctx.body.listingId === "string" ? ctx.body.listingId : "";
    if (!listingId) return done(back);

    try {
        const listing = await attachAssetListingToOrg({
            listingId,
            // Scoped to the caller's own listings by the service: attaching
            // someone else's asset to your org is not a thing this grants.
            sellerId: ctx.session.user.id,
            orgId: org.id,
        });
        void recordOrgActivity({
            orgId: org.id,
            actorId: ctx.session.user.id,
            action: "asset.added",
            category: "assets",
            targetId: listing.id,
            targetLabel: listing.title,
            targetHref: `/marketplace/assets/${encodeURIComponent(listing.id)}`,
        });
        return done(back, { listingId: listing.id });
    } catch {
        /* fall through to the list, as before */
    }
    return done(back);
};
