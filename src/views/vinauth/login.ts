import { safeVinAuthRedirect } from "@/actions/vinauth/signInWithOrgCredentials";
import type { ViewLoader } from "../_types";
import { vinAuthShell } from "./_shell";

export type VinAuthLoginData = {
    redirect: string;
    error?: string;
    notice?: string;
};

export const load: ViewLoader<VinAuthLoginData> = async (ctx) => ({
    kind: "view",
    cacheControl: "no-store, private",
    envelope: {
        shell: vinAuthShell(ctx, "Organization sign in"),
        data: {
            redirect: safeVinAuthRedirect(ctx.query.redirect),
            error:
                ctx.query.error === "invalid"
                    ? "Incorrect email or password."
                    : ctx.query.error === "locked"
                      ? "Too many attempts. Try again in a few minutes."
                      : undefined,
            notice:
                ctx.query.notice === "reset"
                    ? "Password updated. Please sign in with your new password."
                    : undefined,
        },
    },
});
