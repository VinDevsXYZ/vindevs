import {
    CE_ENTRY_REQUIREMENT_LABELS,
    CE_GIVEAWAY_RULES,
    listGiveaways,
    prizeDefinition,
    type CeEntryRequirement,
    type CePrizeKind,
} from "@/services/CommunityEventsService";
import type { ViewLoader } from "../_types";

type Giveaway = Awaited<ReturnType<typeof listGiveaways>>[number];

const publicCard = (giveaway: Giveaway) => ({
    slug: giveaway.slug,
    prizeName: giveaway.prizeName,
    prizeDetail: giveaway.prizeDetail,
    prizeLabel: prizeDefinition(giveaway.prizeKind as CePrizeKind).label,
    prizeValueUsd: giveaway.prizeValueUsd,
    entryRequirementLabel:
        CE_ENTRY_REQUIREMENT_LABELS[
            giveaway.entryRequirement as CeEntryRequirement
        ],
    status: giveaway.status,
    endAt: giveaway.endAt,
    entryCount: giveaway.entryCount,
});

export type GiveawayCard = ReturnType<typeof publicCard>;

export const load: ViewLoader<{
    live: GiveawayCard[];
    settled: GiveawayCard[];
    claimHours: number;
}> = async (ctx) => {
    const [live, settled] = await Promise.all([
        listGiveaways({
            status: ["LIVE", "AWAITING_ACKNOWLEDGEMENT"],
            limit: 24,
        }),
        listGiveaways({ status: ["ENDED"], limit: 24 }),
    ]);
    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Giveaways",
                description:
                    "VinDevs community giveaways. Sponsored prizes, free entry, and a winner drawn by the site from a published seed.",
                navActive: "/giveaways",
                sessionUser: ctx.sessionUser,
                seo: { url: "https://vindevs.xyz/giveaways" },
            },
            data: {
                live: live.map(publicCard),
                settled: settled.map(publicCard),
                claimHours: CE_GIVEAWAY_RULES.winnerAcknowledgementHours,
            },
        },
    };
};
