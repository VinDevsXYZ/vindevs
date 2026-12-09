import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    APPLICATION_KIND_LABELS,
    LIMITS,
    NETWORK_COMMITMENTS,
    NETWORK_RULES,
    NETWORK_RULES_VERSION,
    PARTNER_STANDARDS,
    findOpenApplicationFor,
    questionsForKind,
} from "@/services/GuildNetworkService";
import type { NetworkApplyData } from "@contracts/network";
import { absoluteUrl } from "../_context";
import type { ViewLoader } from "../_types";

export const NETWORK_APPLY_META = {
    title: "Apply to the VinDevs Guild & Partner Network",
    description:
        "Apply to join the VinDevs network as a Guild, or to qualify as a Partner. Requires a Discord server invitation and a description of how your community is moderated.",
};

export const load: ViewLoader<NetworkApplyData> = async (ctx) => {
    const kind = ctx.query.kind === "partner" ? "PARTNER" : "GUILD";
    const open = ctx.session
        ? await findOpenApplicationFor({
              applicantId: ctx.session.user.id,
          }).catch(() => null)
        : null;
    return {
        kind: "view",
        envelope: {
            shell: {
                ...NETWORK_APPLY_META,
                navActive: "/network",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                seo: {
                    url: absoluteUrl(ctx, "/network/apply"),
                    description: NETWORK_APPLY_META.description,
                },
            },
            data: {
                kind,
                csrfToken: ctx.session
                    ? createCsrfToken(ctx.session.id)
                    : undefined,
                hasOpenApplication: Boolean(open),
                kinds: APPLICATION_KIND_LABELS,
                limits: LIMITS,
                questions: questionsForKind(kind),
                partnerQuestions:
                    ctx.surface === "api" && kind === "GUILD"
                        ? questionsForKind("PARTNER").filter(
                              ({ partnerOnly }) => partnerOnly,
                          )
                        : undefined,
                rules: NETWORK_RULES,
                rulesVersion: NETWORK_RULES_VERSION,
                commitments: NETWORK_COMMITMENTS,
                partnerStandards: PARTNER_STANDARDS,
            },
        },
    };
};
