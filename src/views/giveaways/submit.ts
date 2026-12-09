import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    CE_ENTRY_REQUIREMENT_LABELS,
    CE_GIVEAWAY_RULE_TEXT,
    CE_COLLECTION_NOTICES,
    CE_PRIZE_DEFINITIONS,
} from "@/services/CommunityEventsService";
import type { ViewLoader } from "../_types";

type SponsorGiveawayData = {
    canSubmit: boolean;
    csrfToken?: string;
    prizeKinds: Array<{ kind: string; label: string }>;
    requirements: typeof CE_ENTRY_REQUIREMENT_LABELS;
    ruleText: typeof CE_GIVEAWAY_RULE_TEXT;
    escrowNotice: string;
};

export const load: ViewLoader<SponsorGiveawayData> = async (ctx) => ({
    kind: "view",
    envelope: {
        shell: {
            title: "Sponsor a giveaway",
            description:
                "Put up a prize for the VinDevs community. The site escrows it, validates it, and draws the winner.",
            navActive: "/giveaways",
            sessionUser: ctx.sessionUser,
            seo: { url: "https://vindevs.xyz/giveaways/submit" },
        },
        data: {
            canSubmit: Boolean(ctx.session),
            csrfToken: ctx.session
                ? createCsrfToken(ctx.session.id)
                : undefined,
            prizeKinds: CE_PRIZE_DEFINITIONS.map(({ kind, label }) => ({
                kind,
                label,
            })),
            requirements: CE_ENTRY_REQUIREMENT_LABELS,
            ruleText: CE_GIVEAWAY_RULE_TEXT,
            escrowNotice: CE_COLLECTION_NOTICES.escrow,
        },
    },
});
