// Submit a Guild/Partner network application.
//
// Ported from the POST half of src/routes/network/apply.ts in Phase 2 of
// docs/frontend-rebuild-plan.md.
//
// Auth is checked at the write, not before it: an anonymous visitor may read
// the whole form, because submitting is what binds a community to the network
// rules. The surface therefore handles the anonymous case (it redirects to
// login with a return path) and this action is only reached with a session.

import {
    NetworkApplicationError,
    questionsForKind,
    submitApplication,
    validateApplication,
} from "@/services/GuildNetworkService";
import { notifyNetworkApplicationSubmitted } from "@/services/GuildNetworkService/notifications";
import { logError } from "@/utils/logger";
import { done, rerender, type Action } from "../_types";

export type NetworkApplicationFormState = {
    kind: "GUILD" | "PARTNER";
    communityName: string;
    inviteUrl: string;
    rulesUrl: string;
    rulesSummary: string;
    acceptedRules: boolean;
    responses: Record<string, string>;
};

/** Reads the posted form. PARTNER's question set is a superset of GUILD's. */
export const readNetworkApplicationForm = (
    body: Record<string, unknown>,
): NetworkApplicationFormState => {
    const responses: Record<string, string> = {};
    for (const question of questionsForKind("PARTNER")) {
        const value = body[`responses.${question.key}`];
        if (typeof value === "string") responses[question.key] = value;
    }
    return {
        kind: body.kind === "PARTNER" ? "PARTNER" : "GUILD",
        communityName: String(body.communityName ?? ""),
        inviteUrl: String(body.inviteUrl ?? ""),
        rulesUrl: String(body.rulesUrl ?? ""),
        rulesSummary: String(body.rulesSummary ?? ""),
        acceptedRules: Boolean(body.acceptedRules),
        responses,
    };
};

export const submitNetworkApplication: Action = async (ctx) => {
    const state = readNetworkApplicationForm(ctx.body);

    try {
        const validated = await validateApplication({
            kind: state.kind,
            communityName: state.communityName,
            inviteUrl: state.inviteUrl,
            rulesUrl: state.rulesUrl,
            rulesSummary: state.rulesSummary,
            acceptedRules: state.acceptedRules,
            responses: state.responses,
        });

        const application = await submitApplication({
            applicantId: ctx.session.user.id,
            validated,
        });

        // DM + staff card are detached: a Discord outage must not fail a
        // submission the applicant just spent twenty minutes on.
        notifyNetworkApplicationSubmitted(application);

        return done(
            `/network/applications/${encodeURIComponent(
                application.id,
            )}?submitted=1`,
            { applicationId: application.id },
        );
    } catch (error) {
        if (error instanceof NetworkApplicationError) {
            return rerender(
                error.reason === "already-open" || error.reason === "conflict"
                    ? 409
                    : 400,
                error.message,
                {
                    fields: error.fields,
                    values: { ...state },
                },
            );
        }
        logError("Network application submit failed", error);
        return rerender(
            500,
            "Something went wrong on our side. Your answers are still here, try submitting again.",
            { values: { ...state } },
        );
    }
};
