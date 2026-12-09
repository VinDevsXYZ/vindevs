// /network/applications/:applicationId, the applicant's own view of one
// network application.
//
// /network/apply redirects here with ?submitted=1 the moment an application is
// created, so this is the first page an applicant sees after spending twenty
// minutes on the form. It is also the page a rejected or changes-requested
// applicant comes back to, which is why the reviewer's message is rendered
// above everything except the status itself.
//
// AUTHORIZATION. The viewer must BE the applicant. Anyone else, including a
// superuser, gets a 404 rather than a 403, because a 403 confirms that an
// application exists for that id and lets someone enumerate other communities'
// submissions. Superusers review at /staff/network, which carries its own
// gate; there is deliberately no staff branch here.
//
// WHAT THE APPLICANT MAY SEE. The internal note thread, the claim state and
// the reviewer's identity are not on this page at any status. The timeline is
// filtered through APPLICANT_VISIBLE_EVENTS rather than by an inline list, so
// a new internal event type is invisible here by default instead of leaking
// until somebody remembers to exclude it.

import type { Request, Response } from "express";
import type { NetworkApplicationStatus } from "@/../generated/prisma";

import { APPLICATION_KIND_LABELS } from "@/services/GuildNetworkService";
import { buildViewContext } from "@/views/_context";
import type { ViewShell } from "@/views/_types";
import { load as loadApplicationView } from "@/views/network/applications/[applicationId]";
import { escapeHtml, renderButton, renderPage } from "@/utils/render";

import {
    applicationChip,
    banner,
    empty,
    escapeAttr,
    formatDate,
    formatDateTime,
    formatMembers,
    memberHref,
    networkScript,
    page,
    section,
} from "../_shell";

/**
 * What each status means, in the applicant's language rather than the
 * pipeline's. Every NetworkApplicationStatus is covered: the map is typed as a
 * total Record so adding a status to the enum fails the build here instead of
 * rendering a chip with no explanation under it.
 */
const STATUS_EXPLANATION: Record<NetworkApplicationStatus, string> = {
    DRAFT: "This has not been submitted, so no reviewer has seen it yet.",
    SUBMITTED:
        "Submitted and waiting. A VinDevs superuser reads applications in the order they arrive and answers in writing.",
    UNDER_REVIEW:
        "A superuser has picked this up and is reading it. Nothing is needed from you.",
    CHANGES_REQUESTED:
        "The reviewer needs something changed before they can decide. Their message is below.",
    APPROVED: "Accepted. Your community now participates in the network.",
    REJECTED:
        "Not accepted. The reviewer's reason is below. You can apply again later.",
    WITHDRAWN:
        "You withdrew this application, so it is no longer being reviewed. You can submit a new one whenever you are ready.",
};

/**
 * Human labels for the events an applicant is allowed to see. The raw event
 * type is an internal identifier and is never printed: an entry with no label
 * here is dropped rather than shown, which keeps a future event type out of
 * this timeline until somebody deliberately writes its sentence.
 */
const EVENT_LABELS: Record<string, string> = {
    submitted: "Application submitted",
    resubmitted: "Resubmitted after changes",
    changes_requested: "Reviewer asked for changes",
    approved: "Application approved",
    rejected: "Application not accepted",
    withdrawn: "Application withdrawn",
    member_created: "Directory listing created",
};

const fact = (label: string, value: string) =>
    `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`;

