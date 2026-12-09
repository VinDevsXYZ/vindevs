// View model for /organizations/:slug/listings — marketplace posts owned by
// the organization.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// `canPublish` is three conditions and all three matter: the capability, the
// plan feature, and the org not being archived. A surface that checked only the
// capability would offer a button the write path refuses.

import { listOrgListings } from "@/services/OrganizationService";
import { logWarn } from "@/utils/logger";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgListingsData = {
    org: OrgChrome;
    /** null when the listing read failed; the page says so rather than "none". */
    listings: Awaited<ReturnType<typeof listOrgListings>> | null;
    canPost: boolean;
    orgListingsEnabled: boolean;
    canPublish: boolean;
};

export const load: ViewLoader<OrgListingsData> = async (
    ctx,
): Promise<ViewResult<OrgListingsData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, permissions, features, isArchived } = resolved.chrome;

    const canPost = permissions.includes("marketplace.post");
    const orgListingsEnabled = features.includes("marketplace.listings");

    let listings: Awaited<ReturnType<typeof listOrgListings>> | null = null;
    try {
        listings = await listOrgListings(org.id);
    } catch (error) {
        logWarn("[org-listings] load failed", {
            message: error instanceof Error ? error.message : String(error),
        });
    }

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `${org.name} listings`),
            data: {
                org: resolved.chrome,
                listings,
                canPost,
                orgListingsEnabled,
                // Publishing as the org needs the capability, the plan, and a
                // live org.
                canPublish: canPost && orgListingsEnabled && !isArchived,
            },
        },
    };
};

export default load;
