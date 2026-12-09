/**
 * Prize delivery.
 *
 * Most prizes never appear here: Vinyls, VinTokens and escrowed codes are
 * delivered by the system the moment a result is confirmed. What lands on this
 * page is the remainder, physical items, and anything that failed, and it
 * stays until a person confirms it actually arrived.
 */

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadPrizeQueue } from "@/views/staff/events/prizes";
import {
    prizeDefinition,
    type CePrizeKind,
} from "@/services/CommunityEventsService";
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
} from "./_shell";

const VIEWS = [
    { key: "open", label: "Needs action", status: ["MANUAL_TASK", "FAILED", "PENDING"] },
    { key: "delivered", label: "Delivered", status: ["DELIVERED"] },
    { key: "all", label: "All", status: [] as string[] },
] as const;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/events/prizes.ts; this handler renders.
    const result = await loadPrizeQueue(buildViewContext(req));
    if (result.kind !== "view") {
        respondCeNonView(result, res);
        return;
    }
    const { ce, awards, activeView } = result.envelope.data;
    const view = VIEWS.find((entry) => entry.key === activeView) ?? VIEWS[0];
    const { access, counts, sessionId } = ce;
    const sessionUser = result.envelope.shell.sessionUser!;

    const rows = awards
        .map((award) => {
            const definition = prizeDefinition(award.prizeKind as CePrizeKind);
            const actionable = award.status === "MANUAL_TASK" || award.status === "FAILED";
            return `
                <tr data-ce-filter-key="${esc(`${award.userId} ${award.prizeKind} ${award.status}`)}">
                    <td>
                        <strong>${esc(definition.label)}</strong>
                        <small>${esc(award.sourceType === "EVENT" ? "Event prize" : "Giveaway prize")}${
                            award.placement ? ` - place ${award.placement}` : ""
                        }</small>
                    </td>
                    <td>${esc(shortId(award.userId))}</td>
                    <td class="ce-num">${award.amount ? formatCount(award.amount) : award.valueUsd ? `$${award.valueUsd.toFixed(2)}` : "—"}</td>
                    <td>${statusChip(award.status)}</td>
                    <td>
                        ${esc(formatRelative(award.deliveredAt ?? award.createdAt))}
                        ${award.failureReason ? `<small>${esc(award.failureReason)}</small>` : ""}
                    </td>
                    <td>
                        ${
                            actionable
                                ? `<button class="ce-btn ce-btn--sm" type="button"
                                        data-ce-action="/api/ce/prizes/${esc(award.id)}/deliver"
                                        data-ce-prompt="How was it delivered? This is the record."
                                        data-ce-reload>${icon("check")} Mark delivered</button>`
                                : `<span class="ce-caption">${esc(
                                      award.deliveredBy ? `by ${shortId(award.deliveredBy)}` : "automatic",
                                  )}</span>`
                        }
                    </td>
                </tr>
            `;
        })
        .join("");

    const body = `
        <div class="ce-pagehead">
            <div class="ce-pagehead__text">
                <h1 class="ce-h1">Prize delivery</h1>
                <p class="ce-lede">Currency prizes and escrowed codes are released automatically on confirmation. What is left here still has to be handed over by a person.</p>
            </div>
        </div>

        ${note(
            "Every prize the site has ever released has a row here, whether a human touched it or not. That is what makes “did they get it” answerable.",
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
                <span class="ce-label ce-sr-only">Search prizes</span>
                <input class="ce-input" type="search" placeholder="Search by winner, type or status"
                    data-ce-filter="#ce-prizes" data-ce-filter-empty="#ce-prizes-empty" />
            </label>
        </div>

        ${
            awards.length
                ? `
                    <div class="ce-tablewrap">
                        <table class="ce-table" id="ce-prizes">
                            <thead>
                                <tr>
                                    <th scope="col">Prize</th>
                                    <th scope="col">Winner</th>
                                    <th scope="col" class="ce-num">Amount</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">When</th>
                                    <th scope="col"></th>
                                </tr>
                            </thead>
                            <tbody>${rows}</tbody>
                        </table>
                    </div>
                    <div id="ce-prizes-empty" hidden>
                        ${emptyState({ title: "No matches", body: "Nothing here matches that search.", variant: "filter" })}
                    </div>
                `
                : emptyState({
                      title: "Nothing waiting",
                      body: "Every prize released so far went out without needing a person.",
                  })
        }
    `;

    res.send(
        renderCeWorkspace({
            title: "Prize delivery",
            activePath: "/staff/events/prizes",
            crumbs: [
                { label: "Community Events", href: "/staff/events" },
                { label: "Prize delivery" },
            ],
            access,
            sessionUser,
            sessionId,
            counts,
            body,
        }),
    );
}
