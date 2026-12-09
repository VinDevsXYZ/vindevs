import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadOrgKnowledge } from "@/views/organizations/[slug]/knowledge";
import { escapeHtml } from "@/utils/render";
import {
    buildOrgKnowledgeGraph,
    type KgNode,
    type KgNodeType,
} from "@/services/KnowledgeGraphService";
import { FEATURE_UPGRADE_COPY } from "@/services/OrganizationService";
import { renderOrgHq, kindLabel, ORG_ICONS } from "../_shell";
import { orgPageHead, orgSection } from "../_ui";
import { WORKSPACES_ASSET_VERSION } from "../../workspaces/_shell";
import { respondOrgNonView } from "../_context";

/* The types this surface knows how to draw, in ring order.
 *
 * There is NO colour here on purpose. The categorical palette is defined once,
 * as the --kw-c-<key> tokens scoped to .kw in public/ux/workspaces.css, and
 * both this template and the renderer consume the token. Every type is always
 * shown as colour + icon + text label, never colour alone. Icons are the org
 * rail's own icons, so the map and the navigation agree on what a thing is. */
/* EXACTLY the types buildOrgKnowledgeGraph can emit, minus the `you` hub.
 * This list drives the filter popover, the legend, the detail stat grid AND the
 * empty-state "what will appear here" copy, so any key here that the builder
 * cannot produce becomes a permanently-zero row, and on a new org it becomes a
 * promise that never comes true. `organization` and `payment` were listed and
 * are never emitted; they are deliberately absent. If the builder learns a new
 * type, add it here in the same commit. */
const KG_TYPES: Array<{ key: KgNodeType; label: string; icon: string }> = [
    { key: "project", label: "Projects", icon: ORG_ICONS.projects },
    { key: "workspace", label: "Workspaces", icon: ORG_ICONS.workspaces },
    { key: "person", label: "Collaborators", icon: ORG_ICONS.members },
    { key: "document", label: "Documents", icon: ORG_ICONS.documents },
    { key: "task", label: "Tasks", icon: ORG_ICONS.boards },
    { key: "asset", label: "Assets", icon: ORG_ICONS.assets },
    { key: "listing", label: "Listings", icon: ORG_ICONS.listings },
    { key: "skill", label: "Skills", icon: ORG_ICONS.portfolio },
];

