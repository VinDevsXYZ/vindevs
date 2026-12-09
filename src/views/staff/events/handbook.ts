// View model for /staff/events/handbook.
//
// Phase 2 of docs/frontend-rebuild-plan.md. The handbook's content is static
// prose in the page; the only read is the CE access check and the rail counts,
// which is why this loader is three lines of substance. It still exists so
// /api/view/staff/events/handbook answers like every other CE page — a surface
// with holes in it is worse than one with a few thin loaders.

import type { ViewLoader, ViewResult } from "../../_types";
import { ceShell, resolveCeView, type CeChrome } from "./_ce";

export type EventHandbookData = { ce: CeChrome };

export const load: ViewLoader<EventHandbookData> = async (
    ctx,
): Promise<ViewResult<EventHandbookData>> => {
    const resolved = await resolveCeView(ctx, {
        activePath: "/staff/events/handbook",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Handbook" },
        ],
    });
    if (!resolved.ok) return resolved.result;
    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, "CE handbook"),
            data: { ce: resolved.chrome },
        },
    };
};

export default load;
