// View model for /organizations/:slug/assets.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The personal-listing read is conditional on `canOwnAssets`: offering the
// attach form to someone who cannot use it would mean listing their own
// marketplace assets on a page that cannot accept them.

import { listOrgAssets } from "@/services/OrganizationService";
import { listSellerPersonalListings } from "@/services/AssetMarketplaceService";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgAssetsData = {
    org: OrgChrome;
    assets: Awaited<ReturnType<typeof listOrgAssets>>;
    /** The viewer's own listings, attachable to the org. Empty when they can't. */
    personal: Awaited<ReturnType<typeof listSellerPersonalListings>>;
    canPublish: boolean;
    orgOwnedAssets: boolean;
    canOwnAssets: boolean;
};

export const load: ViewLoader<OrgAssetsData> = async (
    ctx,
): Promise<ViewResult<OrgAssetsData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, permissions, features, isArchived } = resolved.chrome;

    const canPublish = permissions.includes("marketplace.post");
    const orgOwnedAssets = features.includes("assets.orgOwned");
    const canOwnAssets = canPublish && orgOwnedAssets && !isArchived;

    const [assets, personal] = await Promise.all([
        listOrgAssets(org.id),
        canOwnAssets
            ? listSellerPersonalListings(resolved.context.session.user.id)
            : Promise.resolve([]),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `${org.name} assets`),
            data: {
                org: resolved.chrome,
                assets,
                personal,
                canPublish,
                orgOwnedAssets,
                canOwnAssets,
            },
        },
    };
};

export default load;
