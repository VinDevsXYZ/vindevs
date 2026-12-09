import type { Request, Response } from "express";
import { escapeHtml } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/workspaces/knowledge";
import { renderWorkspaceOs, WORKSPACES_ASSET_VERSION } from "./_shell";

const kwToken = (key: string) => `var(--kw-c-${key})`;

const ICONS = {
    search:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
    rotate:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v5h-5"/></svg>',
    reset:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V4h3M21 7V4h-3M3 17v3h3M21 17v3h-3"/><circle cx="12" cy="12" r="3.2"/></svg>',
    play: '<svg class="kw-ico-play" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg class="kw-ico-pause" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>',
};

const fmtDate = (iso: string | null): string => {
    if (!iso) return "";
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return "";
    return new Date(t).toLocaleDateString("en-US", {
        day: "numeric",
        month: "short",
        year: "numeric",
    });
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { graph, workspaces, types, stats, nodeCount, edgeCount, fallbackNodes } } = result.envelope;

    // Filter chips, only for types that actually have data (honest + usable).
    const filterChips = types.filter((t) => (stats[t.key] ?? 0) > 0)
        .map(
            (t) => `
            <button class="kw-filter" type="button" data-kw-filter="${t.key}" aria-pressed="true" style="--c:${kwToken(t.key)}" aria-label="${escapeHtml(t.label)}" data-vd-tip="${escapeHtml(t.label)}" data-vd-tip-pos="bottom">
                <span class="kw-filter__dot"></span>
                <span class="kw-filter__t">${escapeHtml(t.label)}</span>
                <span class="kw-filter__n">${stats[t.key] ?? 0}</span>
            </button>`
        )
        .join("");

    // SSR fallback (no-WebGL / no-JS): the highest-signal nodes as cards.
    const colorFor = (type: string) =>
        types.find((t) => t.key === type) ? kwToken(type) : "var(--kw-c-fallback)";
    const fallbackCards = fallbackNodes
        .map((n) => {
            const label = types.find((t) => t.key === n.type)?.label ?? n.type;
            const date = fmtDate(n.updatedAt ?? n.createdAt);
            const meta = date ? `${label} - ${date}` : label;
            const inner = `
                <span style="--c:${colorFor(n.type)}">${escapeHtml(label)}</span>
                <strong>${escapeHtml(n.label)}</strong>
                <small>${escapeHtml(n.summary || meta)}</small>`;
            return n.href
                ? `<a class="kw-fallback__card" href="${escapeHtml(n.href)}">${inner}</a>`
                : `<div class="kw-fallback__card">${inner}</div>`;
        })
        .join("");

    const legendLine = types.filter((t) => (stats[t.key] ?? 0) > 0)
        .map(
            (t) =>
                `<span><i style="background:${kwToken(t.key)}"></i>${escapeHtml(
                    t.label
                )} - ${stats[t.key] ?? 0}</span>`
        )
        .join("");

    const configJson = JSON.stringify(graph ?? { nodes: [], edges: [] })
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026");

    const main = `
        <div class="hq-head">
            <div>
                <span class="hq-head__eyebrow">Knowledge</span>
                <h1>Your knowledge world</h1>
                <p>Fly through a living 3D map of everything you own, discuss, and pay for, ${nodeCount} node${
                    nodeCount === 1 ? "" : "s"
                } across ${edgeCount} real connection${
                    edgeCount === 1 ? "" : "s"
                }. Rotate, zoom, filter by type, scrub the timeline, and click any node to trace where the knowledge came from.</p>
            </div>
        </div>
        <div class="kw" data-kw data-kw-mode="world">
            <canvas class="kw-canvas" data-kw-canvas></canvas>
            <div class="kw-labels" data-kw-labels aria-hidden="true"></div>

            <div class="kw-topbar">
                <label class="kw-search">
                    ${ICONS.search}
                    <input type="search" placeholder="Search your knowledge…" data-kw-search aria-label="Search knowledge" />
                </label>
                <div class="kw-filters" role="group" aria-label="Filter by type">
                    ${filterChips}
                </div>
            </div>

            <div class="kw-tools">
                <button class="kw-tool" type="button" data-kw-rotate aria-pressed="true" aria-label="Toggle auto-rotate" data-vd-tip="Auto-rotate" data-vd-tip-pos="left">${ICONS.rotate}</button>
                <button class="kw-tool" type="button" data-kw-reset aria-label="Reset view" data-vd-tip="Reset view" data-vd-tip-pos="left">${ICONS.reset}</button>
                <div class="kw-count" data-vd-tip="Visible nodes" data-vd-tip-pos="left"><b data-kw-count>${nodeCount}</b> nodes</div>
            </div>

            <div class="kw-timeline">
                <button class="kw-play" type="button" data-kw-play aria-pressed="false" aria-label="Play timeline" data-vd-tip="Play / pause timeline">${ICONS.play}${ICONS.pause}</button>
                <div class="kw-timeline__meta"><small>As of</small><strong data-kw-time-label>Now</strong></div>
                <input class="kw-range" type="range" min="0" max="1000" value="1000" data-kw-time aria-label="Knowledge timeline" />
            </div>

            <aside class="kw-panel" data-kw-panel hidden aria-live="polite"></aside>

            <div class="kw-loading" data-kw-loading hidden>
                <div class="kw-spinner"></div>
                <span>Entering your knowledge world…</span>
            </div>

            <div class="kw-fallback" data-kw-fallback>
                <div class="kw-fb-legend">${
                    legendLine || '<span>No knowledge mapped yet.</span>'
                }</div>
                ${
                    fallbackCards
                        ? `<div class="kw-fallback__grid">${fallbackCards}</div>`
                        : `<p style="color:var(--text-subtle);margin-top:16px">Start a workspace, write a document, or make a sale and it will appear here as a node in your knowledge world.</p>`
                }
            </div>

            <script type="application/json" data-kw-config>${configJson}</script>
        </div>
        <script defer src="/ux/knowledge-world.js?v=${WORKSPACES_ASSET_VERSION}"></script>
    `;

    return res.send(
        renderWorkspaceOs({
            activeSection: "knowledge",
            sessionUser: shell.sessionUser,
            workspaces,
            title: shell.title,
            description: shell.description,
            main,
        })
    );
}
