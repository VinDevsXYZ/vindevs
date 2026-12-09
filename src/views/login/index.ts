// View model for /login.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// `marketplaceReady` is the same predicate the marketplace gates use, read
// here so the page can tell a signed-in visitor whether the marketplace is
// already open to them rather than promising it. The provider-recovery notice
// distinguishes two different failures that arrive the same way: a Google or
// GitHub return that asked for Discord first, and one that simply could not be
// completed.

import { hasDiscordMarketplaceAccess } from "@/services/AuthService/marketplaceAccess";
import { queryString } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";

export type LoginProviderNotice = "link-discord-first" | "provider-failed";

export type LoginViewData = {
    isAuthenticated: boolean;
    /** Whether the marketplace is already open to this visitor. */
    marketplaceReady: boolean;
    providerNotice: LoginProviderNotice | null;
};

export const load: ViewLoader<LoginViewData> = async (
    ctx,
): Promise<ViewResult<LoginViewData>> => {
    const google = queryString(ctx, "google");
    const github = queryString(ctx, "github");

    return {
        kind: "view",
        cacheControl: "no-store, private",
        envelope: {
            shell: {
                title: "Login",
                navActive: "/login",
                bodyClassName: "login-dialog-page",
                sessionUser: ctx.sessionUser,
                // Deliberately off: this page is the way IN, and a staff nav
                // on it would be chrome for an account that is not signed in
                // yet.
                showStaffNav: false,
            },
            data: {
                isAuthenticated: Boolean(ctx.session),
                marketplaceReady: await hasDiscordMarketplaceAccess(
                    ctx.session,
                ),
                providerNotice:
                    google === "link_discord" || github === "link_discord"
                        ? "link-discord-first"
                        : google || github
                          ? "provider-failed"
                          : null,
            },
        },
    };
};

export default load;
