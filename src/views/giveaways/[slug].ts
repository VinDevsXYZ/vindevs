import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    CE_COLLECTION_NOTICES,
    CE_ENTRY_REQUIREMENT_LABELS,
    CE_GIVEAWAY_RULES,
    buildDrawProof,
    getGiveawayBySlug,
    hasEntered,
    prizeDefinition,
    resolveEntryEligibility,
    type CeEntryRequirement,
    type CePrizeKind,
} from "@/services/CommunityEventsService";
import type { ViewContext, ViewResult } from "../_types";

const readPublicDraw = async (
    giveaway: NonNullable<Awaited<ReturnType<typeof getGiveawayBySlug>>>,
    userId: string | null,
) => {
    const [eligibility, entered, proof] = await Promise.all([
        resolveEntryEligibility(userId, giveaway),
        userId ? hasEntered(userId, giveaway.id) : Promise.resolve(false),
        giveaway.drawnAt ? buildDrawProof(giveaway.id) : Promise.resolve(null),
    ]);
    const isWinner = Boolean(userId && giveaway.winnerId === userId);
    const definition = prizeDefinition(giveaway.prizeKind as CePrizeKind);
    const entryState =
        isWinner && giveaway.status === "AWAITING_ACKNOWLEDGEMENT"
            ? "claim"
            : giveaway.status !== "LIVE"
              ? "closed"
              : !userId
                ? "sign_in"
                : entered
                  ? "entered"
                  : !eligibility.canEnter
                    ? "blocked"
                    : "open";

    return {
        giveaway: {
            id: giveaway.id,
            slug: giveaway.slug,
            prizeName: giveaway.prizeName,
            prizeDetail: giveaway.prizeDetail,
            prizeValueUsd: giveaway.prizeValueUsd,
            entryRequirementLabel:
                CE_ENTRY_REQUIREMENT_LABELS[
                    giveaway.entryRequirement as CeEntryRequirement
                ],
            status: giveaway.status,
            endAt: giveaway.endAt,
            drawnAt: giveaway.drawnAt,
            winnerHasClaimed: Boolean(giveaway.winnerAckAt),
            hasWinner: Boolean(giveaway.winnerId),
            entryCount: giveaway.entryCount,
            redrawCount: giveaway.redrawCount,
        },
        definition: { label: definition.label, note: definition.note },
        eligibility: {
            reason: eligibility.reason,
            viaFreeEntry: eligibility.viaFreeEntry,
        },
        entryState,
        entered,
        proof: proof?.drawn ? proof : null,
        claimHours: CE_GIVEAWAY_RULES.winnerAcknowledgementHours,
        entryNotice: CE_COLLECTION_NOTICES.enter,
    };
};

type GiveawayDetailData =
    | { state: "not_found" }
    | ({ state: "ready"; csrfToken?: string } & Awaited<
          ReturnType<typeof readPublicDraw>
      >);

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<GiveawayDetailData>> => {
    const giveaway = await getGiveawayBySlug(ctx.params.slug ?? "");
    const shell = { navActive: "/giveaways", sessionUser: ctx.sessionUser };
    if (
        !giveaway ||
        !["LIVE", "DRAWING", "AWAITING_ACKNOWLEDGEMENT", "ENDED"].includes(
            giveaway.status,
        )
    ) {
        return {
            kind: "view",
            status: 404,
            envelope: {
                shell: {
                    ...shell,
                    title: "Giveaway not found",
                    description:
                        "That giveaway does not exist or has not launched.",
                },
                data: { state: "not_found" },
            },
        };
    }
    const draw = await readPublicDraw(giveaway, ctx.session?.user.id ?? null);
    return {
        kind: "view",
        envelope: {
            shell: {
                ...shell,
                title: giveaway.prizeName,
                description: `${giveaway.prizeName} is a VinDevs community giveaway. Entry is free and the winner is drawn by the site from a published seed.`,
                seo: { url: `https://vindevs.xyz/giveaways/${giveaway.slug}` },
            },
            data: {
                state: "ready",
                csrfToken: ctx.session
                    ? createCsrfToken(ctx.session.id)
                    : undefined,
                ...draw,
            },
        },
    };
};