const ICONS = {
    search:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
    filter:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
    refresh:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v5h-5"/></svg>',
    fit:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8V4h4M21 8V4h-4M3 16v4h4M21 16v4h-4"/><rect x="8.5" y="8.5" width="7" height="7" rx="1.5"/></svg>',
    solidKey:
        '<svg viewBox="0 0 26 8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    dashedKey:
        '<svg viewBox="0 0 26 8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="5 5"/></svg>',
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

const token = (key: string) => `var(--kw-c-${key})`;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/organizations/[slug]/knowledge.ts.
    const result = await loadOrgKnowledge(buildViewContext(req));
    if (result.kind !== "view") {
        respondOrgNonView(result, req, res);
        return;
    }
    const {
        org: orgChrome,
        state,
        graph,
        canSeePlans,
    } = result.envelope.data;
    const { org, csrf, isArchived } = orgChrome;
    const sessionUser = result.envelope.shell.sessionUser;

    const send = (main: string) =>
        res.send(
            renderOrgHq({
                org,
                activeSection: "knowledge",
                sessionUser,
                title: `Knowledge - ${org.name}`,
                main,
                csrfToken: csrf,
            }),
        );

    const head = orgPageHead({
        eyebrow: `${kindLabel(org.kind)} - ${org.name}`,
        title: "Organization knowledge",
    });

    /* ------------------------------------------------------------- locked */
    // The rail links this section for everyone, so a 404 here would read as a
    // broken page rather than a plan boundary. Say which plan holds it, and,
    // for the people who can act on that, where to go.
    if (state === "locked") {
        return send(
            `${head}${orgSection({
                title: "Knowledge graph",
                icon: "knowledge",
                body: `<div class="org-note${isArchived ? "" : " org-note--warn"}">
                    <p style="margin:0">${escapeHtml(
                        isArchived
                            ? "This organization is archived, so its knowledge graph is switched off. Restoring the organization brings it back."
                            : FEATURE_UPGRADE_COPY["knowledge.graph"],
                    )}</p>
                    <p style="margin:8px 0 0">${escapeHtml(
                        isArchived
                            ? "Nothing was deleted, every workspace, document and listing it maps is still here."
                            : "It maps the org's projects, workspaces, documents, people, listings, assets and skills, and how they connect. Your work is unaffected while it is off.",
                    )}</p>
                    ${
                        canSeePlans
                            ? `<p style="margin:8px 0 0"><a class="org-btn" href="/organizations/${escapeHtml(org.slug)}/billing">See plans</a></p>`
                            : ""
                    }
                </div>`,
            })}`,
        );
    }

    /* -------------------------------------------------------------- error */
    if (!graph) {
        return send(
            `${head}${orgSection({
                title: "Knowledge graph",
                icon: "knowledge",
                body: `<div class="org-note org-note--warn">
                    <p style="margin:0">The knowledge graph could not be built just now. Nothing is missing from the organization, only this view failed.</p>
                    <p style="margin:8px 0 0"><a class="org-btn" href="/organizations/${escapeHtml(org.slug)}/knowledge">Try again</a></p>
                </div>`,
            })}`,
        );
    }

    /* ------------------------------------------------------------ payload */
    const stats = graph.stats ?? {};
    const entities = graph.nodes.filter((n) => n.type !== "you");
    const nodeCount = entities.length;
    const edgeCount = graph.edges.length;
    const countOf = (key: KgNodeType) => stats[key] ?? 0;
    const populated = KG_TYPES.filter((t) => countOf(t.key) > 0);

    /* Type focus <select>: only types that genuinely hold something. */
    const typeOptions = [
        `<option value="">All types</option>`,
        ...populated.map(
            (t) =>
                `<option value="${escapeHtml(t.key)}">${escapeHtml(t.label)} - ${countOf(t.key)}</option>`,
        ),
    ].join("");

    /* Filters popover: EVERY supported type, so a zero is stated rather than
     * silently missing. Empty types are disabled, there is nothing to hide. */
    const typeChecks = KG_TYPES.map((t) => {
        const n = countOf(t.key);
        return `<label class="kw-check${n ? "" : " is-empty"}" style="--c:${token(t.key)}">
            <input type="checkbox" data-kw-toggle="${escapeHtml(t.key)}" checked${n ? "" : " disabled"} />
            <i aria-hidden="true"></i>
            <span>${escapeHtml(t.label)}</span>
            <b>${n}</b>
        </label>`;
    }).join("");

    /* Legend: the type key (colour + icon + label + count) and the edge-style
     * key. Edge meaning is stroke style, never hue. */
    const legendTypes = KG_TYPES.map((t) => {
        const n = countOf(t.key);
        return `<span class="kw-legend__item${n ? "" : " is-empty"}" style="--c:${token(t.key)}">
            <i aria-hidden="true"></i>${t.icon}${escapeHtml(t.label)} <b>${n}</b>
        </span>`;
    }).join("");

    /* SSR / no-JS fallback: the highest-signal records as real cards. */
    const fallbackNodes: KgNode[] = entities
        .slice()
        .sort(
            (a, b) =>
                b.size - a.size ||
                Date.parse(b.updatedAt ?? b.createdAt ?? "0") -
                    Date.parse(a.updatedAt ?? a.createdAt ?? "0"),
        )
        .slice(0, 12);
    const fallbackCards = fallbackNodes
        .map((n) => {
            const label =
                KG_TYPES.find((t) => t.key === n.type)?.label ?? String(n.type);
            const date = fmtDate(n.updatedAt ?? n.createdAt);
            const meta = date ? `${label} - ${date}` : label;
            const inner = `
                <span style="--c:${token(n.type)}">${escapeHtml(label)}</span>
                <strong>${escapeHtml(n.label)}</strong>
                <small>${escapeHtml(n.summary || meta)}</small>`;
            return n.href
                ? `<a class="kw-fallback__card" href="${escapeHtml(n.href)}">${inner}</a>`
                : `<div class="kw-fallback__card">${inner}</div>`;
        })
        .join("");

    /* What WOULD appear, for the empty state. Real type names, no promises. */
    const wouldAppear = KG_TYPES.map(
        (t) =>
            `<li style="--c:${token(t.key)}"><i aria-hidden="true"></i>${escapeHtml(t.label)}</li>`,
    ).join("");

    const configJson = JSON.stringify(graph)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026");

    const summaryLine = nodeCount
        ? `${nodeCount} record${nodeCount === 1 ? "" : "s"} across ${populated.length} type${
              populated.length === 1 ? "" : "s"
          } and ${edgeCount} connection${edgeCount === 1 ? "" : "s"}. Open a type to see what is inside it, then select anything to read where it came from.`
        : `Nothing is mapped under ${org.name} yet. As soon as the organization owns a project, workspace, document, listing, asset or member, it appears here and you can trace how it connects.`;

    const main = `
        <div class="hq-head">
            <div>
                <span class="hq-head__eyebrow">${escapeHtml(kindLabel(org.kind))} - ${escapeHtml(org.name)}</span>
                <h1>Organization knowledge</h1>
                <p>${escapeHtml(summaryLine)}</p>
            </div>
        </div>
        <section class="kw kw--radial" data-kw data-kw-mode="radial" aria-label="Organization knowledge map">
            <div class="kw-bar">
                <label class="kw-input">${ICONS.search}
                    <input type="search" data-kw-search placeholder="Search this organization…" aria-label="Search the knowledge map" />
                </label>
                <label class="kw-select">
                    <select data-kw-type aria-label="Focus one type">${typeOptions}</select>
                </label>
                <div class="kw-pop">
                    <button type="button" class="kw-chipbtn" data-kw-filters aria-expanded="false" aria-controls="kw-filter-pop">
                        ${ICONS.filter}<span>Filters</span><span class="kw-pill" data-kw-filter-count hidden>0</span>
                    </button>
                    <div class="kw-pop__panel" id="kw-filter-pop" data-kw-filter-pop hidden>
                        <p class="kw-pop__legendtitle">Types</p>
                        <fieldset class="kw-pop__set">${typeChecks}</fieldset>
                        <p class="kw-pop__legendtitle">Links</p>
                        <fieldset class="kw-pop__set">
                            <label class="kw-check">
                                <input type="checkbox" data-kw-show-related checked />
                                <span>Show related (dashed) links</span>
                            </label>
                        </fieldset>
                        <button type="button" class="kw-chipbtn" data-kw-filter-reset>Reset filters</button>
                    </div>
                </div>
                <div class="kw-bar__spacer"></div>
                <div class="kw-bar__end u-row-8-2">
                    <button type="button" class="kw-icon" data-kw-refresh aria-label="Refresh from the server" data-vd-tip="Refresh" data-vd-tip-pos="bottom">${ICONS.refresh}</button>
                    <button type="button" class="kw-icon" data-kw-fit aria-label="Fit the map to view" data-vd-tip="Fit to view" data-vd-tip-pos="bottom">${ICONS.fit}</button>
                    <p class="kw-total"><b data-kw-count>${nodeCount}</b> nodes</p>
                </div>
            </div>

            <div class="kw-body">
                <div class="kw-viewport">
                    <!-- role="group", NOT role="img": the marks inside are
                         focusable buttons and img would prune them from the
                         accessibility tree. -->
                    <svg class="kw-svg" data-kw-graph viewBox="0 0 700 460" preserveAspectRatio="xMidYMid meet" role="group" aria-label="Radial map of everything ${escapeHtml(org.name)} owns"></svg>
                    <div class="kw-state"${nodeCount ? " hidden" : ""} data-kw-state data-kw-state-kind="empty">
                        <div class="kw-state__card">
                            <div data-kw-state-for="empty">
                                <h3>Nothing mapped yet</h3>
                                <p>This map draws what the organization actually owns. Start a project, open a workspace, write a document, publish a listing or invite someone, and it appears here.</p>
                                <ul>${wouldAppear}</ul>
                            </div>
                            <div data-kw-state-for="nomatch">
                                <h3>No matches</h3>
                                <p>Nothing in this organization matches the current search and filters. Clear them to see the whole map again.</p>
                            </div>
                            <div data-kw-state-for="error">
                                <h3>Map unavailable</h3>
                                <p data-kw-state-copy>The knowledge map could not be drawn. Nothing is missing from the organization, only this view failed.</p>
                            </div>
                            <div data-kw-state-for="loading">
                                <h3>Building the map</h3>
                                <p>Laying out what this organization owns.</p>
                            </div>
                        </div>
                    </div>
                    <div class="kw-fallback" data-kw-fallback>
                        ${
                            fallbackCards
                                ? `<div class="kw-fb-legend">${legendTypes}</div><div class="kw-fallback__grid">${fallbackCards}</div>`
                                : `<p style="color:var(--text-subtle);margin:0">Nothing is mapped under this organization yet.</p>`
                        }
                    </div>
                </div>
                <aside class="kw-detail" data-kw-detail aria-live="polite" aria-label="Selected item"></aside>
            </div>

            <footer class="kw-legend">
                ${legendTypes}
                <span class="kw-legend__rule" aria-hidden="true"></span>
                <span class="kw-legend__key">${ICONS.solidKey}Direct</span>
                <span class="kw-legend__key">${ICONS.dashedKey}Related</span>
            </footer>

            <script type="application/json" data-kw-config>${configJson}</script>
        </section>
        <script defer src="/ux/knowledge-world.js?v=${WORKSPACES_ASSET_VERSION}"></script>`;

    return send(main);
}
