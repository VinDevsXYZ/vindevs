import type { PrivacyViewData } from "@contracts/legal";
// View model for /legal/privacy.
//
// Phase 2 of docs/frontend-rebuild-plan.md. This page has no reads at all: the
// policy is prose, and the controller name and contact address are constants in
// the page. The loader exists anyway so /api/view/legal/privacy answers like
// every other page — a surface with holes in it is harder to rebuild against
// than one with a few thin loaders — and so the two addresses have one home
// when the rebuilt page needs them.

import type { ViewLoader, ViewResult } from "../_types";

export const PRIVACY_DESCRIPTION =
    "What VinDevs collects and why: Discord and Roblox account data, marketplace and dispute records, payment metadata, and what organizations store about their members and invitations, plus how long each is kept and your rights over it.";

export type { PrivacyViewData } from "@contracts/legal";

export const load: ViewLoader<PrivacyViewData> = async (
    ctx,
): Promise<ViewResult<PrivacyViewData>> => ({
    kind: "view",
    envelope: {
        shell: {
            title: "Privacy Policy",
            description: PRIVACY_DESCRIPTION,
            navActive: "/legal/privacy",
            sessionUser: ctx.surface === "api" ? ctx.sessionUser : undefined,
        },
        data: {
            siteUrl: ctx.origin,
            controllerName: "VinDevs",
            contactEmail: "support@vindevs.xyz",
        },
    },
});

export default load;
