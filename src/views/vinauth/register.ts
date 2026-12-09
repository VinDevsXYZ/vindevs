import type { ViewLoader } from "../_types";
import { vinAuthShell } from "./_shell";

export const ORGANIZATION_KINDS = [
    { value: "business", label: "Business" },
    { value: "agency", label: "Agency" },
    { value: "studio", label: "Studio" },
] as const;

export const load: ViewLoader<{ kinds: typeof ORGANIZATION_KINDS }> = async (
    ctx,
) => ({
    kind: "view",
    cacheControl: "no-store, private",
    envelope: {
        shell: vinAuthShell(ctx, "Create an organization"),
        data: { kinds: ORGANIZATION_KINDS },
    },
});
