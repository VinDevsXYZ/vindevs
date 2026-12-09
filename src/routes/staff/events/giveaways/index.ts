/**
 * Giveaway queue.
 *
 * Seniors validate the prize against the rules; management sets the duration
 * and entry rules and launches. Neither of them picks the winner.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadGiveawayQueue } from "@/views/staff/events/giveaways/index";
import {
    emptyState,
    esc,
    formatCount,
    formatRelative,
    icon,
    note,
    renderCeWorkspace,
    respondCeNonView,
    shortId,
    statusChip,
} from "../_shell";

const VIEWS = [
    { key: "review", label: "Needs review", status: ["SUBMITTED", "UNDER_REVIEW", "CHANGES_REQUESTED"] },
    { key: "ready", label: "Ready to launch", status: ["APPROVED"] },
    { key: "live", label: "Running", status: ["LIVE", "DRAWING", "AWAITING_ACKNOWLEDGEMENT"] },
    { key: "settled", label: "Settled", status: ["ENDED", "REJECTED", "CANCELLED"] },
] as const;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/giveaways/index.ts; this handler renders.
    const result = await loadGiveawayQueue(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const { ce, giveaways, activeView } = result.envelope.data;
    const view = VIEWS.find((entry) => entry.key === activeView) ?? VIEWS[0];
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    const rows = giveaways
        .map(
            (giveaway) => `
                <tr data-ce-filter-key="${esc(`${giveaway.prizeName} ${giveaway.sponsorId} ${giveaway.status}`)}">
                    <td>
                        <a href="/staff/events/giveaways/${esc(giveaway.id)}"><strong>${esc(
                            giveaway.prizeName,
                        )}</strong></a>
                        <small>${esc(giveaway.prizeKind.replace(/_/g, " ").toLowerCase())}</small>
                    </td>
                    <td>${statusChip(giveaway.status)}</td>
                    <td>${esc(shortId(giveaway.sponsorId))}</td>
                    <td class="ce-num">$${giveaway.prizeValueUsd.toFixed(2)}</td>
                    <td class="ce-num">${formatCount(giveaway.entryCount)}</td>
                    <td>${esc(
                        giveaway.endAt ? formatRelative(giveaway.endAt) : formatRelative(giveaway.createdAt),
                    )}</td>
                </tr>
            `,
        )
        .join("");

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <h1 class="ce-h1">Giveaways</h1>
                <p class="ce-lede">A sponsor contributes the prize, a Senior validates it, management launches it, and the site draws the winner.</p>
            </div>
            <div class="ce-pagehead__actions">
                <a class="ce-btn" href="/giveaways/submit">${icon("plus")} Submit a giveaway</a>
            </div>
        </div>

        ${note(
            "Digital prizes are escrowed on the site at submission. Nobody below CE Senior can read the code, and it is destroyed shortly after the winner receives it.",
        )}

        <div class="ce-toolbar">
            <div class="ce-segment">
                ${VIEWS.map(
                    (entry) =>
                        `<a href="?view=${entry.key}" aria-current="${entry.key === view.key}">${esc(entry.label)}</a>`,
                ).join("")}
            </div>
            <label class="ce-search">
                ${icon("search")}
                <span class="ce-label ce-sr-only">Search giveaways</span>
                <input class="ce-input" type="search" placeholder="Search by prize, sponsor or status"
                    data-ce-filter="#ce-giveaways" data-ce-filter-empty="#ce-giveaways-empty" />
            </label>
        </div>

        ${
            giveaways.length
                ? `
                    <div class="ce-tablewrap">
                        <table class="ce-table" id="ce-giveaways" data-ce-sortable>
                            <thead>
                                <tr>
                                    <th scope="col" data-ce-sort="text">Prize</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">Sponsor</th>
                                    <th scope="col" class="ce-num" data-ce-sort="number">Value</th>
                                    <th scope="col" class="ce-num" data-ce-sort="number">Entries</th>
                                    <th scope="col">When</th>
                                </tr>
                            </thead>
                            <tbody>${rows}</tbody>
                        </table>
                    </div>
                    <div id="ce-giveaways-empty" hidden>
                        ${emptyState({ title: "No matches", body: "Nothing here matches that search.", variant: "filter" })}
                    </div>
                `
                : emptyState({
                      title: `Nothing ${view.label.toLowerCase()}`,
                      body: "Sponsor submissions land here for a Senior to validate against the giveaway rules.",
                  })
        }
    `;

    res.send(
        renderCeWorkspace({
            title: "Giveaways",
            activePath: "/staff/events/giveaways",
            crumbs: [{ label: "Community Events", href: "/staff/events" }, { label: "Giveaways" }],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
