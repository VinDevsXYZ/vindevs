/**
 * Every event, filterable by lifecycle stage.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadEventsAllView } from "@/views/staff/events/all";
import {
    CE_ACTIVE_STATES,
    tierAtLeast,
    type CeState,
} from "@/services/CommunityEventsService";
import {
    emptyState,
    esc,
    formatCount,
    formatDate,
    icon,
    renderCeWorkspace,
    respondCeNonView,
    shortId,
    stateChip,
} from "./_shell";

const VIEWS = [
    { key: "active", label: "Active", states: CE_ACTIVE_STATES },
    { key: "drafts", label: "Drafts", states: ["DRAFT"] as CeState[] },
    { key: "ended", label: "Ended", states: ["ENDED"] as CeState[] },
    { key: "archive", label: "Archive", states: ["ARCHIVED", "CANCELLED"] as CeState[] },
] as const;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/all.ts; this handler renders.
    const result = await loadEventsAllView(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const { ce, events, activeView } = result.envelope.data;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;
    const view = VIEWS.find((entry) => entry.key === activeView) ?? VIEWS[0];

    const rows = events
        .map(
            (event) => `
                <tr data-ce-filter-key="${esc(`${event.title} ${event.type} ${event.hostId ?? ""}`)}">
                    <td>
                        <a href="/staff/events/${esc(event.id)}"><strong>${esc(event.title)}</strong></a>
                        <small>${esc(event.type === "SUBMISSION" ? "Submission based" : "Community based")}${
                            event.visibility === "STAFF_ONLY" ? " - staff only" : ""
                        }</small>
                    </td>
                    <td>${stateChip(event.state)}</td>
                    <td>${esc(shortId(event.hostId))}</td>
                    <td>${esc(formatDate(event.startAt))}</td>
                    <td class="ce-num">${formatCount(event.participantCount + event.preRegisteredCount)}</td>
                    <td class="ce-num">${formatCount(event.submissionCount)}</td>
                </tr>
            `,
        )
        .join("");

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <h1 class="ce-h1">Events</h1>
                <p class="ce-lede">Every event the team has run, is running, or is preparing.</p>
            </div>
            <div class="ce-pagehead__actions">
                ${
                    tierAtLeast(access.tier, "senior")
                        ? `<a class="ce-btn ce-btn--primary" href="/staff/events/new">${icon("plus")} New draft</a>`
                        : `<a class="ce-btn ce-btn--primary" href="/staff/events/request">${icon("plus")} Submit a request</a>`
                }
            </div>
        </div>

        <div class="ce-toolbar">
            <div class="ce-segment">
                ${VIEWS.map(
                    (entry) =>
                        `<a href="?view=${entry.key}" aria-current="${entry.key === view.key}">${esc(entry.label)}</a>`,
                ).join("")}
            </div>
            <label class="ce-search">
                ${icon("search")}
                <span class="ce-label ce-sr-only">Search events</span>
                <input class="ce-input" type="search" placeholder="Search by title, type or host"
                    data-ce-filter="#ce-events" data-ce-filter-empty="#ce-events-empty" />
            </label>
        </div>

        ${
            events.length
                ? `
                    <div class="ce-tablewrap">
                        <table class="ce-table" id="ce-events" data-ce-sortable>
                            <thead>
                                <tr>
                                    <th scope="col" data-ce-sort="text">Event</th>
                                    <th scope="col">State</th>
                                    <th scope="col">Host</th>
                                    <th scope="col" data-ce-sort="text">Starts</th>
                                    <th scope="col" class="ce-num" data-ce-sort="number">People</th>
                                    <th scope="col" class="ce-num" data-ce-sort="number">Entries</th>
                                </tr>
                            </thead>
                            <tbody>${rows}</tbody>
                        </table>
                    </div>
                    <div id="ce-events-empty" hidden>
                        ${emptyState({ title: "No matches", body: "Nothing in this view matches that search.", variant: "filter" })}
                    </div>
                `
                : emptyState({
                      title: `No ${view.label.toLowerCase()} events`,
                      body: "Events move through this list as they are drafted, published, run and archived.",
                  })
        }
    `;

    res.send(
        renderCeWorkspace({
            title: "Events",
            activePath: "/staff/events/all",
            crumbs: [{ label: "Community Events", href: "/staff/events" }, { label: "Events" }],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
