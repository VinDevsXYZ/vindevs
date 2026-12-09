/**
 * CE overview.
 *
 * The first screen answers three questions in order: where is the month, what
 * is waiting on me, and what am I running. Everything else is a click away.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadEventsOverview } from "@/views/staff/events/index";
import {
    CE_CAPABILITY_LABELS,
    CE_CAPABILITY_ORDER,
    capabilityLevel,
    tierAtLeast,
} from "@/services/CommunityEventsService";
import {
    esc,
    formatCount,
    formatDate,
    formatRelative,
    icon,
    note,
    renderCeWorkspace,
    respondCeNonView,
    shortId,
    stateChip,
    statusChip,
} from "./_shell";

const capabilityRow = (tier: "staff" | "senior" | "management") =>
    CE_CAPABILITY_ORDER.map((capability) => {
        const level = capabilityLevel(capability, tier);
        const label =
            level === "yes"
                ? "Direct"
                : level === "request"
                  ? "Via queue"
                  : level === "review"
                    ? "Review only"
                    : "Not available";
        return `
            <tr>
                <td>${esc(CE_CAPABILITY_LABELS[capability])}</td>
                <td>${statusChip(
                    level === "yes"
                        ? "APPROVED"
                        : level === "no"
                          ? "DENIED"
                          : level === "review"
                            ? "REVIEWED"
                            : "PENDING",
                    label,
                )}</td>
            </tr>
        `;
    }).join("");

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/index.ts; this handler renders.
    const result = await loadEventsOverview(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const { ce, overview, currentPhase, myEvents, requests, giveaways, metrics, handoff, canSeeQueue } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    const primaryAction = tierAtLeast(access.tier, "senior")
        ? `<a class="ce-btn ce-btn--primary" href="/staff/events/new">${icon("plus")} New event draft</a>`
        : `<a class="ce-btn ce-btn--primary" href="/staff/events/request">${icon("plus")} Submit event request</a>`;

    const phaseBoard = `
        <div class="ce-phases">
            ${overview.phases
                .map(
                    (phase) => `
                        <article class="ce-phase" data-current="${phase.current}">
                            <p class="ce-phase__no">Phase ${phase.number}</p>
                            <h3>${esc(phase.label)}</h3>
                            <p class="ce-phase__days">Day ${phase.dayFrom}${
                                phase.dayTo ? `–${phase.dayTo}` : " – end of month"
                            }</p>
                            <p>${esc(phase.summary)}</p>
                        </article>
                    `,
                )
                .join("")}
        </div>
    `;

    const myEventRows = myEvents.length
        ? `
            <div class="ce-tablewrap">
                <table class="ce-table">
                    <thead>
                        <tr>
                            <th scope="col">Event</th>
                            <th scope="col">State</th>
                            <th scope="col">Your role</th>
                            <th scope="col">Starts</th>
                            <th scope="col" class="ce-num">Entries</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${myEvents
                            .slice(0, 8)
                            .map(
                                (event) => `
                                    <tr>
                                        <td>
                                            <a href="/staff/events/${esc(event.id)}"><strong>${esc(event.title)}</strong></a>
                                            <small>${esc(event.type === "SUBMISSION" ? "Submission based" : "Community based")}</small>
                                        </td>
                                        <td>${stateChip(event.state)}</td>
                                        <td>${esc(
                                            event.hostId === access.userId
                                                ? "Host"
                                                : event.coHostIds.includes(access.userId)
                                                  ? "Co-host"
                                                  : "Author",
                                        )}</td>
                                        <td>${esc(formatDate(event.startAt))}</td>
                                        <td class="ce-num">${formatCount(event.submissionCount)}</td>
                                    </tr>
                                `,
                            )
                            .join("")}
                    </tbody>
                </table>
            </div>
        `
        : `
            <div class="ce-empty">
                ${icon("events")}
                <h3>You are not on an event yet</h3>
                <p>Events you host, co-host or created appear here with their live state.</p>
                ${primaryAction}
            </div>
        `;

    const queuePreview = requests.length
        ? `
            <div class="ce-queue">
                ${requests
                    .map(
                        (request) => `
                            <article class="ce-queue__row">
                                <div>
                                    <div class="ce-queue__title">
                                        <strong>${esc(request.title)}</strong>
                                        ${statusChip(request.status)}
                                    </div>
                                    <p class="ce-queue__meta">${esc(
                                        request.kind.replace(/_/g, " ").toLowerCase(),
                                    )} - raised by ${esc(shortId(request.requestedBy))} - ${esc(
                                        formatRelative(request.createdAt),
                                    )}</p>
                                </div>
                                <div class="ce-queue__actions">
                                    <a class="ce-btn ce-btn--sm" href="/staff/events/requests#request-${esc(request.id)}">Open in queue</a>
                                </div>
                            </article>
                        `,
                    )
                    .join("")}
            </div>
        `
        : `
            <div class="ce-empty">
                ${icon("check")}
                <h3>The queue is clear</h3>
                <p>Requests from CE staff land here the moment they are raised.</p>
            </div>
        `;

    const giveawayList = giveaways.length
        ? `
            <div class="ce-tablewrap">
                <table class="ce-table">
                    <thead>
                        <tr>
                            <th scope="col">Prize</th>
                            <th scope="col">Status</th>
                            <th scope="col">Sponsor</th>
                            <th scope="col" class="ce-num">Value</th>
                            <th scope="col" class="ce-num">Entries</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${giveaways
                            .map(
                                (giveaway) => `
                                    <tr>
                                        <td><a href="/staff/events/giveaways/${esc(giveaway.id)}"><strong>${esc(
                                            giveaway.prizeName,
                                        )}</strong></a></td>
                                        <td>${statusChip(giveaway.status)}</td>
                                        <td>${esc(shortId(giveaway.sponsorId))}</td>
                                        <td class="ce-num">$${giveaway.prizeValueUsd.toFixed(2)}</td>
                                        <td class="ce-num">${formatCount(giveaway.entryCount)}</td>
                                    </tr>
                                `,
                            )
                            .join("")}
                    </tbody>
                </table>
            </div>
        `
        : `
            <div class="ce-empty">
                ${icon("giveaway")}
                <h3>No giveaways in flight</h3>
                <p>Sponsor submissions appear here for review before management launches them.</p>
            </div>
        `;

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <p class="ce-eyebrow">${esc(overview.label)} - Phase ${currentPhase.number}</p>
                <h1 class="ce-h1">${esc(currentPhase.label)}</h1>
                <p class="ce-lede">${esc(currentPhase.summary)}</p>
            </div>
            <div class="ce-pagehead__actions">
                <a class="ce-btn" href="/staff/events/calendar">${icon("calendar")} Monthly cycle</a>
                ${primaryAction}
            </div>
        </div>

        ${
            overview.atLimit
                ? note(
                      `${esc(overview.label)} already has ${overview.scheduled} events. The budget covers ${overview.limit} at most, and splitting it is not ideal.`,
                      "warn",
                  )
                : ""
        }
        ${
            handoff.inWindow
                ? note(
                      `The recording from ${esc(handoff.previousMonth)} goes to the Media Team this week. The YouTube upload runs between the 4th and the 6th.`,
                      "accent",
                  )
                : ""
        }

        <section class="ce-section" aria-label="Programme at a glance">
            <div class="ce-stats">
                <article class="ce-stat">
                    <span class="ce-stat__value">${formatCount(overview.scheduled)}</span>
                    <span class="ce-stat__label">Events this month</span>
                    <span class="ce-stat__note">Target ${overview.target}, ceiling ${overview.limit}</span>
                </article>
                <article class="ce-stat${counts.openRequests ? " ce-stat--attention" : ""}">
                    <span class="ce-stat__value">${formatCount(counts.openRequests)}</span>
                    <span class="ce-stat__label">Open requests</span>
                    <span class="ce-stat__note">${formatCount(metrics.queue.reviewed)} reviewed, awaiting a decision</span>
                </article>
                <article class="ce-stat">
                    <span class="ce-stat__value">${formatCount(metrics.giveaways.live)}</span>
                    <span class="ce-stat__label">Live giveaways</span>
                    <span class="ce-stat__note">${formatCount(metrics.giveaways.entries)} entries all-time</span>
                </article>
                <article class="ce-stat${counts.openPrizeTasks ? " ce-stat--attention" : ""}">
                    <span class="ce-stat__value">${formatCount(counts.openPrizeTasks)}</span>
                    <span class="ce-stat__label">Prizes needing a person</span>
                    <span class="ce-stat__note">${formatCount(metrics.prizes.delivered)} delivered automatically</span>
                </article>
            </div>
        </section>

        <section class="ce-section">
            <div class="ce-section__head">
                <h2 class="ce-h2">This month</h2>
                <p>Every event follows the same four phases so nothing reaches the public unrehearsed.</p>
            </div>
            ${phaseBoard}
        </section>

        <div class="ce-split">
            <div>
                <section class="ce-section">
                    <div class="ce-section__head">
                        <h2 class="ce-h2">Your events</h2>
                        <p>Events you host, co-host or authored.</p>
                    </div>
                    ${myEventRows}
                </section>

                ${
                    canSeeQueue
                        ? `
                            <section class="ce-section">
                                <div class="ce-section__head">
                                    <h2 class="ce-h2">Needs a decision</h2>
                                    <p>${
                                        access.tier === "management"
                                            ? "You can approve or deny anything in this queue."
                                            : "You can review and flag these. Management decides."
                                    }</p>
                                    <a class="ce-btn ce-btn--sm" href="/staff/events/requests">Open the queue</a>
                                </div>
                                ${queuePreview}
                            </section>
                        `
                        : ""
                }

                <section class="ce-section">
                    <div class="ce-section__head">
                        <h2 class="ce-h2">Giveaways</h2>
                        <a class="ce-btn ce-btn--sm" href="/staff/events/giveaways">See all</a>
                    </div>
                    ${giveawayList}
                </section>
            </div>

            <aside class="ce-aside">
                <section class="ce-card">
                    <div class="ce-card__head"><h2>What your tier can do</h2></div>
                    <table class="ce-table ce-min0">
                        <tbody>${capabilityRow(access.tier)}</tbody>
                    </table>
                    <p class="ce-caption ce-mt-3">
                        Anything marked “via queue” still gets done. It lands in the request queue for management instead of taking effect immediately.
                    </p>
                </section>

                <section class="ce-card">
                    <div class="ce-card__head"><h2>Your quota</h2></div>
                    <p class="ce-caption">Quota progress and strikes live in StaffLink alongside the rest of your staff record.</p>
                    <a class="ce-btn ce-btn--sm ce-mt-3" href="/staff/workspace" >Open my workspace</a>
                </section>
            </aside>
        </div>
    `;

    res.send(
        renderCeWorkspace({
            title: "Community Events",
            description: "Run VinDevs events, giveaways and prize delivery.",
            activePath: "/staff/events",
            crumbs: [{ label: "Community Events" }, { label: "Overview" }],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
