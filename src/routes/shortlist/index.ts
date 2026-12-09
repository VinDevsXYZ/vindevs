/**
 * /shortlist, the premium layer over saved marketplace listings.
 *
 * The old /bookmark page was a saved-listing folder whose premium pitch was a
 * quota ("save up to 25"). This page reads the saved SET as a segment: the role
 * and price band the buyer is actually shopping in, how that sits against the
 * wider market, what moved since they saved, a side-by-side compare, and what
 * is worth adding. /bookmark now redirects here.
 *
 * Accent budget, one fill on screen at a time: page head 0, lens 0, ledger 0,
 * grid 0 (cards render with primaryTone "ghost"), compare dock 1, compare view
 * 1, suggester 0, empty state 1. This is the discipline the marketplace audit
 * flagged as missing, applied from the start here.
 */
import type { Request, Response } from "express";
import { renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load as loadShortlistView } from "@/views/shortlist";
import { renderPremiumPrompt } from "@/utils/premium";
import { renderMarketplaceCard } from "@/routes/marketplace/index";
import {
    ASSET_MARKET_VERSION,
    DISCOVERY_HUB_VERSION,
    SHORTLIST_ASSET_VERSION,
} from "@/routes/marketplace/_assetVersions";
import {
    activeEntries,
    COMPARE_MIN,
    formatHours,
    formatUsd,
    PASS_REASON_LABELS,
    passedEntries,
    type ChangeRow,
    type CompareMatrix,
    type MarketBaseline,
    type ShortlistEntry,
    type ShortlistLens,
    type Suggestion,
} from "@/services/MarketplaceService/shortlist";

