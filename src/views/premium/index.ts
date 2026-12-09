// View model for /premium — what Premium changes, and what it costs.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The pricing is computed, not asserted. Each pack's effective 30-day rate is
// derived from its own length, and the recommended plan is the one with the
// lowest rate rather than whichever sits first in the catalog — so "cheaper
// per day" is shown rather than claimed, and reordering the catalog cannot
// silently change which plan is recommended.
//
// `multipleTerms` exists because copy that promises a choice of terms has to
// earn it. Deployments configure their own packs (STRIPE_PREMIUM_PACKS) and the
// current one ships a single 30-day term; with one pack the page must not
// invite anyone to "see plans".

import Configuration from "@/Configuration";
import { getPremiumPacks } from "@/services/Payments/catalog";
import { getPremiumState } from "@/services/PremiumService";
import {
    PREMIUM_ASSET_PLATFORM_FEE_PERCENT,
    STANDARD_ASSET_PLATFORM_FEE_PERCENT,
} from "@/services/AssetMarketplaceService/fees";
import { absoluteUrl } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";

// Matches the page's own formatter: whole dollars lose the ".00".
const formatUsd = (value: number) => `$${value.toFixed(2).replace(/\.00$/, "")}`;

export type PremiumPlanOption = {
    pack: ReturnType<typeof getPremiumPacks>[number];
    /** The pack's price per 30 days, which is what makes packs comparable. */
    rate: number;
    /** Percent saved against the base monthly rate; never negative. */
    discount: number;
    /** The cheapest rate on offer, and only when there is a choice. */
    featured: boolean;
};

export type PremiumViewData = {
    premiumState: { active: boolean; expiresAt: Date | string | null };
    baseMonthlyPrice: number;
    plans: PremiumPlanOption[];
    /** False when the deployment ships a single term. */
    multipleTerms: boolean;
    /** Where the primary call to action goes for this visitor. */
    plansHref: string;
};

export const load: ViewLoader<PremiumViewData> = async (
    ctx,
): Promise<ViewResult<PremiumViewData>> => {
    const premiumState = ctx.session
        ? await getPremiumState(ctx.session.user.id).catch(() => ({
              active: false,
              expiresAt: null,
              tier: "free",
          }))
        : { active: false, expiresAt: null, tier: "free" };

    const packs = getPremiumPacks();
    const baseMonthlyPrice =
        Configuration.premium.monthlyPriceUsd ?? packs[0]?.amountUsd ?? 9.99;

    const priced = packs.map((pack) => {
        const periods = Math.max(1, pack.days / 30);
        const rate = pack.amountUsd / periods;
        return {
            pack,
            rate,
            discount: Math.max(
                0,
                Math.round((1 - rate / baseMonthlyPrice) * 100),
            ),
        };
    });
    const bestRate = priced.reduce(
        (best, entry) => (entry.rate < best ? entry.rate : best),
        Number.POSITIVE_INFINITY,
    );
    const multipleTerms = priced.length > 1;

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Premium",
                // Quotes the live fee figures and the live price, so a catalog
                // change can never leave a stale number in a search result.
                description: `VinDevs Premium drops the asset seller fee from ${STANDARD_ASSET_PLATFORM_FEE_PERCENT}% to ${PREMIUM_ASSET_PLATFORM_FEE_PERCENT}%, doubles portfolio capacity, and adds marketplace bookmarks, extra views, and creator tools. ${formatUsd(baseMonthlyPrice)} for 30 days, paid once.`,
                navActive: "/premium",
                bodyClassName: "premium-index",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: absoluteUrl(ctx, ctx.originalUrl || "/premium"),
                    badge: "Premium",
                },
            },
            data: {
                premiumState: {
                    active: Boolean(premiumState.active),
                    expiresAt: premiumState.expiresAt ?? null,
                },
                baseMonthlyPrice,
                plans: priced.map((entry) => ({
                    ...entry,
                    featured: entry.rate === bestRate && multipleTerms,
                })),
                multipleTerms,
                // Signed out, the plan anchor is useless until they are back:
                // send them through login and return them to it.
                plansHref: ctx.session
                    ? "#premium-plans"
                    : `/login/start?next=${encodeURIComponent(
                          "/premium#premium-plans",
                      )}`,
            },
        },
    };
};

export default load;
