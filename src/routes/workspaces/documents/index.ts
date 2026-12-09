import type { Request, Response } from "express";
import { escapeHtml } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load, type WorkspaceDocumentCard } from "@/views/workspaces/documents";
import { renderWorkspaceOs, formatRelativeTime } from "../_shell";
import { DOC_WORLD_ASSET_VERSION } from "@/routes/documents/_shared";
import { DOC_WORLD_TYPES, DOC_WORLD_TYPE_MAP, docTypeLabel } from "./_types";

/** Document Worlds home, "the desk". No blank-page starts: the type
 *  constellation is both the create flow and the empty state. Everything
 *  renders without JS; doc-world.js layers on quick capture + palette. */

const jsonForScript = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026");

const docHref = (id: string) =>
    `/workspaces/documents/${encodeURIComponent(id)}`;

// Emit a <time datetime="ISO"> carrying the pre-formatted relative text as
// content so the no-JS view reads naturally and doc-world.js can live-update
// it via querySelectorAll("time[datetime]").
const timeTag = (updatedAt: Date | string, className: string) => {
    const iso = new Date(updatedAt).toISOString();
    return `<time class="${className}" datetime="${escapeHtml(iso)}">${escapeHtml(
        formatRelativeTime(updatedAt)
    )}</time>`;
};

const railItem = (doc: WorkspaceDocumentCard, hint?: string) => `
    <a class="dw-rail__item" href="${escapeHtml(docHref(doc.id))}">
        <span class="dw-rail__icon">${escapeHtml(doc.icon || "📄")}</span>
        <span class="dw-rail__meta">
            <strong>${escapeHtml(doc.title)}</strong>
            ${
                hint != null
                    ? `<small>${escapeHtml(hint)}</small>`
                    : timeTag(doc.updatedAt, "dw-rail__time")
            }
        </span>
    </a>`;

const rail = (label: string, items: string[]) =>
    items.length
        ? `<section class="dw-rail" aria-label="${escapeHtml(label)}">
            <h2 class="dw-rail__label">${escapeHtml(label)}</h2>
            ${items.join("")}
        </section>`
        : "";

