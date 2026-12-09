/**
 * The public event page.
 *
 * One page carries the whole member journey: register interest, join, submit,
 * vote, and read the result afterwards. Which of those is on screen is decided
 * by the event's state and the viewer's eligibility, so nobody is shown a
 * control that will only refuse them.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadEventView } from "@/views/events/[slug]";
import { escapeHtml, renderPage } from "@/utils/render";
import { renderUserMarkdown } from "@/utils/markdown";
import { CE_COLLECTION_NOTICES } from "@/services/CommunityEventsService";
import { CE_ASSET_VERSION } from "@/routes/staff/events/_shell";

const esc = (value: unknown) => escapeHtml(String(value ?? ""));

const when = (value: Date | null | undefined) =>
    value
        ? new Date(value).toLocaleString("en-GB", {
              weekday: "short",
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
          })
        : "To be confirmed";

const fieldInput = (field: {
    key: string;
    label: string;
    type: string;
    required: boolean;
    maxLength?: number;
    help?: string;
    options?: string[];
}) => {
    const id = `field_${field.key}`;
    const required = field.required ? " required" : "";

    const control =
        field.type === "textarea"
            ? `<textarea class="ce-textarea" id="${id}" name="${esc(field.key)}" maxlength="${
                  field.maxLength ?? 1200
              }"${required}></textarea>`
            : field.type === "select"
              ? `<select class="ce-select" id="${id}" name="${esc(field.key)}"${required}>
                    ${(field.options ?? [])
                        .map((option) => `<option value="${esc(option)}">${esc(option)}</option>`)
                        .join("")}
                 </select>`
              : `<input class="ce-input" id="${id}" name="${esc(field.key)}" type="${
                    field.type === "url" ? "url" : field.type === "number" ? "number" : "text"
                }" maxlength="${field.maxLength ?? 500}"${required} />`;

    return `
        <div class="ce-field">
            <label for="${id}">${esc(field.label)}${field.required ? "" : " <span class='ce-muted'>(optional)</span>"}</label>
            ${control}
            ${field.help ? `<p class="ce-help">${esc(field.help)}</p>` : ""}
        </div>
    `;
};

export async function GET(req: Request, res: Response) {
    // Reads, visibility and every eligibility decision live in
    // src/views/events/[slug].ts.
    const view = await loadEventView(buildViewContext(req));
    if (view.kind === "error") {
        const errorShell = view.shell ?? {};
        res.status(view.status).send(
            renderPage({
                ...errorShell,
                title: errorShell.title ?? "Event not found",
                body: `
                    <link rel="stylesheet" href="/ux/ce-events.css?v=${CE_ASSET_VERSION}" />
                    <div class="ce-surface">
                        <div class="ce-empty">
                            <h3>We could not find that event</h3>
                            <p>${esc(view.message)}</p>
                            <a class="ce-btn ce-btn--primary" href="/events">All events</a>
                        </div>
                    </div>
                `,
            }),
        );
        return;
    }
    if (view.kind !== "view") {
        res.status(500).send("This event is unavailable.");
        return;
    }

    const { shell } = view.envelope;
    const {
        event,
        isSubmissionEvent,
        participation,
        mySubmission,
        voteEligibility,
        ballot,
        votedIds: votedIdList,
        tally,
        winners,
        showResults,
        submissionForm: activeForm,
        csrfToken: csrf,
    } = view.envelope.data;
    const session = shell.sessionUser ? { user: shell.sessionUser } : null;
    const votedIds = new Set(votedIdList);

    // ---- Participation panel -------------------------------------------------

    const joinPanel = (() => {
        if (!session) {
            return `<a class="ce-btn ce-btn--primary ce-btn--lg" href="/login/start?next=${encodeURIComponent(
                `/events/${event.slug}`,
            )}">Sign in to take part</a>`;
        }

        if (participation && !participation.withdrawnAt) {
            return `
                <div class="ce-section ce-stack-2">
                    <p class="ce-note ce-note--accent"><span>You are ${
                        participation.kind === "PARTICIPANT" ? "in this event" : "registered for this event"
                    }.</span></p>
                    ${
                        event.state === "SCHEDULED" || event.state === "LIVE"
                            ? `<button class="ce-btn" type="button"
                                    data-ce-action="/api/ce/events/${esc(event.id)}/leave"
                                    data-ce-confirm-title="Leave this event" data-ce-confirm="Leaving removes your registration and everything attached to it."
                                    data-ce-confirm-label="Leave"
                                    data-ce-reload>Leave event</button>`
                            : ""
                    }
                </div>
            `;
        }

        if (event.state === "SCHEDULED" && event.preRegistrationEnabled) {
            return `
                <form class="ce-section ce-stack-3"  data-ce-form
                    action="/api/ce/events/${esc(event.id)}/join" data-ce-reload>
                    <input type="hidden" name="kind" value="PRE_REGISTERED" />
                    <label class="ce-check">
                        <input type="checkbox" name="notifyDiscord" />
                        <span>Also ping me on Discord when it starts</span>
                    </label>
                    <button class="ce-btn ce-btn--primary ce-btn--lg" type="submit">Register interest</button>
                    <p class="ce-caption">${esc(CE_COLLECTION_NOTICES.join)}</p>
                </form>
            `;
        }

        if (event.participationOpen && ["LIVE", "SUBMISSIONS_OPEN"].includes(event.state)) {
            return `
                <form class="ce-section ce-stack-3"  data-ce-form
                    action="/api/ce/events/${esc(event.id)}/join" data-ce-reload>
                    <input type="hidden" name="kind" value="PARTICIPANT" />
                    <label class="ce-check">
                        <input type="checkbox" name="notifyDiscord" />
                        <span>Ping me on Discord about this event</span>
                    </label>
                    <button class="ce-btn ce-btn--primary ce-btn--lg" type="submit">Join the event</button>
                    <p class="ce-caption">${esc(CE_COLLECTION_NOTICES.join)}</p>
                </form>
            `;
        }

        return `<p class="ce-caption">Joining is closed for this event.</p>`;
    })();

    // ---- Submission panel ----------------------------------------------------

    const submissionPanel = (() => {
        if (!isSubmissionEvent) return "";

        if (mySubmission) {
            return `
                <section class="ce-section">
                    <div class="ce-section__head">
                        <h2 class="ce-h2">Your entry</h2>
                        <p>Status: ${esc(mySubmission.status.toLowerCase())}</p>
                    </div>
                    <article class="ce-entry">
                        <p class="ce-entry__title">${esc(mySubmission.title)}</p>
                        ${
                            mySubmission.moderationNote
                                ? `<p class="ce-queue__note">${esc(mySubmission.moderationNote)}</p>`
                                : ""
                        }
                        <div class="ce-entry__foot">
                            <span class="ce-caption">Submitted ${esc(when(mySubmission.createdAt))}</span>
                            ${
                                event.state === "SUBMISSIONS_OPEN"
                                    ? `<button class="ce-btn ce-btn--sm ce-btn--danger" type="button"
                                            data-ce-action="/api/ce/submissions/${esc(mySubmission.id)}/withdraw"
                                            data-ce-confirm-title="Withdraw from the contest" data-ce-confirm="Withdrawing removes your entry from the contest."
                                            data-ce-danger
                                            data-ce-reload>Withdraw</button>`
                                    : ""
                            }
                        </div>
                    </article>
                    ${
                        event.state === "SUBMISSIONS_OPEN"
                            ? `<p class="ce-caption">Submitting again replaces this entry and sends it back for review.</p>`
                            : ""
                    }
                </section>
            `;
        }

        if (event.state !== "SUBMISSIONS_OPEN") return "";

        if (!session) {
            return `
                <section class="ce-section">
                    <div class="ce-section__head"><h2 class="ce-h2">Submit your entry</h2></div>
                    <div class="ce-empty">
                        <h3>Sign in to submit</h3>
                        <p>Entries are tied to your account so the prize can reach you.</p>
                        <a class="ce-btn ce-btn--primary" href="/login/start?next=${encodeURIComponent(
                            `/events/${event.slug}`,
                        )}">Sign in</a>
                    </div>
                </section>
            `;
        }

        return `
            <section class="ce-section">
                <div class="ce-section__head">
                    <h2 class="ce-h2">Submit your entry</h2>
                    <p>Closes ${esc(when(event.submissionsCloseAt))}.</p>
                </div>
                <form class="ce-card" data-ce-form action="/api/ce/events/${esc(event.id)}/submit" data-ce-reload>
                    <div class="ce-section ce-stack-4">
                        <div class="ce-field">
                            <label for="entry_title">Entry title</label>
                            <input class="ce-input" id="entry_title" name="title" required maxlength="120" />
                        </div>
                        ${activeForm.map(fieldInput).join("")}
                        <p class="ce-caption">${esc(CE_COLLECTION_NOTICES.submit)}</p>
                        <p class="ce-error" data-ce-form-error hidden></p>
                        <button class="ce-btn ce-btn--primary ce-btn--lg" type="submit">Submit entry</button>
                    </div>
                </form>
            </section>
        `;
    })();

    // ---- Voting panel --------------------------------------------------------

    const votingPanel = (() => {
        if (!voteEligibility?.phase || !ballot.length) return "";

        const roundName =
            voteEligibility.phase === "PUBLIC"
                ? "Public vote"
                : voteEligibility.phase === "JUDGE"
                  ? "Judge panel"
                  : "Shortlist round";

        return `
            <section class="ce-section">
                <div class="ce-section__head">
                    <h2 class="ce-h2">${esc(roundName)}</h2>
                    <p>${
                        voteEligibility.eligible
                            ? `You have ${voteEligibility.votesAllowed - voteEligibility.votesUsed} of ${
                                  voteEligibility.votesAllowed
                              } vote(s) left.`
                            : esc(voteEligibility.reason ?? "")
                    }</p>
                </div>
                <p class="ce-note"><span>Totals stay hidden until the host closes voting.</span></p>
                <div class="ce-entries">
                    ${ballot
                        .map((entry) => {
                            const voted = votedIds.has(entry.id);
                            const fields = (entry.fieldsJson ?? {}) as Record<string, string>;
                            return `
                                <article class="ce-entry" data-voted="${voted}">
                                    <p class="ce-entry__title">${esc(entry.title)}</p>
                                    <dl class="ce-entry__fields">
                                        ${Object.entries(fields)
                                            .slice(0, 3)
                                            .map(
                                                ([key, value]) => `
                                                    <div>
                                                        <dt>${esc(key.replace(/_/g, " "))}</dt>
                                                        <dd>${
                                                            /^https?:\/\//i.test(String(value))
                                                                ? `<a href="${esc(
                                                                      value,
                                                                  )}" target="_blank" rel="noopener nofollow">Open entry</a>`
                                                                : esc(value)
                                                        }</dd>
                                                    </div>
                                                `,
                                            )
                                            .join("")}
                                    </dl>
                                    <div class="ce-entry__foot">
                                        <span class="ce-caption">Votes <strong class="ce-score" data-ce-score>${
                                            showResults ? entry.publicScore : "—"
                                        }</strong></span>
                                        ${
                                            voteEligibility.eligible
                                                ? `<button class="ce-btn ce-btn--sm" type="button"
                                                        data-ce-vote="/api/ce/events/${esc(event.id)}/vote"
                                                        data-ce-submission="${esc(entry.id)}">${
                                                            voted ? "Voted" : "Vote"
                                                        }</button>`
                                                : ""
                                        }
                                    </div>
                                </article>
                            `;
                        })
                        .join("")}
                </div>
                <p class="ce-caption">${esc(CE_COLLECTION_NOTICES.vote)}</p>
            </section>
        `;
    })();

    // ---- Results -------------------------------------------------------------

    const resultsPanel = winners.length
        ? `
            <section class="ce-section">
                <div class="ce-section__head"><h2 class="ce-h2">Winners</h2></div>
                <div class="ce-eventlist">
                    ${winners
                        .map(
                            (winner) => `
                                <div class="ce-eventrow">
                                    <div class="ce-eventrow__date">
                                        <span>Place</span>
                                        <strong>${winner.placement ?? "—"}</strong>
                                    </div>
                                    <div>
                                        <h3>${esc(winner.title)}</h3>
                                        <p class="ce-caption">${esc(winner.publicScore)} public votes</p>
                                    </div>
                                    <div><span class="ce-chip" data-state="DELIVERED">winner</span></div>
                                </div>
                            `,
                        )
                        .join("")}
                </div>
            </section>
        `
        : "";

    const recapPanel = event.recapMarkdown
        ? `
            <section class="ce-section">
                <div class="ce-section__head"><h2 class="ce-h2">How it went</h2></div>
                <div class="ce-prose">${renderUserMarkdown(event.recapMarkdown)}</div>
            </section>
        `
        : "";

    const privacyPanel = session
        ? `
            <section class="ce-section">
                <div class="ce-section__head">
                    <h2 class="ce-h2">Your data</h2>
                    <p>Community Events stores your account id, what you entered and what you voted for. No IP address, no browsing trail.</p>
                </div>
                <div class="ce-card">
                    <div class="ce-pagehead__actions">
                        <a class="ce-btn" href="/api/ce/me" download>Download my CE data</a>
                        <button class="ce-btn ce-btn--danger" type="button"
                            data-ce-action="/api/ce/me"
                            data-ce-confirm="This removes your registrations, votes and entries across every VinDevs event. Entries other people voted on are anonymised rather than deleted, so published results stay accurate."
                            data-ce-confirm-title="Erase your Community Events data"
                            data-ce-confirm-label="Erase it"
                            data-ce-danger
                            data-ce-reload>Erase my CE data</button>
                    </div>
                </div>
            </section>
        `
        : "";

    const body = `
        <link rel="stylesheet" href="/ux/ce-events.css?v=${CE_ASSET_VERSION}" />
        <div class="ce-surface">
            <header class="ce-hero">
                <div>
                    <div class="ce-hero__meta">
                        <span class="ce-chip" data-state="${esc(event.state)}">${esc(
                            event.state.replace(/_/g, " ").toLowerCase(),
                        )}</span>
                        <span class="ce-chip ce-chip--plain">${esc(
                            isSubmissionEvent ? "Submission based" : "Community based",
                        )}</span>
                        ${
                            event.visibility === "STAFF_ONLY"
                                ? `<span class="ce-chip ce-chip--plain">staff preview</span>`
                                : ""
                        }
                    </div>
                    <h1>${esc(event.title)}</h1>
                    ${event.summary ? `<p class="ce-hero__lede">${esc(event.summary)}</p>` : ""}
                </div>

                <div class="ce-hero__panel">
                    <div class="ce-hero__prize">
                        <span class="ce-caption">Prize</span>
                        <strong>${esc(
                            event.prizeDetail ||
                                (event.prizeAmount
                                    ? `${event.prizeAmount} ${event.prizeKind.toLowerCase()}`
                                    : "Announced soon"),
                        )}</strong>
                        <span class="ce-caption">${event.winnersCount} winner${
                            event.winnersCount === 1 ? "" : "s"
                        }</span>
                    </div>
                    <dl class="ce-facts">
                        <div><dt>Starts</dt><dd>${esc(when(event.startAt))}</dd></div>
                        ${
                            isSubmissionEvent
                                ? `<div><dt>Entries close</dt><dd>${esc(when(event.submissionsCloseAt))}</dd></div>`
                                : ""
                        }
                        <div><dt>Ends</dt><dd>${esc(when(event.endAt))}</dd></div>
                        <div><dt>Taking part</dt><dd>${event.participantCount + event.preRegisteredCount}</dd></div>
                    </dl>
                    ${
                        event.endAt && !["ENDED", "ARCHIVED"].includes(event.state)
                            ? `<p class="ce-countdown" data-ce-countdown="${esc(
                                  new Date(event.endAt).toISOString(),
                              )}">&nbsp;</p>`
                            : ""
                    }
                    ${joinPanel}
                </div>
            </header>

            <section class="ce-section">
                <div class="ce-prose">${renderUserMarkdown(event.descriptionMarkdown)}</div>
            </section>

            ${
                event.rulesMarkdown
                    ? `
                        <section class="ce-section">
                            <div class="ce-section__head"><h2 class="ce-h2">Rules</h2></div>
                            <div class="ce-prose">${renderUserMarkdown(event.rulesMarkdown)}</div>
                        </section>
                    `
                    : ""
            }

            ${submissionPanel}
            ${votingPanel}
            ${resultsPanel}
            ${recapPanel}
            ${privacyPanel}
        </div>
        <script defer src="/ux/ce-events.js?v=${CE_ASSET_VERSION}"></script>
    `;

    res.send(
        renderPage({
            ...shell,
            csrfToken: csrf,
            body,
        }),
    );
}
