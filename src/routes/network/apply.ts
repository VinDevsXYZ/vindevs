// /network/apply, the application to join the VinDevs network.
//
// Static segment, so the lazy file router registers it ahead of the dynamic
// /network/:slug sibling (compareRoutePriority sorts by static segment count
// first). Adding another DYNAMIC file under /network would shadow both.
//
// The form is server-rendered and works with JavaScript switched off: it POSTs
// to itself, redisplays with field-level errors, and keeps every answer. The
// only thing network.js adds is checking the Discord invite before you submit
// instead of after.
//
// Three things are required of every applicant, and they are columns on the
// model rather than free-text answers because the reviewer reads them first:
//   1. a working Discord server invitation
//   2. a rules section, how the community is moderated, and a link to its rules
//   3. explicit, versioned acceptance of the VinDevs network rules

import type { Request, Response } from "express";

import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    buildSessionUser,
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import {
    APPLICATION_KIND_LABELS,
    LIMITS,
    NETWORK_COMMITMENTS,
    NETWORK_RULES,
    NETWORK_RULES_VERSION,
    PARTNER_STANDARDS,
    questionsForKind,
} from "@/services/GuildNetworkService";
import { buildActionContext, respondToPage } from "@/actions/_express";
import {
    readNetworkApplicationForm,
    submitNetworkApplication,
} from "@/actions/network/submitNetworkApplication";
import { buildViewContext } from "@/views/_context";
import { load, NETWORK_APPLY_META as SEO } from "@/views/network/apply";
import { buildAbsoluteUrl, escapeHtml, renderButton, renderPage } from "@/utils/render";

import {
    banner,
    escapeAttr,
    loginHref,
    networkScript,
    networkStylesheet,
    section,
} from "./_shell";

type FormState = {
    kind: "GUILD" | "PARTNER";
    communityName: string;
    inviteUrl: string;
    rulesUrl: string;
    rulesSummary: string;
    acceptedRules: boolean;
    responses: Record<string, string>;
};

const emptyState = (kind: "GUILD" | "PARTNER"): FormState => ({
    kind,
    communityName: "",
    inviteUrl: "",
    rulesUrl: "",
    rulesSummary: "",
    acceptedRules: false,
    responses: {},
});

const field = (input: {
    name: string;
    label: string;
    help?: string;
    value: string;
    error?: string;
    required: boolean;
    maxLength: number;
    long?: boolean;
    type?: "text" | "url";
    placeholder?: string;
}) => {
    const id = `f-${input.name.replace(/[^a-zA-Z0-9]/g, "-")}`;
    const describedBy = [
        input.help ? `${id}-help` : "",
        input.error ? `${id}-error` : "",
    ]
        .filter(Boolean)
        .join(" ");

    const shared = `
        id="${escapeAttr(id)}"
        name="${escapeAttr(input.name)}"
        maxlength="${input.maxLength}"
        ${input.required ? "required" : ""}
        ${describedBy ? `aria-describedby="${escapeAttr(describedBy)}"` : ""}
        ${input.error ? 'aria-invalid="true"' : ""}
        ${input.placeholder ? `placeholder="${escapeAttr(input.placeholder)}"` : ""}
    `;

    const control = input.long
        ? `<textarea ${shared} rows="5">${escapeHtml(input.value)}</textarea>`
        : `<input ${shared} type="${input.type ?? "text"}" value="${escapeAttr(input.value)}" />`;

    return `
        <div class="vn-field${input.error ? " vn-field--invalid" : ""}">
            <label class="vn-field__label" for="${escapeAttr(id)}">
                ${escapeHtml(input.label)}${
                    input.required
                        ? '<span class="vn-field__required" aria-hidden="true">*</span>'
                        : ""
                }
            </label>
            ${
                input.help
                    ? `<p class="vn-field__help" id="${escapeAttr(id)}-help">${escapeHtml(input.help)}</p>`
                    : ""
            }
            ${control}
            ${
                input.error
                    ? `<p class="vn-field__error" id="${escapeAttr(id)}-error">${escapeHtml(input.error)}</p>`
                    : ""
            }
        </div>
    `;
};

const renderRules = () => `
    <ol class="vn-rules">
        ${NETWORK_RULES.map(
            (rule) => `
            <li class="vn-rule">
                <span class="vn-rule__index" aria-hidden="true"></span>
                <div>
                    <h3 class="vn-rule__title">${escapeHtml(rule.title)}</h3>
                    <p class="vn-rule__detail">${escapeHtml(rule.detail)}</p>
                </div>
            </li>
        `,
        ).join("")}
    </ol>
`;