const card = (doc: WorkspaceDocumentCard, pinned: boolean) => {
    const atmosphere = doc.atmosphere ?? null;
    // Type icon is a trusted static inline SVG (from the type registry); it is
    // faint and decorative, so it carries aria-hidden and is injected raw.
    const type = doc.docType ? DOC_WORLD_TYPE_MAP.get(doc.docType) : undefined;
    const watermark = type
        ? `<span class="dw-card__watermark" aria-hidden="true">${type.icon}</span>`
        : "";
    return `
    <a class="dw-card${pinned ? " dw-card--pinned" : ""}" href="${escapeHtml(docHref(doc.id))}"${
        atmosphere ? ` data-atmosphere="${escapeHtml(atmosphere)}"` : ""
    }>
        <span class="dw-card__top">
            <span class="dw-card__icon">${escapeHtml(doc.icon || "📄")}</span>
            <span class="dw-card__dot" aria-hidden="true"></span>
        </span>
        <strong class="dw-card__title">${escapeHtml(doc.title)}</strong>
        <span class="dw-card__summary">${escapeHtml(doc.summary || "Nothing written yet.")}</span>
        ${timeTag(doc.updatedAt, "dw-card__time")}
        ${watermark}
    </a>`;
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data } = result.envelope;
    const { workspaces, pinned, drafts, recent, groups, sharedDocs, homeConfig, csrfToken, documentCount } = data;

    const constellation = `
        <div class="dw-constellation" role="list">
            ${DOC_WORLD_TYPES.map(
                (t) => `
            <a class="dw-type" role="listitem" href="/workspaces/documents/new?type=${encodeURIComponent(t.key)}" data-type="${escapeHtml(t.key)}">
                <span class="dw-type__icon">${t.icon}</span>
                <span class="dw-type__name">${escapeHtml(t.label)}</span>
                <span class="dw-type__tag">${escapeHtml(t.tagline)}</span>
            </a>`
            ).join("")}
        </div>`;

    const shelf = groups
        .map(({ key, list }) => ({
            key,
            label: key === "note" ? "Notes" : docTypeLabel(key),
            list,
        }))
        .map(
            (group) => `
        <section class="dw-shelf__row" aria-label="${escapeHtml(group.label)}">
            <h2 class="dw-shelf__label">${escapeHtml(group.label)}<span class="dw-shelf__count">${group.list.length}</span></h2>
            <div class="dw-shelf__cards">
                ${group.list.map((d) => card(d, Boolean(d.pinnedAt))).join("")}
            </div>
        </section>`
        )
        .join("");

    // Living Documents: specs other people shared into workspaces the
    // viewer belongs to. Quiet band, absent entirely when nothing is
    // shared, so solo users see zero change.
    const STATUS_LABELS: Record<string, string> = {
        draft: "Draft",
        in_review: "In review",
        approved: "Approved",
        deprecated: "Deprecated",
        archived: "Archived",
    };
    const sharedBand = sharedDocs.length
        ? `
            <section class="dw-shared" aria-label="Shared with you">
                <h2 class="dw-shelf__label">Shared with you<span class="dw-shelf__count">${sharedDocs.length}</span></h2>
                <div class="dw-shelf__cards">
                    ${sharedDocs
                        .map(
                            (d) => `
                    <a class="dw-card dw-card--shared" href="/workspaces/documents/${encodeURIComponent(d.id)}">
                        <span class="dw-card__icon">${escapeHtml(d.icon || "📄")}</span>
                        <strong class="dw-card__title">${escapeHtml(d.title)}</strong>
                        <span class="dw-card__summary">${escapeHtml(d.workspaceTitle)}${
                            d.status
                                ? ` - ${escapeHtml(STATUS_LABELS[d.status] ?? d.status)}`
                                : ""
                        }</span>
                        ${timeTag(d.updatedAt, "dw-card__time")}
                    </a>`
                        )
                        .join("")}
                </div>
            </section>`
        : "";

    const main = `
        <link rel="stylesheet" href="/ux/doc-world.css?v=${DOC_WORLD_ASSET_VERSION}" />
        <div class="dw-home" data-dw-home>
            <header class="dw-home__hero">
                <div class="dw-home__intro">
                    <span class="dw-home__eyebrow">Documents</span>
                    <h1>What are you thinking?</h1>
                    <p>Pick the shape of the thought. The document builds itself around it.</p>
                </div>
                <form class="dw-quick" data-dw-quick action="/workspaces/documents/new" method="get">
                    <input type="hidden" name="type" value="journal" />
                    <input class="dw-quick__input" type="text" name="qn" maxlength="240" placeholder="Quick note. Press Enter to capture." autocomplete="off" />
                    <button class="dw-quick__btn" type="submit">Capture</button>
                </form>
            </header>
            ${constellation}
            ${sharedBand}
            ${
                documentCount
                    ? `
            <div class="dw-home__body">
                <aside class="dw-home__rails">
                    ${rail("Pinned", pinned.map((d) => railItem(d)))}
                    ${rail("Recent", recent.map((d) => railItem(d)))}
                    ${rail("Drafts", drafts.slice(0, 6).map((d) => railItem(d, "Not started")))}
                </aside>
                <div class="dw-shelf">${shelf}</div>
            </div>`
                    : `
            <p class="dw-home__empty">No documents yet. Every type above opens a world that is already set up, so you never start from an empty page.</p>`
            }
            <script type="application/json" data-dw-home-config>${jsonForScript(homeConfig)}</script>
        </div>
        <script defer src="/ux/doc-world.js?v=${DOC_WORLD_ASSET_VERSION}"></script>
    `;

    return res.send(
        renderWorkspaceOs({
            activeSection: "documents",
            sessionUser: shell.sessionUser,
            workspaces,
            title: shell.title,
            description: shell.description,
            main,
            csrfToken,
        })
    );
}