const escapeHtml = (value: string) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const ICONS = {
    compare: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 6h6M4 12h6M4 18h6M14 6h6M14 12h6M14 18h6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
    note: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 5h14v10l-4 4H5z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M15 19v-4h4" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`,
    remove: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
    check: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12.5l4.2 4L19 7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

/* ------------------------------------------------------------------ */
/* Regions                                                             */
/* ------------------------------------------------------------------ */

const renderDeck = (
    entries: ShortlistEntry[],
    changes: ChangeRow[],
): string => {
    const active = activeEntries(entries).length;
    const passed = passedEntries(entries).length;
    const changed = new Set(changes.map((change) => change.postId)).size;

    if (!entries.length) return "";

    const savedPart = passed
        ? `${active} listing${active === 1 ? "" : "s"} saved, ${passed} passed`
        : `${active} listing${active === 1 ? "" : "s"} saved`;

    if (active > 0 && active < 3) {
        return `${savedPart}. Save one more and this page starts reading the market for you.`;
    }
    const changePart = changed
        ? `${changed} changed since you saved ${changed === 1 ? "it" : "them"}.`
        : "Nothing has changed since you saved them.";
    return `${savedPart}. ${changePart}`;
};

const renderLens = (lens: ShortlistLens, market: MarketBaseline): string => {
    if (lens.totalCount < 3) return "";

    const medianText = formatUsd(lens.medianUsd) ?? "Not enough priced saves";
    let medianCompare = "No market comparison available yet.";
    if (market.ok && market.medianUsd !== null && lens.medianUsd !== null) {
        const delta = Math.round(
            ((lens.medianUsd - market.medianUsd) / market.medianUsd) * 100,
        );
        const direction = delta === 0 ? "level with" : delta > 0 ? "above" : "below";
        medianCompare =
            delta === 0
                ? `Level with the ${market.basisLabel} median of ${formatUsd(market.medianUsd)}`
                : `${Math.abs(delta)}% ${direction} the ${market.basisLabel} median of ${formatUsd(market.medianUsd)}`;
    } else if (market.error === "thin") {
        medianCompare = `Not enough ${market.basisLabel || "comparable listings"} to compare yet.`;
    }

    const verifiedText = `${lens.verifiedCount} of ${lens.forHireCount || lens.totalCount}`;
    const verifiedCompare =
        market.ok && market.verifiedShare !== null
            ? `Market ${Math.round(market.verifiedShare * 100)}% verified`
            : "No market comparison available yet.";

    const replyText = formatHours(lens.medianReplyHours) ?? "No reply data yet";
    const replyCompare = lens.replySampleCount
        ? `Across the ${lens.replySampleCount} seller${lens.replySampleCount === 1 ? "" : "s"} with reply history`
        : "None of your saved sellers has reply history yet";

    const readout = (value: string, compare: string, label: string) => `
        <div class="sl-lens-readout">
            <span class="sl-lens-label">${escapeHtml(label)}</span>
            <span class="sl-lens-value">${escapeHtml(value)}</span>
            <span class="sl-lens-compare">${escapeHtml(compare)}</span>
        </div>`;

    return `
    <section class="sl-lens" aria-label="What your shortlist says">
        ${lens.sentence ? `<p class="sl-lens-sentence">${escapeHtml(lens.sentence)}</p>` : ""}
        <div class="sl-lens-readouts">
            ${readout(medianText, medianCompare, "Median rate")}
            ${readout(verifiedText, verifiedCompare, "Skill verified")}
            ${readout(replyText, replyCompare, "Median reply")}
        </div>
    </section>`;
};

const renderChanges = (changes: ChangeRow[]): string => {
    if (!changes.length) return "";
    const rows = changes
        .map(
            (change) => `
        <li class="sl-change" data-tone="${change.tone}" data-id="${escapeHtml(change.postId)}">
            ${
                change.thumbUrl
                    ? `<img class="sl-change-thumb" src="${escapeHtml(change.thumbUrl)}" alt="" loading="lazy" width="32" height="32" />`
                    : `<span class="sl-change-thumb" aria-hidden="true"></span>`
            }
            <div class="sl-change-body">
                <p class="sl-change-title">${escapeHtml(change.title)}</p>
                <p class="sl-change-line">${escapeHtml(change.line)}</p>
            </div>
            <span class="sl-change-time">${escapeHtml(change.savedLabel)}</span>
            <button class="vd-iconbtn sl-change-dismiss" type="button" data-action="sl-rebaseline" data-id="${escapeHtml(change.postId)}" aria-label="Update the saved baseline" data-vd-tip="Update the saved baseline">${ICONS.check}</button>
        </li>`,
        )
        .join("");
    return `
    <section class="sl-changes" aria-label="Changes since you saved">
        <h2 class="sl-changes-head">Since you saved</h2>
        <ul class="sl-changes-list">${rows}</ul>
    </section>`;
};

const renderEntry = (entry: ShortlistEntry, selected: Set<string>): string => {
    const isSelected = selected.has(entry.postId);

    // A listing that is gone renders from the saved snapshot only, never
    // re-fetched. This is what stops a scam-removed listing being re-surfaced
    // with its live body intact.
    if (!entry.post) {
        const snapshot = entry.snapshot;
        const line = !entry.liveStatus
            ? "Removed from the marketplace."
            : entry.liveStatus === "Pending"
              ? "Back in review after an edit. It'll return when staff approve it."
              : entry.liveStatus === "Expired"
                ? "Expired. The listing ran out of time."
                : "No longer listed.";
        return `
        <div class="sl-entry sl-entry-gone" data-id="${escapeHtml(entry.postId)}">
            <p class="sl-gone-title">${escapeHtml(snapshot?.title ?? "Saved listing")}</p>
            <p class="sl-gone-meta">${escapeHtml(snapshot?.authorTag ?? "")} - ${escapeHtml(entry.savedLabel)}</p>
            <p class="sl-gone-line">${escapeHtml(line)}</p>
            <button class="ghost-button" type="button" data-action="sl-unsave" data-id="${escapeHtml(entry.postId)}">Remove from shortlist</button>
        </div>`;
    }

    const extraTools = `
        <button class="vd-iconbtn sl-compare-toggle${isSelected ? " is-on" : ""}" type="button" data-action="sl-compare-toggle" data-id="${escapeHtml(entry.postId)}" aria-pressed="${isSelected ? "true" : "false"}" aria-label="Add to compare" data-vd-tip="Add to compare">${ICONS.compare}</button>
        <button class="vd-iconbtn" type="button" data-action="sl-note" data-id="${escapeHtml(entry.postId)}" aria-label="Add a note" data-vd-tip="Add a note">${ICONS.note}</button>`;

    const card = renderMarketplaceCard(entry.post, {
        allowBookmark: false,
        // NEVER pass canRemove here: that emits data-action="remove-post",
        // which soft-deletes the LISTING for everyone. Unsaving is a
        // shortlist-local action.
        canRemove: false,
        primaryTone: "ghost",
        signalsPrefix: `${entry.savedLabel} - `,
        extraTools,
    });

    return `
    <div class="sl-entry" data-id="${escapeHtml(entry.postId)}">
        ${card}
        ${
            entry.note
                ? `<p class="sl-entry-note">${escapeHtml(entry.note)}</p>`
                : ""
        }
        <div class="sl-entry-tools">
            <button class="ghost-button sl-pass" type="button" data-action="sl-pass" data-id="${escapeHtml(entry.postId)}">Pass</button>
            <button class="vd-iconbtn" type="button" data-action="sl-unsave" data-id="${escapeHtml(entry.postId)}" aria-label="Remove from shortlist" data-vd-tip="Remove from shortlist">${ICONS.remove}</button>
        </div>
    </div>`;
};

const renderDock = (selected: string[]): string => {
    const count = selected.length;
    if (!count) return "";
    const canCompare = count >= COMPARE_MIN;
    const href = `/shortlist?compare=${selected.map(encodeURIComponent).join(",")}`;
    return `
    <div class="sl-dock" data-count="${count}">
        <span class="sl-dock-count">${count} selected</span>
        <div class="sl-dock-actions u-row-8-2">
            <button class="ghost-button" type="button" data-action="sl-clear">Clear</button>
            ${
                canCompare
                    ? `<a class="apply-button" href="${escapeHtml(href)}" data-action="sl-compare-go">Compare ${count}</a>`
                    : `<span class="sl-dock-hint">Select one more to compare</span>`
            }
        </div>
    </div>`;
};

const renderSuggestions = (
    result: { items: Suggestion[]; basis: string; roleLabel: string | null },
    lens: ShortlistLens,
): string => {
    if (!result.items.length) return "";
    const criteria = [
        lens.roleLabel,
        lens.band
            ? `${formatUsd(lens.band.p25)}–${formatUsd(lens.band.p75)}`
            : null,
        lens.forHireCount && lens.verifiedCount / Math.max(1, lens.forHireCount) >= 0.5
            ? "skill verified"
            : null,
    ]
        .filter(Boolean)
        .join(" - ");

    const rows = result.items
        .map(
            (item) => `
        <li class="sl-suggest-row">
            ${
                item.post.thumbnailUrl
                    ? `<img class="sl-suggest-thumb" src="${escapeHtml(item.post.thumbnailUrl)}" alt="" loading="lazy" width="40" height="40" />`
                    : `<span class="sl-suggest-thumb" aria-hidden="true"></span>`
            }
            <div class="sl-suggest-body">
                <p class="sl-suggest-title"><a href="/marketplace?post=${escapeHtml(item.post.id)}">${escapeHtml(item.post.title)}</a></p>
                <p class="sl-suggest-meta">${escapeHtml(item.post.author.tag)} - ${escapeHtml(item.post.roleLabel ?? "")}</p>
                <p class="sl-suggest-reason">${escapeHtml(item.reason)}</p>
            </div>
            <div class="sl-suggest-actions u-row-8-2">
                <button class="ghost-button" type="button" data-action="sl-save" data-id="${escapeHtml(item.post.id)}">Save to shortlist</button>
                <button class="vd-iconbtn" type="button" data-action="sl-dismiss" data-id="${escapeHtml(item.post.id)}" aria-label="Not for me" data-vd-tip="Stop suggesting this">${ICONS.remove}</button>
            </div>
        </li>`,
        )
        .join("");

    return `
    <section class="sl-suggest" aria-label="Worth adding">
        <h2 class="sl-suggest-head">Worth adding</h2>
        ${criteria ? `<p class="sl-suggest-sub">Matched to your shortlist: ${escapeHtml(criteria)}</p>` : ""}
        <ul class="sl-suggest-list">${rows}</ul>
        <p class="sl-suggest-foot">Ranked on fit only. Boosted and premium listings get no advantage here.</p>
    </section>`;
};

const renderPassed = (entries: ShortlistEntry[]): string => {
    const passed = passedEntries(entries);
    if (!passed.length) return "";
    const rows = passed
        .map(
            (entry) => `
        <li class="sl-passed-row" data-id="${escapeHtml(entry.postId)}">
            <span class="sl-passed-title">${escapeHtml(entry.post?.title ?? entry.snapshot?.title ?? "Saved listing")}</span>
            <span class="sl-passed-reason">${escapeHtml(entry.passedReason ? PASS_REASON_LABELS[entry.passedReason] : "No reason given")}</span>
            <button class="ghost-button" type="button" data-action="sl-unpass" data-id="${escapeHtml(entry.postId)}">Undo</button>
        </li>`,
        )
        .join("");
    return `
    <details class="sl-passed">
        <summary>Passed (${passed.length})</summary>
        <ul class="sl-passed-list">${rows}</ul>
    </details>`;
};

const renderCompare = (matrix: CompareMatrix): string => {
    if (matrix.columns.length < COMPARE_MIN) return "";

    const headCells = matrix.columns
        .map(
            (column) => `
        <th scope="col" class="sl-compare-col">
            <a class="sl-compare-colhead" href="${escapeHtml(column.href)}">
                ${column.avatarUrl ? `<img src="${escapeHtml(column.avatarUrl)}" alt="" width="24" height="24" loading="lazy" />` : ""}
                <span class="sl-compare-coltitle">${escapeHtml(column.title)}</span>
                <span class="sl-compare-colauthor">${escapeHtml(column.authorTag)}</span>
            </a>
        </th>`,
        )
        .join("");

    const bodyRows = matrix.rows
        .map((row) => {
            const cells = row.cells
                .map((cell) => {
                    const inner = cell.href
                        ? `<a href="${escapeHtml(cell.href)}">${escapeHtml(cell.text)}</a>`
                        : escapeHtml(cell.text);
                    return `
            <td class="sl-compare-cell${cell.muted ? " is-muted" : ""}" data-best="${cell.best ? "true" : "false"}">
                ${cell.best ? `<span class="sl-compare-best">Best</span>` : ""}
                <span class="sl-compare-value">${inner}</span>
                ${cell.subText ? `<span class="sl-compare-sub">${escapeHtml(cell.subText)}</span>` : ""}
                ${cell.best ? `<span class="vd-visually-hidden">, best in this row</span>` : ""}
            </td>`;
                })
                .join("");
            return `
        <tr class="sl-compare-row"${row.identical ? ' data-identical="true" hidden' : ""}>
            <th scope="row" class="sl-compare-axis">
                <span class="sl-compare-axislabel">${escapeHtml(row.label)}</span>
                ${row.notComparableNote ? `<span class="sl-compare-axisnote">${escapeHtml(row.notComparableNote)}</span>` : ""}
            </th>
            ${cells}
        </tr>`;
        })
        .join("");

    return `
    <section class="sl-compare" aria-label="Compare shortlisted listings">
        <div class="sl-compare-head">
            <a class="ghost-button" href="/shortlist">Back to shortlist</a>
            <p class="sl-compare-note">${escapeHtml(matrix.directionNote)}</p>
            ${
                matrix.identicalCount
                    ? `<button class="ghost-button sl-compare-collapse" type="button" aria-expanded="false" data-action="sl-toggle-identical">${matrix.identicalCount} row${matrix.identicalCount === 1 ? " is" : "s are"} identical across all ${matrix.columns.length}. Show them</button>`
                    : ""
            }
        </div>
        <div class="sl-compare-scroll">
            <table class="sl-compare-table">
                <thead><tr><td class="sl-compare-axis sl-compare-corner"></td>${headCells}</tr></thead>
                <tbody>${bodyRows}</tbody>
            </table>
        </div>
    </section>`;
};

/* ------------------------------------------------------------------ */
/* Route                                                               */
/* ------------------------------------------------------------------ */

export async function GET(req: Request, res: Response) {
    // Reads, the premium gate and the compare-id filter live in
    // src/views/shortlist/index.ts. This file owns the stylesheet links,
    // which are a render concern and not part of the model.
    const view = await loadShortlistView(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Your shortlist is unavailable.");
    }
    const model = view.envelope.data;

    const headExtra = `<link rel="stylesheet" href="/ux/asset-market.css?v=${ASSET_MARKET_VERSION}" />
        <link rel="stylesheet" href="/ux/discovery-hub.css?v=${DISCOVERY_HUB_VERSION}" />
        <link rel="stylesheet" href="/ux/shortlist.css?v=${SHORTLIST_ASSET_VERSION}" />`;

    const shell = (body: string) =>
        renderPage({
            ...view.envelope.shell,
            headExtra,
            body,
        });

    if (model.state === "signed-out") {
        return res.send(
            shell(`
            <header class="sl-head">
                <h1 class="sl-head-title">Shortlist</h1>
                <p class="sl-head-deck">Sign in to keep a shortlist of marketplace listings.</p>
                <div class="sl-head-actions"><a class="apply-button" href="/marketplace">Browse marketplace</a></div>
            </header>`),
        );
    }

    if (model.state === "locked") {
        return res.send(
            shell(`
            <header class="sl-head">
                <h1 class="sl-head-title">Shortlist</h1>
                <p class="sl-head-deck">Saved listings, what changed since you saved them, a side-by-side compare, and what is worth adding next.</p>
            </header>
            ${renderPremiumPrompt({
                title: "Shortlist is a premium feature",
                body: "Premium tracks what changed on each saved listing since you saved it, compares four side by side, and suggests listings that fit the segment you are actually shopping in.",
                features: [
                    "See rate, verification and status changes since you saved",
                    "Compare four listings across 14 axes",
                    "Suggestions ranked on fit, not on who paid for a boost",
                ],
                ctaLabel: "Compare Premium",
                href: "/premium",
            })}`),
        );
    }

    // Compare mode: fully server-rendered so the back button works and the URL
    // is shareable.
    if (model.state === "compare") {
        return res.send(
            shell(`
            <header class="sl-head">
                <h1 class="sl-head-title">Compare</h1>
            </header>
            ${renderCompare(model.matrix)}`),
        );
    }

    if (model.state === "empty") {
        return res.send(
            shell(`
            <header class="sl-head">
                <h1 class="sl-head-title">Shortlist</h1>
                <p class="sl-head-deck">Nothing saved yet. Save a listing from the marketplace and this page starts tracking what changes on it.</p>
                <div class="sl-head-actions"><a class="apply-button" href="/marketplace">Browse marketplace</a></div>
            </header>`),
        );
    }

    const { entries, changes, lens, market, suggestions, requestedIds } = model;
    const deck = renderDeck(entries, changes);
    const selected = new Set(requestedIds);

    const body = `
    <header class="sl-head">
        <h1 class="sl-head-title">Shortlist</h1>
        <p class="sl-head-deck">${escapeHtml(deck)}</p>
        <div class="sl-head-actions"><a class="ghost-button" href="/marketplace">Browse marketplace</a></div>
    </header>
    ${renderLens(lens, market)}
    ${renderChanges(changes)}
    <section class="sl-saved" aria-label="Saved listings">
        <div class="marketplace-grid sl-grid">
            ${entries
                .filter((entry) => !entry.passedAt)
                .map((entry) => renderEntry(entry, selected))
                .join("")}
        </div>
        ${renderDock(requestedIds)}
    </section>
    ${renderSuggestions(suggestions, lens)}
    ${renderPassed(entries)}
    <script defer src="/ux/shortlist.js?v=${SHORTLIST_ASSET_VERSION}"></script>`;

    return res.send(shell(body));
}
