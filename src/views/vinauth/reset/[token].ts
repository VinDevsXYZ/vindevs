import type { ViewLoader } from "../../_types";
import { vinAuthShell } from "../_shell";

export const load: ViewLoader<{ formAction: string }> = async (ctx) => ({
    kind: "view",
    cacheControl: "no-store, private",
    envelope: {
        shell: vinAuthShell(ctx, "Reset password"),
        data: {
            formAction: `/vinauth/reset/${encodeURIComponent(ctx.params.token ?? "")}`,
        },
    },
});
