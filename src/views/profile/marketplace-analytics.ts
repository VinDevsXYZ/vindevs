import { getMarketplaceAnalytics } from "@/services/MarketplaceAnalyticsService";
import type { ViewLoader } from "../_types";

type Analytics = Awaited<ReturnType<typeof getMarketplaceAnalytics>>;
type AnalyticsData =
    | { state: "premium_required" }
    | {
          state: "ready";
          analytics: Pick<
              Analytics,
              | "daily"
              | "summary"
              | "changes"
              | "topListings"
              | "clickActions"
              | "recentActivity"
          >;
      };

export const load: ViewLoader<AnalyticsData> = async (ctx) => {
    if (!ctx.session)
        return {
            kind: "redirect",
            location: "/login/start?next=/profile/marketplace-analytics",
        };
    const analytics = await getMarketplaceAnalytics(ctx.session.user.id);
    const shell = {
        title: "Marketplace analytics",
        description: "Premium marketplace performance analytics.",
        navActive: "/profile",
        sessionUser: ctx.sessionUser,
        showStaffNav: ctx.showStaffNav,
    };
    if (!analytics.premium?.active) {
        return {
            kind: "view",
            status: 402,
            envelope: { shell, data: { state: "premium_required" } },
        };
    }
    const {
        daily,
        summary,
        changes,
        topListings,
        clickActions,
        recentActivity,
    } = analytics;
    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                state: "ready",
                analytics: {
                    daily,
                    summary,
                    changes,
                    topListings,
                    clickActions,
                    recentActivity,
                },
            },
        },
    };
};
