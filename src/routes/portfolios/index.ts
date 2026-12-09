import type { Request, Response } from "express";
import { renderPage } from "@utils/render";
import type { DirectoryPortfolio as PortfolioRow } from "@contracts/portfolios";
import { buildViewContext } from "@/views/_context";
import { load as loadPortfolios } from "@/views/portfolios";
import {
    MOON_PHASES,
    MOON_SCORE_MAX,
    formatMoonScore,
    formatMoonScoreOutOfFive,
} from "@/utils/moonRating";

import {
    ASSET_MARKET_VERSION,
    DISCOVERY_HUB_VERSION,
} from "@/routes/marketplace/_assetVersions";

const escapeHtml = (value: string) =>
    value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const safeJson = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

const ICONS = {
    heart: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20s-7-4.35-9.33-8.53C1.2 8.8 2.6 5.5 5.87 5.06 7.83 4.8 9.5 5.7 12 8.09c2.5-2.39 4.17-3.29 6.13-3.03 3.27.44 4.67 3.74 3.2 6.41C19 15.65 12 20 12 20Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`,
    check: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12.5l4.2 4L19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    search: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="6.4" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4.4 4.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
    spark: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.5c.7 3.9 2.6 5.8 6.5 6.5-3.9.7-5.8 2.6-6.5 6.5-.7-3.9-2.6-5.8-6.5-6.5 3.9-.7 5.8-2.6 6.5-6.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
    arrowLeft: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    arrowRight: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9.5 5.5 6.5 6.5-6.5 6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
} as const;

type DirectoryPortfolio = PortfolioRow<Date>;

const moonChip = (portfolio: DirectoryPortfolio) => {
    if (!portfolio.moonCount || portfolio.moonAverage === null) {
        return `<span class="pf-card__proof pf-card__proof--none">No deals rated yet</span>`;
    }
    const phase =
        MOON_PHASES.find(
            (entry) => entry.score === Math.round(portfolio.moonAverage ?? 0),
        ) ?? MOON_PHASES[0];
    // One rendering of the number, card and tooltip alike, they used to
    // disagree (4.5 on the card, 4.50 in the tip describing the same score).
    const score = formatMoonScore(portfolio.moonAverage);
    return `<span class="pf-card__proof" data-vd-tip="${score} out of ${MOON_SCORE_MAX} across ${portfolio.moonCount} completed protected deal${portfolio.moonCount === 1 ? "" : "s"}"><span class="pp-moon__glyph" aria-hidden="true">${phase.icon}</span>${score}<em class="pf-card__proof-count">(${portfolio.moonCount})</em></span>`;
};

/**
 * Freeform availability strings; only claim "open" when the text says so.
 * Negations win first: "Not available", "No open slots", "Books closed" and
 * similar must never get the open (emerald) treatment.
 */
const availabilityTone = (value: string | null) => {
    if (!value) return "";
    if (/\b(not|no|isn'?t|closed|unavailable|full)\b/i.test(value)) return "";
    return /open|available|accepting|taking/i.test(value) ? " is-open" : "";
};

const renderCreatorCard = (portfolio: DirectoryPortfolio) => {
    const href = `/portfolios/${encodeURIComponent(portfolio.slug)}`;
    const title = escapeHtml(portfolio.title);
    const tagline = escapeHtml(
        portfolio.tagline ??
            (portfolio.bio ? portfolio.bio.slice(0, 120) : "") ??
            "",
    );
    const chips = portfolio.focusAreas
        .slice(0, 3)
        .map((focus) => `<span class="pf-chip">${escapeHtml(focus)}</span>`)
        .join("");
    const media = portfolio.thumbnailUrl
        ? `<img src="${escapeHtml(portfolio.thumbnailUrl)}" alt="" loading="lazy" onerror="this.closest('.pf-card__media').querySelector('.pf-card__initial').style.display='flex';this.remove();" /><span class="pf-card__initial" style="display:none;">${escapeHtml((portfolio.title[0] ?? "V").toUpperCase())}</span>`
        : `<span class="pf-card__initial">${escapeHtml((portfolio.title[0] ?? "V").toUpperCase())}</span>`;
    const styled = portfolio.decorationAccent
        ? ` pf-card--styled" style="--decoration-accent:${escapeHtml(portfolio.decorationAccent)}`
        : "";
    const availability = portfolio.availability
        ? `<span class="pf-card__avail${availabilityTone(portfolio.availability)}">${escapeHtml(portfolio.availability)}</span>`
        : `<span class="pf-card__avail">Ask about availability</span>`;
    const rate = portfolio.rateCard
        ? `<strong>${escapeHtml(portfolio.rateCard)}</strong>`
        : `<strong>Ask for pricing</strong>`;
    const searchIndex = escapeHtml(
        [
            portfolio.title,
            portfolio.tagline ?? "",
            portfolio.focusAreas.join(" "),
            portfolio.primaryTools.join(" "),
            portfolio.availability ?? "",
            portfolio.rateCard ?? "",
        ]
            .join(" ")
            .toLowerCase(),
    );

    return `<article class="pf-card${styled}" data-pf-card data-tags="${searchIndex}" data-focus-list="${escapeHtml(portfolio.focusAreas.join("|").toLowerCase())}">
        <a class="pf-card__media" href="${href}" tabindex="-1" aria-hidden="true">${media}
            ${portfolio.moonCount ? `<span class="pf-card__badges"><span class="am-badge am-badge--pick">Proven in deals</span></span>` : ""}
        </a>
        <button type="button" class="am-iconbtn pf-card__like${portfolio.liked ? " is-on" : ""}" data-pf-like data-id="${escapeHtml(portfolio.id)}" aria-pressed="${portfolio.liked ? "true" : "false"}" aria-label="Like ${title}">${ICONS.heart}</button>
        <div class="pf-card__body">
            <div class="pf-card__scan">
                ${moonChip(portfolio)}
                <span class="pf-card__likes" data-pf-likes="${escapeHtml(portfolio.id)}">${ICONS.heart}${portfolio.likes}</span>
            </div>
            <a class="pf-card__title" href="${href}">${title}</a>
            <p class="pf-card__tagline">${tagline || "No tagline yet."}</p>
            ${chips ? `<div class="pf-card__chips">${chips}</div>` : ""}
            <div class="pf-card__meta">
                ${availability}
                ${rate}
            </div>
        </div>
    </article>`;
};

const renderCreatorRail = (options: {
    key: string;
    title: string;
    subtitle: string;
    portfolios: DirectoryPortfolio[];
}) => {
    if (options.portfolios.length < 3) return "";
    return `<section class="am-shelf" data-shelf="${escapeHtml(options.key)}">
        <header class="am-shelf__head">
            <div>
                <h2>${escapeHtml(options.title)}</h2>
                <p>${escapeHtml(options.subtitle)}</p>
            </div>
            <div class="am-shelf__tools">
                <button type="button" class="am-paddle" data-rail-prev aria-label="Scroll ${escapeHtml(options.title)} back" disabled>${ICONS.arrowLeft}</button>
                <button type="button" class="am-paddle" data-rail-next aria-label="Scroll ${escapeHtml(options.title)} forward">${ICONS.arrowRight}</button>
            </div>
        </header>
        <div class="am-rail" data-rail role="list" aria-label="${escapeHtml(options.title)}">
            ${options.portfolios.slice(0, 10).map(renderCreatorCard).join("")}
        </div>
    </section>`;
};

const renderSpotlight = (portfolio: DirectoryPortfolio) => {
    const href = `/portfolios/${encodeURIComponent(portfolio.slug)}`;
    const media = portfolio.thumbnailUrl
        ? `<img src="${escapeHtml(portfolio.thumbnailUrl)}" alt="${escapeHtml(portfolio.title)}" onerror="this.closest('.am-feature').classList.add('am-feature--noimg');" />`
        : `<span class="pf-card__initial" style="position:static;display:flex;width:100%;height:100%;">${escapeHtml((portfolio.title[0] ?? "V").toUpperCase())}</span>`;
    const backdrop = portfolio.thumbnailUrl
        ? `<div class="am-feature__backdrop" style="background-image:url('${escapeHtml(portfolio.thumbnailUrl)}')"></div>`
        : `<div class="am-feature__backdrop" style="background:oklch(20% 0.03 258)"></div>`;
    const chips = portfolio.focusAreas
        .slice(0, 4)
        .map((focus) => `<span class="pf-chip">${escapeHtml(focus)}</span>`)
        .join("");
    // Proof means deal-backed evidence only. Every listed portfolio passed
    // staff review, so "Staff approved" says nothing about quality here.
    const proof = [
        portfolio.moonCount
            ? `<span>${formatMoonScoreOutOfFive(portfolio.moonAverage ?? 0)} across ${portfolio.moonCount} protected deal${portfolio.moonCount === 1 ? "" : "s"}</span>`
            : "",
        portfolio.likes ? `<span>${portfolio.likes} likes</span>` : "",
    ]
        .filter(Boolean)
        .join("");

    return `<section class="am-feature" aria-label="Featured creator">
        ${backdrop}
        <a class="am-feature__media" href="${href}">${media}</a>
        <div class="am-feature__info">
            <span class="am-feature__eyebrow">${ICONS.spark}Creator spotlight</span>
            <h2><a href="${href}">${escapeHtml(portfolio.title)}</a></h2>
            <p>${escapeHtml(portfolio.tagline ?? portfolio.bio?.slice(0, 160) ?? "A staff-approved VinDevs portfolio.")}</p>
            <div class="am-feature__proof">${proof}</div>
            ${chips ? `<div class="pf-spot__chips">${chips}</div>` : ""}
            <div class="am-feature__cta">
                <a class="apply-button" href="${href}">View portfolio</a>
                <button type="button" class="am-iconbtn${portfolio.liked ? " is-on" : ""}" data-pf-like data-id="${escapeHtml(portfolio.id)}" aria-pressed="${portfolio.liked ? "true" : "false"}" aria-label="Like ${escapeHtml(portfolio.title)}" style="width:42px;height:42px;">${ICONS.heart}</button>
            </div>
        </div>
    </section>`;
};

export async function GET(req: Request, res: Response) {
    const result = await loadPortfolios(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data: { portfolios, topFocusAreas } } = result.envelope;
    const signedIn = Boolean(shell.sessionUser);

    // ---- discovery composition -------------------------------------
    const byMoon = [...portfolios]
        .filter((entry) => entry.moonCount > 0)
        .sort(
            (a, b) =>
                (b.moonAverage ?? 0) - (a.moonAverage ?? 0) ||
                b.moonCount - a.moonCount,
        );
    const byLikes = [...portfolios]
        .filter((entry) => entry.likes > 0)
        .sort((a, b) => b.likes - a.likes);
    const spotlight = byMoon[0] ?? byLikes[0] ?? portfolios[0] ?? null;

    const shown = new Set<string>(spotlight ? [spotlight.id] : []);
    const rails: string[] = [];
    /**
     * Curated rails only earn their space when the grid below does NOT already
     * show everything. Under this many creators, "All creators" lists the whole
     * directory, so a "New showcases" rail is the same cards in the same order
     * one screen higher, the page looks composed but says nothing twice.
     */
    const RAIL_MIN_DIRECTORY = 12;
    const railsWorthShowing = portfolios.length > RAIL_MIN_DIRECTORY;
    const pushRail = (options: {
        key: string;
        title: string;
        subtitle: string;
        portfolios: DirectoryPortfolio[];
    }) => {
        if (!railsWorthShowing) return;
        const pool = options.portfolios.filter(Boolean).slice(0, 10);
        if (pool.length < 3) return;
        const fresh = pool.filter((entry) => !shown.has(entry.id));
        if (fresh.length < Math.ceil(pool.length * 0.35)) return;
        rails.push(renderCreatorRail({ ...options, portfolios: pool }));
        pool.forEach((entry) => shown.add(entry.id));
    };

    pushRail({
        key: "proven",
        title: "Proven in protected deals",
        subtitle: "Moon ratings come only from finished deals where the payment was held in escrow.",
        portfolios: byMoon,
    });
    pushRail({
        key: "liked",
        title: "Community favorites",
        subtitle: "The portfolios with the most likes.",
        portfolios: byLikes,
    });
    pushRail({
        key: "new",
        title: "Recently published",
        subtitle: "Fresh from staff review.",
        portfolios: portfolios,
    });
    const focusShelves = topFocusAreas
        .map((focus) => ({
            focus,
            pool: portfolios.filter((entry) =>
                entry.focusAreas.some(
                    (area) => area.toLowerCase() === focus.toLowerCase(),
                ),
            ),
        }))
        .filter((entry) => entry.pool.length >= 3)
        .slice(0, 2);
    focusShelves.forEach((entry) => {
        pushRail({
            key: `focus-${entry.focus.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
            title: entry.focus,
            subtitle: `${entry.pool.length} creators with this skill.`,
            portfolios: entry.pool,
        });
    });

    const focusChips = topFocusAreas
        .map(
            (label) =>
                `<button type="button" class="am-chip" data-pf-focus="${escapeHtml(label.toLowerCase())}" aria-pressed="false">${escapeHtml(label)}</button>`,
        )
        .join("");

    const totalCreators = portfolios.length;
    const totalDeals = portfolios.reduce(
        (sum, entry) => sum + entry.moonCount,
        0,
    );

    const emptyDirectory = totalCreators === 0;
    const browseHtml = emptyDirectory
        ? `<div class="am-empty">
                ${ICONS.spark}
                <h3>No portfolios published yet</h3>
                <p>Portfolios appear here once staff approve them, and ratings appear once a creator finishes a protected deal.</p>
                <div class="am-empty__actions">
                    <a class="apply-button" href="/portfolios/create">Build your portfolio</a>
                    <a class="ghost-button" href="/marketplace">Browse marketplace</a>
                </div>
            </div>`
        : `${spotlight ? renderSpotlight(spotlight) : ""}
            ${rails.join("\n")}`;

    const body = `
        <link rel="stylesheet" href="/ux/asset-market.css?v=${ASSET_MARKET_VERSION}" />
        <link rel="stylesheet" href="/ux/discovery-hub.css?v=${DISCOVERY_HUB_VERSION}" />
        <div class="am-page" id="pf-page">
            <header class="am-masthead">
                <div class="am-masthead__row">
                    <div class="am-masthead__title">
                        <h1>Creators</h1>
                        <p>Staff-approved portfolios with proof you can check: ratings from completed protected deals, likes from other members, and whether the creator is taking work.</p>
                    </div>
                    <div class="am-masthead__actions u-row-10">
                        <a class="ghost-button" href="/portfolios/terms">Terms</a>
                        <a class="apply-button" href="/portfolios/create">Build your portfolio</a>
                    </div>
                </div>
                <div class="am-commandbar">
                    <div class="am-searchbox" id="pf-searchbox">
                        ${ICONS.search}
                        <input id="pf-search" type="search" autocomplete="off" spellcheck="false"
                            placeholder="Search creators, skills, tools…" aria-label="Search creators" />
                        <button type="button" class="am-searchbox__clear" id="pf-search-clear" aria-label="Clear search">×</button>
                        <span class="am-searchbox__key" aria-hidden="true">/</span>
                    </div>
                    <div class="am-suggest" id="pf-suggest" role="listbox"></div>
                </div>
                ${focusChips ? `<div class="am-filterbar" role="group" aria-label="Filter by skill">${focusChips}</div>` : ""}
            </header>

            <div class="am-browse">
                ${browseHtml}
            </div>

            ${
                emptyDirectory
                    ? ""
                    : `<section class="am-shelf" data-shelf="all">
                <header class="am-shelf__head">
                    <div>
                        <h2>All creators</h2>
                        <p><strong id="pf-count">${totalCreators}</strong> <span id="pf-count-word">creator${totalCreators === 1 ? "" : "s"}</span>${totalDeals ? ` - ${totalDeals} rated protected deal${totalDeals === 1 ? "" : "s"} between them` : ""}</p>
                    </div>
                </header>
                <div class="pf-grid" id="pf-grid">
                    ${portfolios.map(renderCreatorCard).join("")}
                </div>
                <div class="am-empty" id="pf-empty" style="display:none;">
                    ${ICONS.search}
                    <h3>No creators match</h3>
                    <p>Try a shorter search or clear the skill filter.</p>
                    <div class="am-empty__actions">
                        <button type="button" class="ghost-button" id="pf-clear-filters">Clear filters</button>
                    </div>
                </div>
            </section>`
            }
        </div>

        <div class="am-toast" id="am-toast" role="status"></div>

        <script>
            (() => {
                const SUGGEST_POOL = ${safeJson(
                    portfolios.slice(0, 60).map((entry) => ({
                        slug: entry.slug,
                        title: entry.title,
                        focus: entry.focusAreas.slice(0, 2).join(" - "),
                        tags: [
                            entry.title,
                            entry.tagline ?? "",
                            entry.focusAreas.join(" "),
                            entry.primaryTools.join(" "),
                        ]
                            .join(" ")
                            .toLowerCase(),
                    })),
                )};
                const SIGNED_IN = ${signedIn ? "true" : "false"};

                const page = document.getElementById("pf-page");
                const searchWrap = document.getElementById("pf-searchbox");
                const searchInput = document.getElementById("pf-search");
                const searchClear = document.getElementById("pf-search-clear");
                const suggest = document.getElementById("pf-suggest");
                const grid = document.getElementById("pf-grid");
                const emptyState = document.getElementById("pf-empty");
                const countEl = document.getElementById("pf-count");
                const countWord = document.getElementById("pf-count-word");
                const toastEl = document.getElementById("am-toast");
                const cards = Array.from(document.querySelectorAll("#pf-grid [data-pf-card]"));
                let activeFocus = "";

                const esc = (value) =>
                    String(value == null ? "" : value)
                        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
                        .replace(/"/g, "&quot;").replace(/'/g, "&#039;");

                let toastTimer = null;
                const toast = (message) => {
                    if (!toastEl) return;
                    toastEl.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><path d="M5 12.5l4.2 4L19 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>' + esc(message) + "</span>";
                    toastEl.classList.add("is-on");
                    clearTimeout(toastTimer);
                    toastTimer = setTimeout(() => toastEl.classList.remove("is-on"), 3000);
                };

                // ---- filtering (client-side over the SSR directory) ----
                const applyFilter = () => {
                    const query = (searchInput ? searchInput.value : "").trim().toLowerCase();
                    const searching = Boolean(query || activeFocus);
                    if (page) page.classList.toggle("is-searching", searching);
                    let visible = 0;
                    cards.forEach((card) => {
                        const tags = (card.getAttribute("data-tags") || "").toLowerCase();
                        const focusList = (card.getAttribute("data-focus-list") || "").split("|");
                        const matchesQuery = !query || tags.indexOf(query) !== -1;
                        const matchesFocus = !activeFocus || focusList.indexOf(activeFocus) !== -1;
                        const show = matchesQuery && matchesFocus;
                        card.style.display = show ? "" : "none";
                        if (show) visible += 1;
                    });
                    if (countEl) countEl.textContent = String(visible);
                    if (countWord) countWord.textContent = visible === 1 ? "creator" : "creators";
                    if (emptyState) emptyState.style.display = visible ? "none" : "flex";
                    if (searchWrap) searchWrap.classList.toggle("has-value", Boolean(query));
                };

                // ---- suggestions (local pool, no fetch needed) ----
                let suggestOpen = false;
                const closeSuggest = () => {
                    suggestOpen = false;
                    if (suggest) suggest.classList.remove("is-open");
                };
                const openSuggest = (html) => {
                    if (!suggest || !html) { closeSuggest(); return; }
                    suggest.innerHTML = html;
                    suggest.classList.add("is-open");
                    suggestOpen = true;
                };
                const buildSuggestions = (query) => {
                    const q = query.trim().toLowerCase();
                    if (q.length < 2) {
                        const chips = Array.from(document.querySelectorAll("[data-pf-focus]"))
                            .slice(0, 8)
                            .map((chip) => '<button type="button" class="am-chip" data-suggest-focus="' + esc(chip.getAttribute("data-pf-focus")) + '">' + esc(chip.textContent) + "</button>")
                            .join("");
                        return chips
                            ? '<div class="am-suggest__group"><span class="am-suggest__label">Browse by skill</span><div class="am-suggest__chips">' + chips + "</div></div>"
                            : "";
                    }
                    const hits = SUGGEST_POOL.filter((entry) => entry.tags.indexOf(q) !== -1).slice(0, 6);
                    if (!hits.length) return "";
                    return (
                        '<div class="am-suggest__group"><span class="am-suggest__label">Creators</span>' +
                        hits
                            .map(
                                (entry) =>
                                    '<a class="am-suggest__item" href="/portfolios/' + encodeURIComponent(entry.slug) + '">' +
                                    "<span><strong>" + esc(entry.title) + "</strong>" +
                                    (entry.focus ? "<small>" + esc(entry.focus) + "</small>" : "") +
                                    "</span></a>",
                            )
                            .join("") +
                        "</div>"
                    );
                };

                let searchTimer = null;
                if (searchInput) {
                    searchInput.addEventListener("input", () => {
                        clearTimeout(searchTimer);
                        searchTimer = setTimeout(() => {
                            applyFilter();
                            if (document.activeElement === searchInput) {
                                openSuggest(buildSuggestions(searchInput.value));
                            }
                        }, 160);
                    });
                    searchInput.addEventListener("focus", () => openSuggest(buildSuggestions(searchInput.value)));
                    searchInput.addEventListener("keydown", (event) => {
                        if (event.key === "Escape") {
                            if (suggestOpen) closeSuggest();
                            else if (searchInput.value) { searchInput.value = ""; applyFilter(); }
                        }
                        if (event.key === "Enter") { event.preventDefault(); closeSuggest(); applyFilter(); }
                    });
                }
                if (searchClear) {
                    searchClear.addEventListener("click", () => {
                        searchInput.value = "";
                        closeSuggest();
                        applyFilter();
                        searchInput.focus();
                    });
                }
                document.addEventListener("keydown", (event) => {
                    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
                    const active = document.activeElement;
                    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;
                    event.preventDefault();
                    if (searchInput) { searchInput.focus(); searchInput.select(); }
                });

                // ---- focus chips ----
                document.addEventListener("click", (event) => {
                    const target = event.target;
                    const focusChip = target.closest("[data-pf-focus]");
                    if (focusChip) {
                        const value = focusChip.getAttribute("data-pf-focus") || "";
                        activeFocus = activeFocus === value ? "" : value;
                        document.querySelectorAll("[data-pf-focus]").forEach((chip) => {
                            chip.setAttribute("aria-pressed", chip.getAttribute("data-pf-focus") === activeFocus ? "true" : "false");
                        });
                        applyFilter();
                        return;
                    }
                    const suggestFocus = target.closest("[data-suggest-focus]");
                    if (suggestFocus) {
                        const value = suggestFocus.getAttribute("data-suggest-focus") || "";
                        activeFocus = value;
                        document.querySelectorAll("[data-pf-focus]").forEach((chip) => {
                            chip.setAttribute("aria-pressed", chip.getAttribute("data-pf-focus") === activeFocus ? "true" : "false");
                        });
                        closeSuggest();
                        applyFilter();
                        return;
                    }
                    if (target.closest("#pf-clear-filters")) {
                        activeFocus = "";
                        if (searchInput) searchInput.value = "";
                        document.querySelectorAll("[data-pf-focus]").forEach((chip) => chip.setAttribute("aria-pressed", "false"));
                        applyFilter();
                        return;
                    }
                    if (suggestOpen && !target.closest(".am-commandbar")) closeSuggest();

                    // ---- likes (real API, toggle) ----
                    const likeBtn = target.closest("[data-pf-like]");
                    if (likeBtn) {
                        event.preventDefault();
                        if (!SIGNED_IN) { toast("Sign in to like portfolios"); return; }
                        const id = likeBtn.getAttribute("data-id");
                        if (!id || likeBtn.disabled) return;
                        likeBtn.disabled = true;
                        fetch("/api/portfolios/" + encodeURIComponent(id) + "/like", {
                            method: "POST",
                            credentials: "include",
                        })
                            .then((response) => response.json().catch(() => null).then((payload) => ({ ok: response.ok, payload })))
                            .then(({ ok, payload }) => {
                                if (!ok || !payload || payload.success === false) throw new Error((payload && payload.error) || "Unable to like right now.");
                                const liked = Boolean(payload.liked);
                                document.querySelectorAll('[data-pf-like][data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]').forEach((btn) => {
                                    btn.classList.toggle("is-on", liked);
                                    btn.setAttribute("aria-pressed", liked ? "true" : "false");
                                });
                                if (liked) {
                                    likeBtn.classList.add("just-saved");
                                    setTimeout(() => likeBtn.classList.remove("just-saved"), 360);
                                }
                                const counter = document.querySelector('[data-pf-likes="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
                                if (counter && typeof payload.likes === "number") {
                                    counter.innerHTML = counter.innerHTML.replace(/\\d+\\s*$/, String(payload.likes));
                                }
                            })
                            .catch((error) => toast((error && error.message) || "Unable to like right now."))
                            .finally(() => { likeBtn.disabled = false; });
                        return;
                    }
                });

                // ---- rails ----
                document.querySelectorAll(".am-shelf").forEach((shelf) => {
                    const rail = shelf.querySelector("[data-rail]");
                    const prev = shelf.querySelector("[data-rail-prev]");
                    const next = shelf.querySelector("[data-rail-next]");
                    if (!rail || !prev || !next) return;
                    const step = () => Math.max(rail.clientWidth * 0.85, 220);
                    const sync = () => {
                        prev.disabled = rail.scrollLeft <= 4;
                        next.disabled = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4;
                    };
                    prev.addEventListener("click", () => rail.scrollBy({ left: -step(), behavior: "smooth" }));
                    next.addEventListener("click", () => rail.scrollBy({ left: step(), behavior: "smooth" }));
                    rail.addEventListener("scroll", sync, { passive: true });
                    sync();
                });
            })();
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
