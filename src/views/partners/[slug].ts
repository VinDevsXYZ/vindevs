// View model for /partners/[slug] — a tracked partner landing variant.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Nothing here is a better deal than the marketplace, so the model carries no
// partner-specific terms: the same protection story, the same hold window, and
// an attribution key on the call to action.
//
// SIDE EFFECTS STAY ON THE ROUTE. Two things happen on this request that are
// not reads — `rememberPartner` appends a `vd_partner` cookie to the response
// and `recordPartnerVisit` writes a GrowthEvent — and a loader may not touch
// `res`. They remain in src/routes/partners/[slug].ts, and the Next port has
// to re-issue the cookie from its own route handler after reading this model.
// `partnerCookieKey` is here so it can.

import { MIDDLEMAN_HOLD_DAYS } from "@/services/MiddlemanService/policy";
import {
    buildPartnerLandingHref,
    getPublishedPartner,
    type Partner,
} from "@/services/PartnerService";
import { buildAbsoluteUrl } from "@/utils/html";
import type { ViewLoader, ViewResult } from "../_types";

export type PartnerViewData = {
    partner: Partner;
    /** The marketplace link, already carrying `partner` and `source`. */
    primaryHref: string;
    /** The attribution key the surface must persist for a later hire. */
    partnerCookieKey: string;
    /** Days funds stay protected after approval, from policy rather than copy. */
    holdDays: number;
};

export const load: ViewLoader<PartnerViewData> = async (
    ctx,
): Promise<ViewResult<PartnerViewData>> => {
    const rawSlug = typeof ctx.params.slug === "string" ? ctx.params.slug : "";
    const partner = getPublishedPartner(rawSlug);

    if (!partner) {
        return {
            kind: "error",
            status: 404,
            code: "partner_not_found",
            message:
                "This partner page is not available. Browse the VinDevs marketplace and hire directly.",
            shell: {
                title: "Partner page not found",
                description:
                    "This partner page is not available. Browse the VinDevs marketplace and hire directly.",
                navActive: "/marketplace",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: buildAbsoluteUrl("/marketplace"),
                    robots: "noindex, follow",
                },
            },
        };
    }

    const description = partner.intro.slice(0, 150);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: `${partner.name} and VinDevs`,
                description,
                navActive: "/marketplace",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    // The site base, not the request origin: this is a canonical
                    // URL and a localhost capture of it would ship as one.
                    url: buildAbsoluteUrl(
                        `/partners/${encodeURIComponent(partner.slug)}`,
                    ),
                    description,
                    // A tracked variant of the same marketplace. /marketplace is
                    // the page that should rank; this one exists to be linked.
                    robots: "noindex, follow",
                },
            },
            data: {
                partner,
                primaryHref: buildPartnerLandingHref(partner),
                partnerCookieKey: partner.slug,
                holdDays: MIDDLEMAN_HOLD_DAYS,
            },
        },
    };
};

export default load;
