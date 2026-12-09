/**
 * CE-wide metrics. Management only.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadEventMetrics } from "@/views/staff/events/metrics";
import {
    emptyState,
    esc,
    formatCount,
    formatDate,
    renderCeWorkspace,
    respondCeNonView,
    stateChip,
} from "./_shell";

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/metrics.ts; this handler renders.
    const result = await loadEventMetrics(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const { ce, metrics, finished } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    const tile = (value: string, label: string, note?: string, attention = false) => `
        <article class="ce-stat${attention ? " ce-stat--attention" : ""}">
            <span class="ce-stat__value">${value}</span>
            <span class="ce-stat__label">${esc(label)}</span>
            ${note ? `<span class="ce-stat__note">${esc(note)}</span>` : ""}
        </article>
    `;

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <h1 class="ce-h1">Metrics</h1>
                <p class="ce-lede">Participation, submissions, giveaway entries and the member activity CE initiatives generate.</p>
            </div>
        </div>

        <section class="ce-section">
            <div class="ce-section__head"><h2 class="ce-h2">Programme</h2></div>
            <div class="ce-stats">
                ${tile(formatCount(metrics.events.total), "Events all-time", `${metrics.events.archived} archived`)}
                ${tile(formatCount(metrics.events.active), "Running now")}
                ${tile(formatCount(metrics.events.thisMonth), "This month", `${metrics.events.lastMonth} last month`)}
                ${tile(formatCount(metrics.queue.pending), "Undecided requests", `${metrics.queue.reviewed} reviewed`, metrics.queue.pending > 0)}
            </div>
        </section>

        <section class="ce-section">
            <div class="ce-section__head"><h2 class="ce-h2">Participation</h2></div>
            <div class="ce-stats">
                ${tile(formatCount(metrics.participation.participants), "Participants")}
                ${tile(formatCount(metrics.participation.preRegistered), "Pre-registrations")}
                ${tile(formatCount(metrics.participation.submissions), "Submissions")}
                ${tile(formatCount(metrics.participation.votes), "Votes cast")}
            </div>
        </section>

        <section class="ce-section">
            <div class="ce-section__head"><h2 class="ce-h2">Giveaways and prizes</h2></div>
            <div class="ce-stats">
                ${tile(formatCount(metrics.giveaways.entries), "Giveaway entries", `${metrics.giveaways.delivered} settled draws`)}
                ${tile(formatCount(metrics.prizes.delivered), "Prizes delivered")}
                ${tile(formatCount(metrics.prizes.openTasks), "Awaiting a person", undefined, metrics.prizes.openTasks > 0)}
                ${tile(formatCount(metrics.prizes.failed), "Failed deliveries", "Retry from the prize page", metrics.prizes.failed > 0)}
            </div>
            <p class="ce-caption">
                ${formatCount(metrics.prizes.vinylsPaid)} Vinyls and ${formatCount(metrics.prizes.vinTokensPaid)} VinTokens have been credited automatically on winner confirmation.
            </p>
        </section>

        <section class="ce-section">
            <div class="ce-section__head"><h2 class="ce-h2">Finished events</h2></div>
            ${
                finished.length
                    ? `
                        <div class="ce-tablewrap">
                            <table class="ce-table" data-ce-sortable>
                                <thead>
                                    <tr>
                                        <th scope="col" data-ce-sort="text">Event</th>
                                        <th scope="col">State</th>
                                        <th scope="col" data-ce-sort="text">Ended</th>
                                        <th scope="col" class="ce-num" data-ce-sort="number">Participants</th>
                                        <th scope="col" class="ce-num" data-ce-sort="number">Submissions</th>
                                        <th scope="col" class="ce-num" data-ce-sort="number">Votes</th>
                                        <th scope="col">Recap</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${finished
                                        .map(
                                            (event) => `
                                                <tr>
                                                    <td><a href="/staff/events/${esc(event.id)}"><strong>${esc(event.title)}</strong></a></td>
                                                    <td>${stateChip(event.state)}</td>
                                                    <td>${esc(formatDate(event.endAt ?? event.archivedAt))}</td>
                                                    <td class="ce-num">${formatCount(event.participantCount)}</td>
                                                    <td class="ce-num">${formatCount(event.submissionCount)}</td>
                                                    <td class="ce-num">${formatCount(event.voteCount)}</td>
                                                    <td>${event.recapPublishedAt ? "Published" : "<span class='ce-muted'>Missing</span>"}</td>
                                                </tr>
                                            `,
                                        )
                                        .join("")}
                                </tbody>
                            </table>
                        </div>
                    `
                    : emptyState({
                          title: "No finished events yet",
                          body: "Participation and submission counts appear here once an event ends.",
                      })
            }
        </section>
    `;

    res.send(
        renderCeWorkspace({
            title: "CE metrics",
            activePath: "/staff/events/metrics",
            crumbs: [{ label: "Community Events", href: "/staff/events" }, { label: "Metrics" }],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
            wide: true,
        }),
    );
}
