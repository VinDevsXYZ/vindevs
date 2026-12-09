/**
 * The request queue.
 *
 * Seniors annotate; management decides. Both see the same list, so a Senior can
 * tell at a glance what they have already endorsed and what is still untouched.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadEventRequestsView } from "@/views/staff/events/requests";
import {
    CE_REQUEST_LABELS,
    type CeRequestKind,
} from "@/services/CommunityEventsService";
import {
    emptyState,
    esc,
    formatRelative,
    icon,
    markdown,
    note,
    renderCeWorkspace,
    respondCeNonView,
    shortId,
    statusChip,
} from "./_shell";

const FILTERS = [
    { key: "open", label: "Open", statuses: ["PENDING", "REVIEWED", "CHANGES_REQUESTED"] },
    { key: "pending", label: "Untouched", statuses: ["PENDING"] },
    { key: "reviewed", label: "Reviewed", statuses: ["REVIEWED"] },
    { key: "decided", label: "Decided", statuses: ["APPROVED", "DENIED", "WITHDRAWN"] },
] as const;

const payloadSummary = (kind: CeRequestKind, payload: Record<string, unknown>) => {
    const rows: Array<[string, string]> = [];

    if (kind === "EVENT_REQUEST") {
        rows.push(["Type", String(payload.type ?? "—").toLowerCase()]);
        if (payload.proposedStartAt) rows.push(["Proposed start", String(payload.proposedStartAt)]);
        if (payload.prizeDetail) rows.push(["Prize", String(payload.prizeDetail)]);
        if (payload.budgetNote) rows.push(["Budget", String(payload.budgetNote)]);
    }
    if (kind === "HOST_CHANGE") {
        rows.push(["Proposed host", shortId(payload.hostId as string)]);
        const coHosts = (payload.coHostIds as string[]) ?? [];
        if (coHosts.length) rows.push(["Co-hosts", coHosts.map(shortId).join(", ")]);
    }
    if (kind === "PUBLISH_REQUEST") {
        rows.push(["Publish", payload.publishAt ? String(payload.publishAt) : "Immediately"]);
    }
    if (kind === "CHANGE_REQUEST") {
        const patch = (payload.patch ?? {}) as Record<string, unknown>;
        for (const [key, value] of Object.entries(patch).slice(0, 6)) {
            rows.push([key, String(value)]);
        }
    }

    if (!rows.length) return "";
    return `
        <dl class="ce-entry__fields ce-mt-3">
            ${rows
                .map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`)
                .join("")}
        </dl>
    `;
};

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/requests.ts; this handler renders.
    const result = await loadEventRequestsView(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const { ce, requests, isManagement, activeFilter, filters } = result.envelope.data;
    const filter =
        filters.find((entry) => entry.key === activeFilter) ?? filters[0]!;
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    const rows = requests
        .map((request) => {
            const kind = request.kind as CeRequestKind;
            const payload = (request.payloadJson ?? {}) as Record<string, unknown>;
            const decided = ["APPROVED", "DENIED", "WITHDRAWN"].includes(request.status);

            const actions = decided
                ? `<span class="ce-caption">Decided ${esc(formatRelative(request.decidedAt))} by ${esc(
                      shortId(request.decidedBy),
                  )}</span>`
                : `
                    ${
                        request.status !== "REVIEWED"
                            ? `<button class="ce-btn ce-btn--sm" type="button"
                                    data-ce-action="/api/ce/requests/${esc(request.id)}/review"
                                    data-ce-prompt="What should management know before deciding?"
                                    data-ce-payload='{"flagged":false}'
                                    data-ce-reload>${icon("check")} Mark reviewed</button>`
                            : ""
                    }
                    <button class="ce-btn ce-btn--sm" type="button"
                        data-ce-action="/api/ce/requests/${esc(request.id)}/review"
                        data-ce-prompt="What needs to change?"
                        data-ce-payload='{"flagged":true}'
                        data-ce-reload>${icon("warning")} Flag</button>
                    ${
                        isManagement
                            ? `
                                <button class="ce-btn ce-btn--sm ce-btn--primary" type="button"
                                    data-ce-action="/api/ce/requests/${esc(request.id)}/decide"
                                    data-ce-payload='{"approve":true}'
                                    data-ce-confirm="Approving performs the action now. The event is created, published or changed immediately."
                                    data-ce-confirm-title="Approve request"
                                    data-ce-confirm-label="Approve"
                                    data-ce-reload>Approve</button>
                                <button class="ce-btn ce-btn--sm ce-btn--danger" type="button"
                                    data-ce-action="/api/ce/requests/${esc(request.id)}/decide"
                                    data-ce-payload='{"approve":false}'
                                    data-ce-prompt="Why is this being denied? The requester sees this."
                                    data-ce-danger
                                    data-ce-reload>Deny</button>
                            `
                            : ""
                    }
                `;

            return `
                <article class="ce-queue__row" id="request-${esc(request.id)}"
                    data-ce-filter-key="${esc(`${request.title} ${kind} ${request.requestedBy}`)}">
                    <div>
                        <div class="ce-queue__title">
                            <strong>${esc(request.title)}</strong>
                            ${statusChip(request.status)}
                            <span class="ce-chip ce-chip--plain">${esc(CE_REQUEST_LABELS[kind] ?? kind)}</span>
                        </div>
                        <p class="ce-queue__meta">
                            Raised by ${esc(shortId(request.requestedBy))} - ${esc(formatRelative(request.createdAt))}
                            ${request.eventId ? ` - <a href="/staff/events/${esc(request.eventId)}">open event</a>` : ""}
                            ${request.giveawayId ? ` - <a href="/staff/events/giveaways/${esc(request.giveawayId)}">open giveaway</a>` : ""}
                        </p>
                        ${request.body ? `<div class="ce-queue__body">${markdown(request.body)}</div>` : ""}
                        ${payloadSummary(kind, payload)}
                        ${
                            request.reviewNote
                                ? `<p class="ce-queue__note"><strong>${esc(
                                      shortId(request.reviewedBy),
                                  )} reviewed:</strong> ${esc(request.reviewNote)}</p>`
                                : ""
                        }
                        ${
                            request.decisionNote
                                ? `<p class="ce-queue__note"><strong>Decision:</strong> ${esc(
                                      request.decisionNote,
                                  )}</p>`
                                : ""
                        }
                    </div>
                    <div class="ce-queue__actions">${actions}</div>
                </article>
            `;
        })
        .join("");

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <h1 class="ce-h1">Request queue</h1>
                <p class="ce-lede">Anything a tier cannot do directly arrives here. Without it, staff would either wait on a Discord message or be handed permissions they should not have.</p>
            </div>
        </div>

        ${
            isManagement
                ? note(
                      "Approving a request performs the action with your authority. Denying is free; approving is not.",
                      "accent",
                  )
                : note(
                      "You can review and flag anything here. The decision itself belongs to management.",
                  )
        }

        <div class="ce-toolbar">
            <div class="ce-segment" role="tablist" aria-label="Filter requests">
                ${FILTERS.map(
                    (entry) => `
                        <a href="?filter=${entry.key}" role="tab"
                            aria-current="${entry.key === filter.key}">${esc(entry.label)}</a>
                    `,
                ).join("")}
            </div>
            <label class="ce-search">
                ${icon("search")}
                <span class="ce-label ce-sr-only">Search requests</span>
                <input class="ce-input" type="search" placeholder="Search by title, type or author"
                    data-ce-filter="#ce-queue" data-ce-filter-empty="#ce-queue-empty" />
            </label>
        </div>

        <div class="ce-queue" id="ce-queue">
            ${
                rows ||
                emptyState({
                    title: "Nothing in this view",
                    body: "Requests appear the moment a staff member raises one.",
                })
            }
        </div>
        <div id="ce-queue-empty" hidden>
            ${emptyState({
                title: "No matches",
                body: "Nothing in this queue matches that search.",
                variant: "filter",
            })}
        </div>
    `;

    res.send(
        renderCeWorkspace({
            title: "Request queue",
            description: "Review and decide CE requests.",
            activePath: "/staff/events/requests",
            crumbs: [
                { label: "Community Events", href: "/staff/events" },
                { label: "Request queue" },
            ],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
