// View model for /redirect — the account-linking redirect hub.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// This route has two jobs and only one of them is a page. With `code` and
// `state` it is the ROBLOX OAUTH RETURN: it verifies the auth session, syncs
// roles and redirects. That stays in Express with the other OAuth handoffs
// (§2) and never reaches this loader. Without them it is a static hub a
// platform can be given as a generic redirect URL, and that is what the view
// model covers.

import { absoluteUrl } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";

export type RedirectHubData = {
    canonicalUrl: string;
};

export const load: ViewLoader<RedirectHubData> = async (
    ctx,
): Promise<ViewResult<RedirectHubData>> => ({
    kind: "view",
    envelope: {
        shell: {
            title: "Redirect Hub",
            description:
                "VinDevs redirect hub for Roblox OAuth and linking flows.",
            navActive: "/",
            seo: {
                url: absoluteUrl(ctx, ctx.path || "/redirect"),
                badge: "Account Linking",
                keywords: [
                    "VinDevs redirect hub",
                    "Roblox OAuth",
                    "account linking",
                    "secure onboarding",
                ],
            },
        },
        data: { canonicalUrl: absoluteUrl(ctx, ctx.path || "/redirect") },
    },
});

export default load;
