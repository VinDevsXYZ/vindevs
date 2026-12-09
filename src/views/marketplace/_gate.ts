// The Discord marketplace gate, as a view-layer helper.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Four pages wall themselves behind
// `hasDiscordMarketplaceAccess`, and all four do the same three things: record
// a gate impression, answer 401 or 403 depending on whether signing in could
// help, and emit a head-level noindex so a wall is not published as content.
//
// The impression is recorded HERE rather than by the surface, which is the
// whole reason ViewContext carries `growth`: the wall IS the response on these
// pages, so it is a genuine gate impression rather than a public browse, and
// recording it is what keeps the cost of the surviving gates measurable. A
// loader that left the emit to its caller would stop counting the moment the
// second surface forgot.

import {
    hasDiscordMarketplaceAccess,
    marketplaceGateHttpStatus,
    MARKETPLACE_GATE_ROBOTS,
} from "@/services/AuthService/marketplaceAccess";
import { emitGateImpression } from "@/services/FunnelService";
import type { ViewContext, ViewResult } from "../_types";

export type MarketplaceGateOutcome =
    | { ok: true }
    | { ok: false; result: ViewResult<never> };

export const resolveMarketplaceGate = async (
    ctx: ViewContext,
    options: {
        /** The funnel's name for this wall, e.g. "marketplace_create". */
        gate: string;
        /** Fallback path when the request carried none. */
        path: string;
        /** The walled page's title, so the surface renders it in chrome. */
        title: string;
    },
): Promise<MarketplaceGateOutcome> => {
    if (await hasDiscordMarketplaceAccess(ctx.session)) return { ok: true };

    emitGateImpression({
        ...ctx.growth,
        userId: ctx.session?.user?.id ?? null,
        path: ctx.originalUrl || options.path,
        gate: options.gate,
    });

    return {
        ok: false,
        result: {
            kind: "error",
            // 401 when signing in could clear it, 403 when it could not.
            status: marketplaceGateHttpStatus(ctx.session),
            code: "marketplace_gate",
            message:
                "This part of the marketplace is open to members of the VinDevs Discord.",
            shell: {
                title: options.title,
                navActive: "/marketplace",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: { robots: MARKETPLACE_GATE_ROBOTS },
            },
        },
    };
};
