// View model for /staff/events/giveaways/:giveawayId.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The validation issues, the two capability flags and the draw proof are all
// read decisions and all of them gate something the page can offer, so they
// resolve here. `issues` in particular: the approve button is disabled when the
// list is non-empty, and a surface that re-derived the rules could enable a
// button the API would then refuse.

import {
    buildDrawProof,
    CE_ENTRY_REQUIREMENT_LABELS,
    ceCan,
    ceCanReview,
    checkGiveawayRules,
    getGiveaway,
    prizeDefinition,
    type CeEntryRequirement,
    type CePrizeKind,
} from "@/services/CommunityEventsService";
import type { ViewLoader, ViewResult } from "../../../_types";
import { ceShell, resolveCeView, type CeChrome } from "../_ce";

export type GiveawayDetailData = {
    ce: CeChrome;
    notFound: boolean;
    giveaway: Awaited<ReturnType<typeof getGiveaway>> | null;
    definition: ReturnType<typeof prizeDefinition> | null;
    /** Empty means every rule is satisfied and it can be approved. */
    issues: ReturnType<typeof checkGiveawayRules>;
    canReview: boolean;
    canLaunch: boolean;
    proof: Awaited<ReturnType<typeof buildDrawProof>> | null;
    /** The launch form's entry-requirement options, as data. */
    entryRequirements: Array<{ key: CeEntryRequirement; label: string }>;
};

export const load: ViewLoader<GiveawayDetailData> = async (
    ctx,
): Promise<ViewResult<GiveawayDetailData>> => {
    const resolved = await resolveCeView(ctx, {
        activePath: "/staff/events/giveaways",
        crumbs: [
            { label: "Community Events", href: "/staff/events" },
            { label: "Giveaways", href: "/staff/events/giveaways" },
        ],
    });
    if (!resolved.ok) return resolved.result;

    const giveawayId = String(ctx.params.giveawayId ?? "");
    const giveaway = await getGiveaway(giveawayId);
    if (!giveaway) {
        return {
            kind: "view",
            status: 404,
            envelope: {
                shell: ceShell(ctx, resolved.context, "Giveaway not found"),
                data: {
                    ce: {
                        ...resolved.chrome,
                        crumbs: [
                            { label: "Community Events", href: "/staff/events" },
                            {
                                label: "Giveaways",
                                href: "/staff/events/giveaways",
                            },
                            { label: "Not found" },
                        ],
                    },
                    notFound: true,
                    giveaway: null,
                    definition: null,
                    issues: [],
                    canReview: false,
                    canLaunch: false,
                    proof: null,
                    entryRequirements: [],
                },
            },
        };
    }

    const issues = checkGiveawayRules({
        prizeName: giveaway.prizeName,
        prizeKind: giveaway.prizeKind as CePrizeKind,
        prizeValueUsd: giveaway.prizeValueUsd,
        proofUrl: giveaway.proofUrl,
        hasEscrowCode: Boolean(giveaway.escrowCipher),
    });

    return {
        kind: "view",
        envelope: {
            shell: ceShell(ctx, resolved.context, giveaway.prizeName),
            data: {
                ce: resolved.chrome,
                notFound: false,
                giveaway,
                definition: prizeDefinition(giveaway.prizeKind as CePrizeKind),
                issues,
                canReview: ceCanReview(
                    resolved.chrome.access,
                    "launch_giveaway",
                ),
                canLaunch: ceCan(resolved.chrome.access, "launch_giveaway"),
                // Only a drawn giveaway has a proof to verify.
                proof: giveaway.drawnAt
                    ? await buildDrawProof(giveaway.id)
                    : null,
                entryRequirements: (
                    Object.keys(
                        CE_ENTRY_REQUIREMENT_LABELS,
                    ) as CeEntryRequirement[]
                ).map((key) => ({
                    key,
                    label: CE_ENTRY_REQUIREMENT_LABELS[key],
                })),
            },
        },
    };
};

export default load;