const renderForm = (input: {
    state: FormState;
    errors: Record<string, string>;
    csrf: string;
    generalError?: string;
}) => {
    const { state, errors } = input;
    const questions = questionsForKind(state.kind);

    return `
        <form class="vn-form" method="post" action="/network/apply" novalidate data-network-apply>
            <input type="hidden" name="_csrf" value="${escapeAttr(input.csrf)}" />

            ${
                input.generalError
                    ? banner({
                          tone: "error",
                          title: "This application was not submitted",
                          body: input.generalError,
                      })
                    : ""
            }

            <fieldset class="vn-fieldset">
                <legend class="vn-fieldset__legend">What you are applying for</legend>
                <p class="vn-fieldset__note">
                    Guild membership is free and is the way in. Partner qualification is
                    reviewed against a higher bar and, if you pass it, you are then invited
                    to subscribe, you are never charged to be assessed.
                </p>

                <div class="vn-field">
                    <label class="vn-field__label" for="f-kind">Application type</label>
                    <select id="f-kind" name="kind">
                        <option value="GUILD"${state.kind === "GUILD" ? " selected" : ""}>
                            ${escapeHtml(APPLICATION_KIND_LABELS.GUILD)}, free
                        </option>
                        <option value="PARTNER"${state.kind === "PARTNER" ? " selected" : ""}>
                            ${escapeHtml(APPLICATION_KIND_LABELS.PARTNER)}, reviewed, then paid
                        </option>
                    </select>
                    <p class="vn-field__help">
                        Applying as a Partner asks two extra questions. If the review finds you
                        are not there yet, you are offered Guild membership instead rather than
                        being turned away.
                    </p>
                </div>

                ${field({
                    name: "communityName",
                    label: "Community name",
                    value: state.communityName,
                    error: errors.communityName,
                    required: true,
                    maxLength: LIMITS.communityName,
                })}
            </fieldset>

            <fieldset class="vn-fieldset">
                <legend class="vn-fieldset__legend">Discord server invitation</legend>
                <p class="vn-fieldset__note">
                    Required. It is how we confirm the community exists, how a reviewer looks
                    at it, and what the directory links to. Use an invite that does not expire
                    and has no use limit, a dead link is the most common reason an application
                    stalls.
                </p>

                ${field({
                    name: "inviteUrl",
                    label: "Invite link",
                    help: "A discord.gg link, or the invite code on its own.",
                    placeholder: "https://discord.gg/…",
                    value: state.inviteUrl,
                    error: errors.inviteUrl,
                    required: true,
                    maxLength: LIMITS.inviteUrl,
                    type: "text",
                })}

                <div class="vn-invite-status" data-invite-status hidden>
                    <span data-invite-message></span>
                    <ul class="vn-invite-status__facts" data-invite-facts></ul>
                </div>

                <p class="vn-field__help">
                    There is no minimum member count. A hundred active developers is worth more
                    to this network than five thousand idle members.
                </p>
            </fieldset>

            <fieldset class="vn-fieldset">
                <legend class="vn-fieldset__legend">Rules and moderation</legend>
                <p class="vn-fieldset__note">
                    The network requires that your community <em>has</em> rules and enforces
                    them. It does not dictate what they say, your internal rules stay yours.
                </p>

                ${field({
                    name: "rulesUrl",
                    label: "Link to your published rules",
                    help: "A Discord channel link, a website page, or anything a person can open. Optional only if your rules are not published anywhere yet.",
                    placeholder: "https://…",
                    value: state.rulesUrl,
                    error: errors.rulesUrl,
                    required: false,
                    maxLength: LIMITS.rulesUrl,
                    type: "text",
                })}

                ${field({
                    name: "rulesSummary",
                    label: "How is the community moderated?",
                    help: "Who moderates, how reports reach them, and what gets someone removed.",
                    value: state.rulesSummary,
                    error: errors.rulesSummary,
                    required: true,
                    maxLength: LIMITS.rulesSummary,
                    long: true,
                })}
            </fieldset>

            <fieldset class="vn-fieldset">
                <legend class="vn-fieldset__legend">About the community</legend>
                ${questions
                    .map((question) =>
                        field({
                            name: `responses.${question.key}`,
                            label: question.label,
                            help: question.help,
                            value: state.responses[question.key] ?? "",
                            error: errors[`responses.${question.key}`],
                            required: question.required,
                            maxLength: question.maxLength,
                            long: question.long,
                        }),
                    )
                    .join("")}
            </fieldset>

            <fieldset class="vn-fieldset">
                <legend class="vn-fieldset__legend">The network rules</legend>
                <p class="vn-fieldset__note">
                    These are the conditions of association, how a participating community
                    behaves toward the network and its members. Version ${escapeHtml(
                        NETWORK_RULES_VERSION,
                    )}.
                </p>

                ${renderRules()}

                <label class="vn-check">
                    <input
                        type="checkbox"
                        name="acceptedRules"
                        value="1"
                        ${state.acceptedRules ? "checked" : ""}
                        ${errors.acceptedRules ? 'aria-invalid="true"' : ""}
                    />
                    <span class="vn-check__text">
                        <strong>I have read the network rules and accept them on behalf of this community.</strong>
                        I can commit the community to them, and I understand that a change to these
                        rules will be brought back to me rather than assumed.
                    </span>
                </label>
                ${
                    errors.acceptedRules
                        ? `<p class="vn-field__error">${escapeHtml(errors.acceptedRules)}</p>`
                        : ""
                }
            </fieldset>

            <div class="vn-form__actions">
                ${renderButton({ label: "Submit application", type: "submit" })}
                <p class="vn-form__note">
                    A person reads every application and replies in writing, whether or not it
                    is accepted.
                </p>
            </div>
        </form>
    `;
};

