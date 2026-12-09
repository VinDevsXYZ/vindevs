// View model for /staff/events/new — create an event draft.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Senior and above.
//
// The prize definitions travel in the model because the form's prize-kind
// select is built from them, and the Next.js app may not import the CE service
// (apps/web/AGENTS.md). A form whose options were hardcoded would drift from
// the kinds the API actually accepts.

import {
    CE_PRIZE_DEFINITIONS,
    type CePrizeDefinition,
} from "@/services/CommunityEventsService";
import type { ViewLoader, ViewResult } from "../../_types";
import { ceShell, resolveCeView, type CeChrome } from "./_ce";

export type NewEventDraftData = {
    ce: CeChrome;
    prizeDefinitions: CePrizeDefinition[];
};

export const load: ViewLoader<NewEventDraftData> = async (
    ctx,
): Promise<ViewResult<NewEventDraftData>> => {
    const resolved = await resolveCeView(ctx, {
        minimumTier: "senior",
        activePath: "/staff/events",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "New draft" },
        ],
    });
    if (!resolved.ok) return resolved.result;
    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, "New event draft"),
            data: {
                ce: resolved.chrome,
                prizeDefinitions: [...CE_PRIZE_DEFINITIONS],
            },
        },
    };
};

export default load;
