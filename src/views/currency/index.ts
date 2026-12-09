// View model for /currency — the VinToken shop and the wallet.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// EVERY CONSTANT THE SHOP PRINTS TRAVELS IN THE MODEL. The page quotes the
// Theme Mode name, its warning, its unlock price and the Vinyl exchange rate
// straight out of ExperienceService, and the Robux warning out of
// Configuration. A loader that returned only the wallet balances would hand the
// rebuilt page an invitation to hardcode "75 VinTokens" and "20 Vinyls", which
// is the second rule in §11 of the plan.
//
// The two payment rails are each gated on their own switch. `stripe.enabled`
// and `robux.enabled` are read from Configuration here rather than inferred
// from an empty catalog, because both catalogs have defaults and would look
// available with the processor switched off.

import Configuration from "@/Configuration";
import {
    DECORATION_CATALOG,
    HYPE_MODE_NAME,
    HYPE_UNLOCK_COST,
    HYPE_WIFI_WARNING,
    VINTOKEN_EXCHANGE_RATE,
    getExperienceSnapshot,
} from "@/services/ExperienceService";
import {
    getRobuxVinTokenPacks,
    getRobuxWarningMessage,
    getStripeCatalog,
} from "@/services/Payments/catalog";
import { formatNumber } from "@/utils/html";
import type {
    CurrencyPaymentState,
    CurrencyViewData,
} from "@contracts/currency";
import { queryString } from "../_context";
import type { ViewContext, ViewResult } from "../_types";

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<CurrencyViewData>> => {
    // The shop is readable signed out: the catalog and both price lists are
    // public, and only the wallet needs an account.
    const experience = ctx.session
        ? await getExperienceSnapshot(ctx.session.user.id).catch(() => null)
        : null;

    const paymentStateRaw = queryString(ctx, "payment") ?? "";
    const paymentState: CurrencyPaymentState =
        paymentStateRaw === "success" || paymentStateRaw === "cancel"
            ? paymentStateRaw
            : "";

    const vinTokens = experience?.vinTokens ?? 0;
    const vinyls = experience?.vinyls ?? 0;

    // The snapshot predates premium living on it, so these two reads are not on
    // its published type.
    const premium = (
        experience as {
            premium?: {
                active?: boolean;
                expiresAt?: string | null;
                premiumExpiresAt?: string | null;
            };
        } | null
    )?.premium;
    const premiumExpiresAt =
        premium?.expiresAt ?? premium?.premiumExpiresAt ?? null;
    const premiumExpiresAtIso = premiumExpiresAt
        ? new Date(premiumExpiresAt).toISOString()
        : null;

    const stripeCatalog = getStripeCatalog();

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "VinTokens",
                navActive: "/currency",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                experience: experience
                    ? (experience as unknown as Record<string, unknown>)
                    : null,
                // Null, not zeroes: the page passes no experience chrome at all
                // when there is no snapshot.
                experienceChrome: experience
                    ? {
                          hypeEnabled: Boolean(
                              experience.hype?.enabled &&
                                  experience.hype?.unlocked,
                          ),
                          marketplaceDecoration:
                              experience.decorations?.activeMarketplace ?? null,
                          portfolioDecoration:
                              experience.decorations?.activePortfolio ?? null,
                          premiumActive: Boolean(premium?.active),
                          premiumExpiresAt: premiumExpiresAtIso,
                          balances: {
                              vinyls: experience.vinyls ?? 0,
                              vinTokens: experience.vinTokens ?? 0,
                          },
                      }
                    : null,
                decorationCatalog: DECORATION_CATALOG,
                balances: {
                    vinTokens,
                    vinyls,
                    vinTokensLabel: formatNumber(vinTokens),
                    vinylsLabel: formatNumber(vinyls),
                },
                premium: {
                    active: Boolean(premium?.active),
                    expiresAt: premiumExpiresAtIso,
                },
                hype: {
                    name: HYPE_MODE_NAME,
                    wifiWarning: HYPE_WIFI_WARNING,
                    unlocked: Boolean(experience?.hype?.unlocked),
                    cost: experience?.hype?.cost ?? HYPE_UNLOCK_COST,
                    defaultCost: HYPE_UNLOCK_COST,
                },
                vinylExchangeRate: VINTOKEN_EXCHANGE_RATE,
                stripe: {
                    enabled: Boolean(Configuration.thirdParty.stripe.secretKey),
                    catalog: stripeCatalog,
                },
                robux: {
                    enabled: Boolean(
                        Configuration.thirdParty.robuxPayments.enabled,
                    ),
                    packs: getRobuxVinTokenPacks(),
                    warningMessage: getRobuxWarningMessage(),
                },
                paymentState,
            },
        },
    };
};

export default load;