const renderPageBody = (input: {
    state: FormState;
    errors: Record<string, string>;
    csrf: string;
    generalError?: string;
}) => `
    ${networkStylesheet}
    <div class="vn-page">
        <header class="vn-hero">
            <div>
                <p class="vn-eyebrow">Guild &amp; Partner Network</p>
                <h1 class="vn-hero__title">Apply to join the network</h1>
                <p class="vn-hero__body">
                    Tell us what your community is, show us the server, and describe how it is
                    moderated. Applications are read by a VinDevs superuser, not by a
                    department, and not by other communities.
                </p>
                <ul class="vn-hero__facts">
                    <li>Guild membership is free.</li>
                    <li>Payment only after a Partner application passes review.</li>
                    <li>Your community stays independent.</li>
                </ul>
            </div>
            <aside class="vn-shape">
                <h2 class="vn-shape__title">What Partner review looks at</h2>
                <ul class="vn-tier__list">
                    ${PARTNER_STANDARDS.map(
                        (standard) =>
                            `<li><strong>${escapeHtml(standard.title)}.</strong> ${escapeHtml(
                                standard.detail,
                            )}</li>`,
                    ).join("")}
                </ul>
                <p class="vn-shape__note">
                    Guild membership is assessed against legitimacy and safety only.
                </p>
            </aside>
        </header>

        ${section({
            title: "Your application",
            lede: "Everything here is kept if the form comes back with a correction.",
            body: renderForm(input),
        })}

        ${section({
            title: "What VinDevs commits to",
            lede: "A rules section that only binds one side is a terms-of-service page, not a network agreement.",
            body: `
                <div class="vn-grid vn-grid--wide">
                    ${NETWORK_COMMITMENTS.map(
                        (entry) => `
                        <article class="vn-card">
                            <h3 class="vn-card__title">${escapeHtml(entry.title)}</h3>
                            <p class="vn-card__detail">${escapeHtml(entry.detail)}</p>
                        </article>
                    `,
                    ).join("")}
                </div>
            `,
        })}
    </div>
    ${networkScript}
`;

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data: { kind, csrfToken, hasOpenApplication } } = result.envelope;
    const openNotice = hasOpenApplication
        ? banner({
            tone: "warning",
            title: "You already have an application waiting for a decision",
            body: "You can track it, or withdraw it if you want to start again.",
        })
        : "";
    const body = renderPageBody({ state: emptyState(kind), errors: {}, csrf: csrfToken ?? "" });
    return res.send(renderPage({
        ...shell,
        body: openNotice
            ? body.replace('<div class="vn-page">', `<div class="vn-page">${openNotice}`)
            : body,
        csrfToken,
    }));
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    const sessionUser = buildSessionUser(session);
    const showStaffNav = Boolean(session?.staffGuilds?.length);

    // Auth at the write, not before it. An anonymous visitor could read the
    // whole form; submitting binds a community to the network rules, so it
    // needs a real account.
    if (!session) {
        return res.redirect(loginHref(req, "/network/apply"));
    }

    // Validation and submission live in
    // src/actions/network/submitNetworkApplication.ts; /api/network/apply
    // calls the same action.
    const result = await submitNetworkApplication(
        buildActionContext(req, session),
    );
    if (respondToPage(result, req, res)) return;
    if (result.ok || result.kind !== "rerender") return;

    const state = readNetworkApplicationForm(req.body ?? {});
    const errors = result.fields ?? {};
    return res.status(result.status).send(
        renderPage({
            title: SEO.title,
            description: SEO.description,
            body: renderPageBody({
                state,
                errors,
                csrf: createCsrfToken(session.id),
                // A validator that named the bad answers has already said what
                // is wrong; the banner is for the refusals that name none.
                generalError: Object.keys(errors).length
                    ? undefined
                    : result.message,
            }),
            navActive: "/network",
            sessionUser,
            showStaffNav,
            csrfToken: createCsrfToken(session.id),
            seo: {
                url: buildAbsoluteUrl("/network/apply"),
                robots: "noindex, follow",
            },
        }),
    );
}
