import type { ViewLoader } from "../../_types";
import { vinAuthShell } from "../_shell";

export const load: ViewLoader<null> = async (ctx) => ({
    kind: "view",
    cacheControl: "no-store, private",
    envelope: { shell: vinAuthShell(ctx, "Reset password"), data: null },
});
