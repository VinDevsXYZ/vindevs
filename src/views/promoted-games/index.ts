// View model for /promoted-games — paid listings for Roblox games.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// `sellable` is the offer's own availability, and it drives two unrelated
// things that must agree: whether anyone can buy a promotion, and whether this
// page is worth indexing. A paused offer with an indexable page sends search
// traffic to a thing that cannot be bought, so the robots directive follows
// the offer rather than being set once and forgotten.
//
// Active and owned promotions are read in one call. They overlap — an owner's
// live promotion is in both — and the surface shows them in different places,
// so they stay as two lists rather than one list plus a flag.

import { getOfferAvailability } from "@/services/Payments/offerAvailability";
import { loadPromotionViews } from "@/services/PromotedGamesService";
import { buildAbsoluteUrl } from "@/utils/html";
import type { ViewLoader, ViewResult } from "../_types";

type PromotionViews = Awaited<ReturnType<typeof loadPromotionViews>>;

export type PromotedGamesViewData = {
    /** Live promotions, newest first, capped at the page's grid size. */
    activePromotions: PromotionViews["active"];
    /** This viewer's own promotions, at any status. Empty when signed out. */
    ownedPromotions: PromotionViews["owned"];
    /** Whether a promotion can be bought at all right now. */
    paidPromotionSellable: boolean;
};

export const load: ViewLoader<PromotedGamesViewData> = async (
    ctx,
): Promise<ViewResult<PromotedGamesViewData>> => {
    const paidPromotionSellable =
        getOfferAvailability("promoted_game").sellable;

    const { active, owned } = await loadPromotionViews({
        ownerId: ctx.session?.user.id ?? null,
        activeLimit: 9,
    });

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Promotions",
                description:
                    "Paid promotions for Roblox games on VinDevs, showing the player count, visits, and favorites Roblox reports for each game.",
                navActive: "/promoted-games",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: buildAbsoluteUrl("/promoted-games"),
                    // The offer is paused and the page is deliberately absent
                    // from signed-out navigation, so there is nothing here
                    // worth indexing yet. It un-pauses with the offer.
                    robots: paidPromotionSellable
                        ? undefined
                        : "noindex, follow",
                },
            },
            data: {
                activePromotions: active,
                ownedPromotions: owned,
                paidPromotionSellable,
            },
        },
    };
};

export default load;
