import { createRouteRateLimiter } from "@/middleware/security";
import { MARKETPLACE_GATE_ROBOTS } from "@/services/AuthService/marketplaceAccess";
import type { ViewContext, ViewResult } from "../_types";

export const limitPublicMarketplaceReads = (max: number) => {
    const limiter = createRouteRateLimiter({ windowMs: 5 * 60 * 1000, max });
    return (
        ctx: ViewContext,
    ): Extract<ViewResult<never>, { kind: "error" }> | null => {
        const verdict = limiter.checkKey(ctx.client.ip);
        if (verdict.allowed) return null;
        return {
            kind: "error",
            status: 429,
            code: "marketplace_rate_limited",
            message: "Give it a moment and reload this page.",
            retryAfterSeconds: verdict.retryAfterSeconds,
            shell: {
                title: "Too many requests",
                navActive: "/marketplace",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: { robots: MARKETPLACE_GATE_ROBOTS },
            },
        };
    };
};
