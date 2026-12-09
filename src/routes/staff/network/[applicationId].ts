// /staff/network/:applicationId, review one network application.
//
// SUPERUSER ONLY, same gate as the queue. See ./index.ts for the full
// write-up of what `{ superuserOnly: true }` resolves to.
//
// This page shows everything the applicant submitted, the invite as Discord
// resolved it AT SUBMIT TIME (frozen, so a later revocation does not rewrite
// history), the internal note thread, and the decision panel. Decisions are
// POSTed to /api/staff/network/:applicationId/*, which carry the same guard,
// because a page guard is not an API guard.

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadNetworkApplicationDetail } from "@/views/staff/network/[applicationId]";
import { respondStaffNonView } from "../_denied";

import {
    APPLICATION_KIND_LABELS,
    LIMITS,
    MIN_DECISION_REASON_LENGTH,
} from "@/services/GuildNetworkService";
import { escapeHtml, renderButton, renderPage } from "@/utils/render";

import {
    applicationChip,
    banner,
    empty,
    escapeAttr,
    formatDateTime,
    networkScript,
    networkStylesheet,
    section,
} from "../../network/_shell";

const fact = (label: string, value: string) =>
    `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/network/[applicationId].ts.
    const result = await loadNetworkApplicationDetail(buildViewContext(req));
    if (result.kind !== "view") {
        respondStaffNonView(result, res);
        return;
    }
    const {
        notFound,
        application,
        notes,
        events,
        member,
        answers: answerRows,
        open,
        claimedByMe,
        csrf,
    } = result.envelope.data;
    const { shell } = result.envelope;
    const context = {
        sessionUser: shell.sessionUser!,
        access: shell.staffAccess,
    };

    if (notFound || !application) {
        return res.status(404).send(
            renderPage({
                ...shell,
                body: `${networkStylesheet}<div class="vn-page">${empty({
                    title: "That application does not exist",
                    body: "It may have been removed. The queue lists everything currently on file.",
                })}<p><a href="/staff/network">Back to the queue</a></p></div>`,
            }),
        );
    }


    const answers = answerRows
        .map(
            (entry) => `
                <div class="vn-answer">
                    <p class="vn-answer__q">${escapeHtml(entry.label)}</p>
                    <p class="vn-answer__a">${escapeHtml(entry.answer)}</p>
                </div>
            `,
        )
        .join("");
    const inviteFacts = `
        <dl class="vn-facts">
            ${fact(
                "Invite",
                `<a href="${escapeAttr(application.inviteUrl)}" rel="noopener nofollow" target="_blank">${escapeHtml(
                    application.inviteUrl,
                )}</a>`,
            )}
            ${fact(
                "Resolved",
                application.inviteValid
                    ? `Yes, ${formatDateTime(application.inviteCheckedAt)}`
                    : `<strong>No</strong>, ${escapeHtml(
                          application.inviteError ?? "unknown reason",
                      )}`,
            )}
            ${fact("Server name", escapeHtml(application.inviteGuildName ?? "—"))}
            ${fact("Server id", escapeHtml(application.inviteGuildId ?? "—"))}
            ${fact(
                "Members",
                typeof application.inviteMemberCount === "number"
                    ? application.inviteMemberCount.toLocaleString("en-GB")
                    : "not reported",
            )}
            ${fact(
                "Discord badges",
                [
                    application.inviteIsVerified ? "Verified" : null,
                    application.inviteIsPartnered ? "Partnered" : null,
                ]
                    .filter(Boolean)
                    .join(", ") || "none",
            )}
        </dl>
    `;

    const rulesBlock = `
        <dl class="vn-facts">
            ${fact(
                "Published rules",
                application.rulesUrl
                    ? `<a href="${escapeAttr(application.rulesUrl)}" rel="noopener nofollow" target="_blank">${escapeHtml(
                          application.rulesUrl,
                      )}</a>`
                    : "No link given",
            )}
            ${fact(
                "Network rules accepted",
                application.networkRulesAccepted
                    ? `Yes, version ${escapeHtml(application.networkRulesVersion)}`
                    : "<strong>No</strong>",
            )}
        </dl>
        <div class="vn-answer">
            <p class="vn-answer__q">How the community is moderated</p>
            <p class="vn-answer__a">${escapeHtml(application.rulesSummary)}</p>
        </div>
    `;

    const noteList = notes.length
        ? notes
              .map(
                  (note) => `
                <li class="vn-note">
                    <p class="vn-note__meta">${escapeHtml(note.authorId)} - ${formatDateTime(
                        note.createdAt,
                    )}</p>
                    <p class="vn-note__body">${escapeHtml(note.body)}</p>
                </li>
            `,
              )
              .join("")
        : `<li class="vn-note"><p class="vn-note__body">No notes yet.</p></li>`;

    const timeline = events
        .map(
            (event) => `
            <li class="vn-timeline__item">
                <span class="vn-timeline__when">${formatDateTime(event.createdAt)}</span>
                <p class="vn-timeline__what"><strong>${escapeHtml(event.type)}</strong>${
                    event.actorId ? ` - ${escapeHtml(event.actorId)}` : ""
                }</p>
            </li>
        `,
        )
        .join("");

    const decisionPanel = open
        ? `
        <div class="vn-decision" data-network-review data-application="${escapeAttr(application.id)}" data-csrf="${escapeAttr(csrf)}">
            <h2 class="vn-card__title">Decision</h2>
            ${
                application.claimedById && !claimedByMe
                    ? banner({
                          tone: "warning",
                          title: "Claimed by someone else",
                          body: "Another superuser is holding this. Deciding it now will still work, but you may both be writing the same reply.",
                      })
                    : ""
            }
            <div class="vn-field">
                <label class="vn-field__label" for="reviewer-message">Message to the applicant</label>
                <p class="vn-field__help">
                    Required for a rejection or a change request (at least ${MIN_DECISION_REASON_LENGTH}
                    characters). This is the text they receive.
                </p>
                <textarea id="reviewer-message" rows="6" maxlength="${LIMITS.reviewerMessage}" data-reviewer-message></textarea>
            </div>
            <div class="vn-decision__actions">
                ${renderButton({
                    label: claimedByMe ? "Release claim" : "Claim for review",
                    tone: "ghost",
                    size: "sm",
                    attributes: {
                        "data-action": claimedByMe ? "release" : "claim",
                    },
                })}
                ${renderButton({
                    label: "Request changes",
                    tone: "secondary",
                    size: "sm",
                    attributes: { "data-action": "request-changes" },
                })}
                ${renderButton({
                    label:
                        application.kind === "PARTNER"
                            ? "Approve as Partner"
                            : "Approve as Guild",
                    tone: "primary",
                    size: "sm",
                    attributes: { "data-action": "approve" },
                })}
                ${renderButton({
                    label: "Do not accept",
                    tone: "danger",
                    size: "sm",
                    attributes: { "data-action": "reject" },
                })}
            </div>
            <p class="vn-form__note" data-review-status role="status"></p>
            ${
                application.kind === "PARTNER"
                    ? `<p class="vn-form__note">
                        Approving as Partner marks the community as qualified. It does not
                        charge anything, the subscription is a separate, explicit step the
                        community takes afterwards.
                       </p>`
                    : ""
            }
        </div>
    `
        : `
        <div class="vn-decision">
            <h2 class="vn-card__title">Decided</h2>
            <dl class="vn-facts">
                ${fact("Outcome", applicationChip(application.status))}
                ${fact("Reviewer", escapeHtml(application.reviewerId ?? "—"))}
                ${fact("When", formatDateTime(application.decisionAt))}
                ${fact(
                    "Applicant notified",
                    application.decisionNotifiedAt
                        ? formatDateTime(application.decisionNotifiedAt)
                        : "DM not delivered (they can still read it on the site)",
                )}
                ${
                    member
                        ? fact(
                              "Listing",
                              `<a href="/network/${encodeURIComponent(member.slug)}">/network/${escapeHtml(
                                  member.slug,
                              )}</a>`,
                          )
                        : ""
                }
            </dl>
            ${
                application.reviewerMessage
                    ? `<div class="vn-answer">
                        <p class="vn-answer__q">What the applicant was told</p>
                        <p class="vn-answer__a">${escapeHtml(application.reviewerMessage)}</p>
                       </div>`
                    : ""
            }
        </div>
    `;

    const body = `
        ${networkStylesheet}
        <div class="vn-page">
            <header class="vn-hero">
                <div>
                    <p class="vn-eyebrow">
                        <a href="/staff/network">Network applications</a>
                    </p>
                    <h1 class="vn-hero__title">${escapeHtml(application.communityName)}</h1>
                    <p class="vn-hero__body">
                        ${escapeHtml(APPLICATION_KIND_LABELS[application.kind])}, submitted
                        ${escapeHtml(formatDateTime(application.createdAt))} by
                        ${escapeHtml(application.applicantId)}.
                    </p>
                    <div class="vn-entry__chips">${applicationChip(application.status)}</div>
                </div>
                <aside class="vn-shape">
                    <h2 class="vn-shape__title">Discord server</h2>
                    ${inviteFacts}
                    <p class="vn-shape__note">
                        These are Discord's own facts as resolved when the application was
                        submitted. They are not re-fetched, so a later revocation does not
                        rewrite what the applicant showed you.
                    </p>
                </aside>
            </header>

            <div class="vn-review">
                <div>
                    ${section({
                        title: "Rules and moderation",
                        body: rulesBlock,
                    })}

                    ${section({
                        title: "About the community",
                        body: answers || empty({
                            title: "No answers recorded",
                            body: "This application predates the current question set.",
                        }),
                    })}

                    ${section({
                        title: "Internal notes",
                        lede: "Superuser-only. Never shown to the applicant.",
                        body: `
                            <ul class="vn-timeline" data-network-notes>${noteList}</ul>
                            <form class="vn-field" data-note-form data-application="${escapeAttr(
                                application.id,
                            )}" data-csrf="${escapeAttr(csrf)}">
                                <label class="vn-field__label" for="note-body">Add a note</label>
                                <textarea id="note-body" rows="3" maxlength="${LIMITS.note}" data-note-body></textarea>
                                <div class="vn-form__actions">
                                    ${renderButton({
                                        label: "Save note",
                                        tone: "secondary",
                                        size: "sm",
                                        type: "submit",
                                    })}
                                    <span class="vn-form__note" data-note-status role="status"></span>
                                </div>
                            </form>
                        `,
                    })}

                    ${section({
                        title: "History",
                        lede: "Append-only. Every claim, note and decision is recorded here.",
                        body: `<ul class="vn-timeline">${timeline}</ul>`,
                    })}
                </div>

                ${decisionPanel}
            </div>
        </div>
        ${networkScript}
    `;

    return res.send(
        renderPage({ ...shell, body, csrfToken: csrf }),
    );
}