export async function GET(req: Request, res: Response) {
    // Reads, the applicant-only gate and the timeline allow-list live in
    // src/views/network/applications/[applicationId].ts.
    const view = await loadApplicationView(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }

    const notFound = (shell: Partial<ViewShell>) =>
        res.status(404).send(
            renderPage({
                ...shell,
                title: shell.title ?? "Application not found",
                body: page(`
                    ${empty({
                        title: "That application is not here",
                        body: "It may have been removed, or it belongs to a different account. Applications you submitted are listed on your network dashboard.",
                    })}
                    <div class="vn-form__actions">
                        ${renderButton({
                            label: "Go to the network",
                            href: "/network",
                            tone: "secondary",
                            size: "sm",
                        })}
                    </div>
                `),
            }),
        );

    if (view.kind === "error") return notFound(view.shell ?? {});
    if (view.kind !== "view") {
        return res.status(500).send("This application is unavailable.");
    }

    const { shell } = view.envelope;
    const {
        application,
        events,
        member,
        csrfToken: csrf,
        open,
        changesRequested,
        decided,
        applyHref,
        justSubmitted,
    } = view.envelope.data;

    const submittedBanner =
        justSubmitted
            ? banner({
                  tone: "success",
                  title: "Application submitted",
                  body: "A VinDevs superuser reads it and replies in writing, whether or not it is accepted. This page is where the answer appears; you do not need to keep it open.",
              })
            : "";

    const inviteFacts = `
        <dl class="vn-facts">
            ${fact(
                "Server",
                escapeHtml(
                    application.inviteGuildName ?? "Not reported by Discord",
                ),
            )}
            ${fact(
                "Community size",
                escapeHtml(
                    formatMembers(application.inviteMemberCount) ??
                        "Not reported by Discord",
                ),
            )}
            ${fact(
                "Invite",
                `<a href="${escapeAttr(application.inviteUrl)}" rel="noopener nofollow" target="_blank">${escapeHtml(
                    application.inviteUrl,
                )}</a>`,
            )}
            ${fact(
                "Resolved",
                application.inviteValid
                    ? escapeHtml(formatDateTime(application.inviteCheckedAt))
                    : `<strong>No</strong>${
                          application.inviteError
                              ? `, ${escapeHtml(application.inviteError)}`
                              : ""
                      }`,
            )}
        </dl>
    `;

    const statusFacts = `
        <dl class="vn-facts">
            ${fact("Status", applicationChip(application.status))}
            ${fact(
                "Applied for",
                escapeHtml(APPLICATION_KIND_LABELS[application.kind]),
            )}
            ${fact("Submitted", escapeHtml(formatDate(application.createdAt)))}
            ${
                application.decisionAt
                    ? fact(
                          "Answered",
                          escapeHtml(formatDate(application.decisionAt)),
                      )
                    : ""
            }
            ${fact(
                "Network rules",
                escapeHtml(
                    `Accepted, version ${application.networkRulesVersion}`,
                ),
            )}
            ${
                member
                    ? fact(
                          "Listing",
                          `<a href="${escapeAttr(memberHref(member))}">${escapeHtml(
                              member.name,
                          )}</a>`,
                      )
                    : ""
            }
        </dl>
    `;

    // Attribute values passed to renderButton are escaped by the button
    // builder itself, so they are handed over raw, running them through
    // escapeAttr first would double-escape them.
    const actions = [
        changesRequested
            ? renderButton({
                  label: "Resubmit your application",
                  href: applyHref,
                  tone: "primary",
                  size: "sm",
              })
            : "",
        decided
            ? renderButton({
                  label: "Start a new application",
                  href: applyHref,
                  tone: "secondary",
                  size: "sm",
              })
            : "",
        open
            ? renderButton({
                  label: "Withdraw application",
                  tone: "danger",
                  size: "sm",
                  attributes: {
                      "data-network-withdraw": true,
                      "data-application": application.id,
                      "data-csrf": csrf,
                  },
              })
            : "",
    ]
        .filter(Boolean)
        .join("");

    const notes = [
        changesRequested
            ? "Resubmitting does not send you to the back of the queue. It goes back to the same reviewer as a continuation of this application."
            : "",
        application.status === "APPROVED" && application.kind === "PARTNER"
            ? "Partner qualification is a review outcome, not a charge. Subscribing is a separate step your community takes, and nothing has been billed."
            : "",
    ]
        .filter(Boolean)
        .map((note) => `<p class="vn-form__note">${escapeHtml(note)}</p>`)
        .join("");

    const reviewerMessage = application.reviewerMessage
        ? `
            <div class="vn-answer">
                <p class="vn-answer__q">What the reviewer said</p>
                <p class="vn-answer__a">${escapeHtml(application.reviewerMessage)}</p>
            </div>
        `
        : "";

    // Already filtered to APPLICANT_VISIBLE_EVENTS by the loader, which is
    // where it has to happen now that this model is also served as JSON.
    const timelineItems = events
        .map((event) => {
            const label = EVENT_LABELS[event.type];
            if (!label) return "";
            return `
                <li class="vn-timeline__item">
                    <span class="vn-timeline__when">${escapeHtml(
                        formatDateTime(event.createdAt),
                    )}</span>
                    <p class="vn-timeline__what"><strong>${escapeHtml(label)}</strong></p>
                </li>
            `;
        })
        .filter(Boolean)
        .join("");

    const body = `
        ${page(`
            ${submittedBanner}

            <header class="vn-hero">
                <div>
                    <p class="vn-eyebrow">
                        <a href="/network">Guild &amp; Partner Network</a>
                    </p>
                    <h1 class="vn-hero__title">${escapeHtml(application.communityName)}</h1>
                    <p class="vn-hero__body">
                        ${escapeHtml(APPLICATION_KIND_LABELS[application.kind])}, submitted
                        ${escapeHtml(formatDate(application.createdAt))}.
                    </p>
                    <div class="vn-entry__chips">${applicationChip(application.status)}</div>
                    <ul class="vn-hero__facts">
                        <li>Only you and a VinDevs superuser can open this page.</li>
                        <li>Every decision is answered in writing.</li>
                    </ul>
                </div>
                <aside class="vn-shape">
                    <h2 class="vn-shape__title">The server you submitted</h2>
                    ${inviteFacts}
                    <p class="vn-shape__note">
                        These are Discord's own facts as they resolved when you submitted.
                        They are not re-checked here, so a later change to the invite does
                        not rewrite what the reviewer was shown.
                    </p>
                </aside>
            </header>

            ${section({
                title: "Where this stands",
                lede: STATUS_EXPLANATION[application.status],
                body: `
                    ${reviewerMessage}
                    ${statusFacts}
                    ${actions ? `<div class="vn-form__actions">${actions}</div>` : ""}
                    ${notes}
                `,
            })}

            ${section({
                title: "History",
                lede: "Every step recorded on this application, oldest first.",
                body: timelineItems
                    ? `<ul class="vn-timeline">${timelineItems}</ul>`
                    : empty({
                          title: "Nothing recorded yet",
                          body: "Steps appear here as they happen. The status above is always the current one.",
                      }),
            })}
        `)}
        ${networkScript}
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
            csrfToken: csrf,
        }),
    );
}
