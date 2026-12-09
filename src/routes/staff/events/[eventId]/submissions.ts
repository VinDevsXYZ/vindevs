/**
 * Submission moderation.
 *
 * Base staff moderate the events they are assigned to; Seniors and above
 * moderate anything. Rejections carry a reason because the author is told.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadSubmissionsView } from "@/views/staff/events/[eventId]/submissions";
import {
    emptyState,
    esc,
    formatRelative,
    icon,
    note,
    renderCeWorkspace,
    respondCeNonView,
    shortId,
    stateChip,
    statusChip,
} from "../_shell";

const VIEWS = [
    { key: "pending", label: "Needs review", status: ["PENDING"] },
    { key: "approved", label: "Approved", status: ["APPROVED", "SHORTLISTED", "WINNER"] },
    { key: "rejected", label: "Rejected", status: ["REJECTED", "WITHDRAWN"] },
    { key: "all", label: "All", status: [] as string[] },
] as const;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/[eventId]/submissions.ts.
    const result = await loadSubmissionsView(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const {
        ce,
        notFound,
        event,
        submissions,
        activeView,
        form,
        canModerate,
    } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;
    const view = VIEWS.find((entry) => entry.key === activeView) ?? VIEWS[0];

    if (notFound || !event) {
        res.status(404).send(
            renderCeWorkspace({
                title: "Event not found",
                activePath: "/staff/events/all",
                crumbs: [{ label: "Community Events", href: "/staff/events" }, { label: "Not found" }],
                access,
                sessionUser,
                sessionId,
                counts,
                body: emptyState({
                    title: "That event does not exist",
                    body: "It may have been cancelled, or the link is out of date.",
                }),
            }),
        );
        return;
    }

    const cards = submissions
        .map((submission) => {
            const fields = (submission.fieldsJson ?? {}) as Record<string, string>;
            const labelFor = (key: string) =>
                form.find((field) => field.key === key)?.label ?? key.replace(/_/g, " ");

            return `
                <article class="ce-entry" data-ce-filter-key="${esc(
                    `${submission.title} ${submission.userId} ${submission.status}`,
                )}">
                    <div>
                        <div class="ce-hero__meta">
                            ${statusChip(submission.status)}
                            <span class="ce-caption">${esc(shortId(submission.userId))} - ${esc(
                                formatRelative(submission.createdAt),
                            )}</span>
                        </div>
                        <p class="ce-entry__title ce-mt-2">${esc(submission.title)}</p>
                    </div>

                    ${
                        submission.anonymizedAt
                            ? `<p class="ce-caption">This entry was anonymised at the author's request. The tally it contributed to is unchanged.</p>`
                            : `
                                <dl class="ce-entry__fields">
                                    ${Object.entries(fields)
                                        .slice(0, 6)
                                        .map(
                                            ([key, value]) => `
                                                <div>
                                                    <dt>${esc(labelFor(key))}</dt>
                                                    <dd>${
                                                        /^https?:\/\//i.test(String(value))
                                                            ? `<a href="${esc(value)}" target="_blank" rel="noopener nofollow">${esc(
                                                                  value,
                                                              )}</a>`
                                                            : esc(value)
                                                    }</dd>
                                                </div>
                                            `,
                                        )
                                        .join("")}
                                </dl>
                            `
                    }

                    ${
                        submission.moderationNote
                            ? `<p class="ce-queue__note">${esc(submission.moderationNote)}</p>`
                            : ""
                    }

                    <div class="ce-entry__foot">
                        <span class="ce-caption">Shortlist score <strong class="ce-score">${
                            submission.staffScore
                        }</strong> - public <strong class="ce-score">${submission.publicScore}</strong></span>
                        ${
                            canModerate && submission.status !== "WINNER"
                                ? `
                                    <button class="ce-btn ce-btn--sm" type="button"
                                        data-ce-action="/api/ce/submissions/${esc(submission.id)}/moderate"
                                        data-ce-payload='{"status":"APPROVED"}'
                                        data-ce-reload>${icon("check")} Approve</button>
                                    <button class="ce-btn ce-btn--sm ce-btn--danger" type="button"
                                        data-ce-action="/api/ce/submissions/${esc(submission.id)}/moderate"
                                        data-ce-payload='{"status":"REJECTED"}'
                                        data-ce-prompt="Why is this being rejected? The author is told."
                                        data-ce-reload>Reject</button>
                                `
                                : ""
                        }
                    </div>
                </article>
            `;
        })
        .join("");

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <div class="ce-hero__meta">${stateChip(event.state)}</div>
                <h1 class="ce-h1">Submissions</h1>
                <p class="ce-lede">${esc(event.title)}. ${submissions.length} in this view.</p>
            </div>
            <div class="ce-pagehead__actions">
                <a class="ce-btn" href="/staff/events/${esc(event.id)}">Back to builder</a>
                <a class="ce-btn" href="/staff/events/${esc(event.id)}/voting">Voting</a>
            </div>
        </div>

        ${
            canModerate
                ? ""
                : note(
                      "You can read these but not moderate them: base staff moderate the events they are assigned to.",
                      "warn",
                  )
        }

        <div class="ce-toolbar">
            <div class="ce-segment">
                ${VIEWS.map(
                    (entry) =>
                        `<a href="?view=${entry.key}" aria-current="${entry.key === view.key}">${esc(entry.label)}</a>`,
                ).join("")}
            </div>
            <label class="ce-search">
                ${icon("search")}
                <span class="ce-label ce-sr-only">Search submissions</span>
                <input class="ce-input" type="search" placeholder="Search by title or author"
                    data-ce-filter="#ce-entries" data-ce-filter-empty="#ce-entries-empty" />
            </label>
        </div>

        <div class="ce-entries" id="ce-entries">
            ${
                cards ||
                emptyState({
                    title: "Nothing in this view",
                    body:
                        event.state === "SUBMISSIONS_OPEN"
                            ? "Entries appear here as members submit them."
                            : "Submissions open when the timeline says so.",
                })
            }
        </div>
        <div id="ce-entries-empty" hidden>
            ${emptyState({ title: "No matches", body: "No entry matches that search.", variant: "filter" })}
        </div>
    `;

    res.send(
        renderCeWorkspace({
            title: `Submissions for ${event.title}`,
            activePath: "/staff/events/all",
            crumbs: [
                { label: "Community Events", href: "/staff/events" },
                { label: event.title, href: `/staff/events/${event.id}` },
                { label: "Submissions" },
            ],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
            wide: true,
        }),
    );
}
