import type { Request, Response } from "express";
import { renderPage, renderHero, escapeHtml } from "@utils/render";
import { buildSessionUser, resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    listAccessibleDocuments,
    listDeletedDocumentsForUser,
    resolveDocumentCapabilities,
} from "@/services/DocumentService";
import type { DepartmentDocument } from "@/services/DocumentService";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    type StaffDepartmentKey,
} from "@/services/StaffService/definitions";
import { type StaffDepartmentSummary } from "@/services/StaffService/permissions";
import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";
import {
    DOCS_BASE_STYLES,
    DOCS_CLIENT_CORE,
    DOCS_TEMPLATE_LIBRARY,
    DOC_WORLD_STYLESHEET,
    buildPermissionOptions,
    formatDocDate,
    renderDocsMasthead,
    renderEditorToolbar,
    toScriptJson,
} from "./_shared";
import { buildViewContext } from "@/views/_context";
import { load as loadDocumentsView } from "@/views/documents";
import type {
    DocumentCard,
    DeletedDocumentRow,
    DocumentDepartmentOption,
} from "@contracts/documents";

// The access gate, the per-document capability resolution and the counts live
// in src/views/documents/index.ts.

const departmentLabelMap = new Map<string, string>(
    STAFF_DEPARTMENT_DEFINITIONS.map((dept) => [dept.key, dept.label])
);

// Staff-only layout on top of the shared Document Worlds stylesheet: shelf
// rows, sidebar rails, and the full-screen composer. Tokens only.
const libraryStyles = `
    <style>
        ${DOCS_BASE_STYLES}
        /* The staff library shares doc-world.css vocabulary; this block loads
           after it, so equal-specificity rules here win and keep the staff
           layout stable regardless of the workspace home styles. */
        .docs-app.dw-home {
            display: flex;
            flex-direction: column;
            width: 100%;
            max-width: none;
            padding: 0;
            margin: 0;
            gap: 0;
        }
        .docs-shell {
            display: flex;
            gap: 24px;
            align-items: flex-start;
            padding: 22px clamp(16px, 3vw, 32px) 56px;
            width: 100%;
            max-width: 1460px;
            margin: 0 auto;
            box-sizing: border-box;
        }
        .docs-sidebar {
            flex: 0 0 232px;
            position: sticky;
            top: 78px;
            display: flex;
            flex-direction: column;
            gap: 14px;
        }
        .docs-app .docs-side-group {
            display: flex;
            flex-direction: column;
            gap: 3px;
            padding: 10px 8px;
            border-radius: var(--ds-radius-lg);
            border: 1px solid var(--ds-border);
            background: var(--ds-canvas-raised);
        }
        .docs-side-label {
            font-size: 0.68rem;
            letter-spacing: 0.14em;
            text-transform: uppercase;
            color: var(--ds-text-muted);
            padding: 2px 10px 6px;
        }
        .docs-app .docs-side-btn {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            width: 100%;
            padding: 7px 10px;
            border-radius: var(--ds-radius-sm);
            border: 1px solid transparent;
            background: transparent;
            color: var(--ds-text-subtle);
            font-family: inherit;
            font-size: 0.85rem;
            text-align: left;
            cursor: pointer;
        }
        .docs-app .docs-side-btn:hover {
            background: var(--ds-surface-hover);
            color: var(--ds-text);
        }
        .docs-app .docs-side-btn:focus-visible {
            outline: 2px solid var(--ds-accent);
            outline-offset: 1px;
        }
        .docs-app .docs-side-btn.is-active {
            background: var(--ds-surface-selected, var(--ds-surface));
            border-color: var(--ds-border-strong);
            color: var(--ds-text);
        }
        .docs-side-count {
            font-size: 0.72rem;
            color: var(--ds-text-muted);
        }
        .docs-side-btn__lead {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            min-width: 0;
        }
        .docs-side-ico {
            display: inline-grid;
            place-items: center;
            flex: none;
            color: var(--ds-text-muted);
        }
        .docs-side-ico svg {
            width: 14px;
            height: 14px;
            display: block;
        }
        .docs-app .docs-side-btn.is-active .docs-side-ico {
            color: var(--ds-accent);
        }
        .docs-main {
            flex: 1 1 auto;
            min-width: 0;
        }
        .docs-controls {
            display: flex;
            gap: 10px;
            flex-wrap: wrap;
            align-items: center;
            margin-bottom: 18px;
        }
        .docs-search {
            flex: 1 1 240px;
            min-width: 200px;
            padding: 10px 14px;
            border-radius: var(--ds-radius-md);
            border: 1px solid var(--ds-border);
            background: var(--ds-canvas-raised);
            color: var(--ds-text);
            font-family: inherit;
            font-size: 0.9rem;
        }
        .docs-search:focus {
            outline: none;
            border-color: var(--ds-accent);
        }
        .docs-controls select {
            padding: 9px 12px;
            border-radius: var(--ds-radius-md);
            border: 1px solid var(--ds-border);
            background: var(--ds-canvas-raised);
            color: var(--ds-text);
            font-family: inherit;
            font-size: 0.86rem;
        }
        .docs-shelf {
            display: flex;
            flex-direction: column;
            gap: 28px;
        }
        .docs-app .dw-shelf__row {
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .docs-shelf__label {
            display: flex;
            align-items: baseline;
            gap: 8px;
            margin: 0;
            font-size: 0.72rem;
            font-weight: 600;
            letter-spacing: 0.14em;
            text-transform: uppercase;
            color: var(--ds-text-muted);
        }
        .docs-shelf__count {
            font-weight: 500;
            color: var(--ds-text-muted);
        }
        .docs-shelf__cards {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
            gap: 14px;
        }
        .docs-app .docs-card {
            position: relative;
            display: flex;
            flex-direction: column;
            gap: 10px;
            padding: 16px;
            border-radius: var(--ds-radius-lg);
            border: 1px solid var(--ds-border);
            background: var(--ds-canvas-raised);
            box-shadow: var(--shadow-soft);
            transition: border-color var(--motion-duration-short) var(--motion-ease-standard),
                transform var(--motion-duration-short) var(--motion-ease-standard);
        }
        .docs-app .docs-card:hover {
            border-color: var(--ds-border-strong);
            transform: translateY(-2px);
        }
        .docs-app .docs-card:focus-within {
            border-color: var(--ds-accent);
        }
        @media (min-width: 981px) {
            .docs-app .docs-card.is-pinned {
                grid-column: span 2;
            }
        }
        .docs-card__link {
            position: absolute;
            inset: 0;
            z-index: 1;
            border-radius: inherit;
        }
        .docs-card__head {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
        }
        .docs-card__icon {
            font-size: 1.1rem;
            line-height: 1;
        }
        /* Pin is a .vd-iconbtn now; this only lifts it over the card link. */
        .docs-card__pin {
            position: relative;
            z-index: 2;
            margin-left: auto;
        }
        .docs-card h3 {
            margin: 0;
            font-size: 1.05rem;
            line-height: 1.3;
            color: var(--ds-text);
        }
        .docs-card__summary {
            margin: 0;
            font-size: 0.86rem;
            line-height: 1.55;
            color: var(--ds-text-subtle);
            display: -webkit-box;
            -webkit-line-clamp: 2;
            -webkit-box-orient: vertical;
            overflow: hidden;
        }
        .docs-card__meta {
            margin-top: auto;
            font-size: 0.76rem;
            color: var(--ds-text-muted);
            display: flex;
            flex-wrap: wrap;
            gap: 6px 12px;
        }
        .docs-card__tags {
            display: flex;
            gap: 6px;
            flex-wrap: wrap;
        }
        .docs-card__tag {
            padding: 2px 8px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid var(--ds-border);
            font-size: 0.7rem;
            color: var(--ds-text-subtle);
        }
        .docs-deleted {
            display: none;
            flex-direction: column;
            gap: 10px;
        }
        .docs-deleted.is-visible {
            display: flex;
        }
        .docs-deleted-item {
            display: flex;
            align-items: center;
            gap: 12px;
            flex-wrap: wrap;
            padding: 12px 14px;
            border-radius: var(--ds-radius-md);
            border: 1px dashed color-mix(in srgb, var(--ds-danger) 40%, transparent);
            background: color-mix(in srgb, var(--ds-danger) 5%, transparent);
        }
        .docs-deleted-item strong {
            color: var(--ds-text);
        }
        .docs-deleted-item .docs-deleted-meta {
            font-size: 0.78rem;
            color: var(--ds-text-muted);
            flex: 1 1 auto;
        }
        .docs-composer {
            position: fixed;
            inset: 0;
            z-index: 60;
            display: none;
            overflow-y: auto;
            background: var(--ds-canvas);
        }
        .docs-composer.is-open {
            display: block;
        }
        .docs-composer__panel {
            max-width: 1160px;
            margin: 0 auto;
            padding: 26px clamp(16px, 4vw, 48px) 72px;
        }
        .docs-composer__head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 14px;
            margin-bottom: 22px;
            padding-bottom: 14px;
            border-bottom: 1px solid var(--ds-border);
        }
        .docs-composer__head h2 {
            margin: 0;
            font-family: var(--font-display, inherit);
            font-size: 1.3rem;
        }
        .docs-composer__layout {
            display: grid;
            grid-template-columns: minmax(190px, 0.28fr) minmax(0, 1fr);
            gap: 24px;
            align-items: start;
        }
        .docs-template-rail {
            display: grid;
            grid-template-columns: 1fr;
            gap: 8px;
        }
        .docs-app .docs-template-pick,
        .docs-composer .docs-template-pick {
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            gap: 4px;
            padding: 12px;
            border-radius: var(--ds-radius-md);
            border: 1px solid var(--ds-border);
            background: var(--ds-surface);
            color: var(--ds-text-subtle);
            font-family: inherit;
            font-size: 0.84rem;
            text-align: left;
            cursor: pointer;
            transition: border-color var(--motion-duration-short) var(--motion-ease-standard),
                transform var(--motion-duration-short) var(--motion-ease-standard);
        }
        .docs-composer .docs-template-pick:hover {
            border-color: var(--ds-border-strong);
            color: var(--ds-text);
            transform: translateY(-2px);
        }
        .docs-composer .docs-template-pick:focus-visible {
            outline: 2px solid var(--ds-accent);
            outline-offset: 2px;
        }
        .docs-composer .docs-template-pick.is-active {
            border-color: var(--ds-accent);
            color: var(--ds-text);
        }
        .docs-title-input input {
            border: 0 !important;
            border-bottom: 1px solid var(--ds-border) !important;
            border-radius: 0 !important;
            background: transparent !important;
            font-family: var(--font-display, inherit);
            font-size: clamp(1.5rem, 3vw, 2.2rem) !important;
            font-weight: 700;
            padding: 6px 0 12px !important;
        }
        .docs-import-dock {
            margin-top: 16px;
            border: 1px dashed var(--ds-border-strong);
            border-radius: var(--ds-radius-md);
            padding: 14px;
        }
        .docs-import-dock h3 {
            margin: 0 0 4px;
            font-size: 0.95rem;
        }
        .docs-import-drop {
            display: grid;
            place-items: center;
            min-height: 88px;
            margin-top: 10px;
            border-radius: var(--ds-radius-md);
            border: 1px dashed var(--ds-border-strong);
            background: var(--ds-surface);
            text-align: center;
            cursor: pointer;
            font-size: 0.85rem;
            color: var(--ds-text-subtle);
        }
        .docs-import-drop.is-dragging {
            border-color: var(--ds-accent);
            background: color-mix(in srgb, var(--ds-accent) 8%, transparent);
        }
        .docs-import-drop input[type="file"] {
            display: none;
        }
        .docs-subtle {
            font-size: 0.82rem;
            color: var(--ds-text-muted);
            margin: 4px 0 0;
        }
        @media (max-width: 980px) {
            .docs-shell {
                flex-direction: column;
            }
            .docs-sidebar {
                position: relative;
                top: auto;
                flex: 1 1 auto;
                width: 100%;
                flex-direction: row;
                flex-wrap: wrap;
                gap: 14px;
            }
            .docs-app .docs-side-group {
                flex: 1 1 200px;
            }
            .docs-composer__layout {
                grid-template-columns: 1fr;
            }
            .docs-template-rail {
                grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
            }
        }
        /* Mobile: these controls carry their own sub-16px font-size, so
           bump them past 16px to stop iOS zooming on focus. */
        @media (max-width: 760px) {
            .docs-search,
            .docs-controls select {
                font-size: 16px;
            }
        }
        @media (pointer: coarse) {
            .docs-app .docs-side-btn {
                min-height: 44px;
            }
        }
    </style>
`;

const resolveDepartmentLabel = (document: DepartmentDocument) =>
    document.departmentLabel?.trim()
        ? document.departmentLabel
        : departmentLabelMap.get(document.department) ?? document.department;

const buildLibraryCard = (document: DocumentCard) => {
    const { departmentLabel, status, confidentiality, creatorLabel, icon, canManage } = document;
    const tags = document.tags.slice(0, 4);
    return `
        <article class="docs-card dw-card${document.pinned ? " is-pinned" : ""}"
            data-doc-card
            data-doc-title="${escapeHtml(document.title.toLowerCase())}"
            data-doc-summary="${escapeHtml(document.summary.toLowerCase())}"
            data-doc-tags="${escapeHtml(document.tags.join(" ").toLowerCase())}"
            data-doc-audience="${escapeHtml(document.audience.toLowerCase())}"
            data-doc-status="${escapeHtml(String(status).toLowerCase())}"
            data-doc-confidentiality="${escapeHtml(String(confidentiality).toLowerCase())}"
            data-doc-department="${escapeHtml(document.department.toLowerCase())}"
            data-doc-pinned="${document.pinned ? "true" : "false"}">
            <a class="docs-card__link" href="/documents/${escapeHtml(document.id)}" aria-label="Open ${escapeHtml(document.title)}"></a>
            <div class="docs-card__head">
                ${icon ? `<span class="docs-card__icon" aria-hidden="true">${escapeHtml(icon)}</span>` : ""}
                <span class="docs-chip docs-chip--status-${escapeHtml(String(status).toLowerCase())}">${escapeHtml(String(status))}</span>
                <span class="docs-chip docs-chip--conf-${escapeHtml(String(confidentiality).toLowerCase())}">${escapeHtml(String(confidentiality))}</span>
                ${document.pinned ? `<span class="docs-chip docs-chip--pinned">Pinned</span>` : ""}
                ${
                    canManage
                        ? `<button type="button" class="vd-iconbtn vd-iconbtn--sm docs-card__pin${document.pinned ? " is-active" : ""}" data-doc-pin="${escapeHtml(document.id)}" data-doc-pin-state="${document.pinned ? "true" : "false"}" aria-pressed="${document.pinned ? "true" : "false"}" aria-label="${document.pinned ? "Unpin" : "Pin to library"}" data-vd-tip="${document.pinned ? "Unpin" : "Pin to library"}">${UI_ICONS.pin}</button>`
                        : ""
                }
            </div>
            <h3>${escapeHtml(document.title)}</h3>
            <p class="docs-card__summary">${escapeHtml(document.summary || "No summary yet.")}</p>
            ${
                tags.length
                    ? `<div class="docs-card__tags">${tags
                          .map((tag) => `<span class="docs-card__tag">${escapeHtml(tag)}</span>`)
                          .join("")}</div>`
                    : ""
            }
            <div class="docs-card__meta">
                <span>${escapeHtml(departmentLabel)}</span>
                <span>Updated ${escapeHtml(document.updatedAtLabel)}</span>
                <span>By ${escapeHtml(creatorLabel)}</span>
            </div>
        </article>
    `;
};

const buildDeletedRow = (document: DeletedDocumentRow) => `
    <div class="docs-deleted-item" data-deleted-row>
        <strong>${escapeHtml(document.title)}</strong>
        <span class="docs-deleted-meta">
            ${escapeHtml(document.departmentLabel)} &middot; Deleted ${escapeHtml(
                document.deletedAtLabel
            )}
        </span>
        <button type="button" class="vd-iconbtn vd-iconbtn--box" data-doc-restore="${escapeHtml(document.id)}" aria-label="Restore document" data-vd-tip="Restore document">${UI_ICONS.refresh}</button>
    </div>
`;

const buildComposer = (
    availableDepartments: DocumentDepartmentOption[]
) => {
    const departmentOptions = availableDepartments
        .map((dept) => `<option value="${dept.key}">${escapeHtml(dept.label)}</option>`)
        .join("");
    const templateOptions = Object.keys(DOCS_TEMPLATE_LIBRARY)
        .map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`)
        .join("");
    const templatePicks = Object.keys(DOCS_TEMPLATE_LIBRARY)
        .map(
            (name) =>
                `<button class="docs-template-pick dw-type" type="button" data-template-pick="${escapeHtml(name)}">${escapeHtml(name)}</button>`
        )
        .join("");
    return `
        <div class="docs-composer" id="docs-composer" role="dialog" aria-modal="true" aria-label="Create a document">
            <div class="docs-composer__panel">
                <header class="docs-composer__head">
                    <h2>New document</h2>
                    <button type="button" class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box" data-composer-close aria-label="Close composer" data-vd-tip="Close" data-vd-tip-pos="left">${UI_ICONS.close}</button>
                </header>
                <div class="docs-composer__layout">
                    <aside>
                        <span class="docs-side-label">Start from a template</span>
                        <div class="docs-template-rail">${templatePicks}</div>
                    </aside>
                    <form id="document-create-form">
                        <label class="docs-field docs-title-input">
                            <span>Title</span>
                            <input type="text" name="title" placeholder="Untitled document" required />
                        </label>
                        <div class="docs-form-grid" style="margin-top:14px;">
                            <label class="docs-field">
                                Department
                                <select name="department" required data-select-panel>${departmentOptions}</select>
                            </label>
                            <label class="docs-field">
                                Department label (optional)
                                <input type="text" name="departmentLabel" placeholder="Admissions - Evaluations" />
                            </label>
                            <label class="docs-field">
                                Status
                                <select name="status" data-select-panel>
                                    <option value="Draft">Draft</option>
                                    <option value="Active" selected>Active</option>
                                    <option value="Archived">Archived</option>
                                </select>
                            </label>
                            <label class="docs-field">
                                Confidentiality
                                <select name="confidentiality" data-select-panel>
                                    <option value="Internal" selected>Internal</option>
                                    <option value="Restricted">Restricted</option>
                                    <option value="Public">Public</option>
                                </select>
                            </label>
                            <label class="docs-field">
                                Audience
                                <input type="text" name="audience" placeholder="All staff / Admissions team" />
                            </label>
                            <label class="docs-field">
                                Tags
                                <input type="text" name="tags" placeholder="Onboarding, SOP, Checklist" />
                            </label>
                            <label class="docs-field">
                                Icon (emoji, optional)
                                <input type="text" name="icon" maxlength="4" placeholder="&#128218;" />
                            </label>
                            <label class="docs-field">
                                Cover URL
                                <input type="text" name="coverUrl" placeholder="https://..." />
                            </label>
                            <label class="docs-field">
                                Template
                                <select name="template" data-select-panel>
                                    <option value="">Blank</option>
                                    ${templateOptions}
                                </select>
                            </label>
                            <label class="docs-field">
                                Last reviewed
                                <input type="date" name="lastReviewedAt" />
                            </label>
                            <label class="docs-field">
                                Change summary
                                <input type="text" name="changeSummary" placeholder="Initial release notes" />
                            </label>
                        </div>
                        <label class="docs-field" style="margin-top:14px;">
                            Summary
                            <textarea name="summary" rows="2" placeholder="Give a short description..."></textarea>
                        </label>
                        <div style="margin-top:14px;">
                            ${renderEditorToolbar({
                                extraButtons: `<button type="button" class="docs-btn docs-btn--quiet" data-template-insert>Insert template</button>`,
                            })}
                            <div
                                id="document-content-editor"
                                class="docs-editor docs-prose"
                                contenteditable="true"
                                data-placeholder="Start typing here or import from a document..."
                            ></div>
                        </div>
                        <div class="docs-import-dock">
                            <h3>Import a document</h3>
                            <p class="docs-subtle">Upload DOCX, PDF, Markdown, TXT, RTF, CSV, JSON, Lua, or office files. Supported text is pulled into the editor.</p>
                            <label class="docs-import-drop" data-import-drop>
                                <input type="file" id="document-import-input" accept=".doc,.docx,.pdf,.md,.markdown,.txt,.rtf,.csv,.json,.lua,.ppt,.pptx" />
                                <span>Drop a file or click to select</span>
                            </label>
                            <p id="document-import-status" class="docs-status"></p>
                            <div id="document-import-list"></div>
                        </div>
                        <div class="docs-form-grid" style="margin-top:14px;">
                            <label class="docs-field">
                                Initial collaborators (Discord IDs, comma separated)
                                <input type="text" name="initialPermissionUsers" placeholder="123..., 456..." />
                            </label>
                            <label class="docs-field">
                                Collaborator access
                                <select name="initialPermissionLevel" data-select-panel>${buildPermissionOptions("comment")}</select>
                            </label>
                            <label class="docs-field">
                                Access expires
                                <input type="date" name="initialPermissionExpires" />
                            </label>
                        </div>
                        <p id="document-create-status" class="docs-status"></p>
                        <button class="docs-btn docs-btn--primary" type="submit" style="margin-top:14px;">Create document</button>
                    </form>
                </div>
            </div>
        </div>
    `;
};

const STATUS_SHELF_ORDER = ["Active", "Draft", "Archived"] as const;

export async function GET(req: Request, res: Response) {
    const view = await loadDocumentsView(buildViewContext(req));
    if (view.kind === "redirect")
        return res.redirect(view.status ?? 302, view.location);
    if (view.kind === "error") {
        return res.status(view.status).send(
            renderPage({
                title: "VinDevs Docs",
                body: renderHero({
                    eyebrow: "VinDevs Docs",
                    title: "Staff access required",
                    description: view.message,
                }),
                navActive: "/documents",
                sessionUser: view.shell?.sessionUser,
                showStaffNav: false,
            }),
        );
    }

    const { shell, data } = view.envelope;
    const { canCreate, counts, deleted: deletedCards } = data;
    const documents = data.documents;
    const availableDepartments = data.availableDepartments;

    // Shelf rows grouped by status; the view/dept/search filters operate on
    // individual cards and hide rows that go empty.
    const shelfMarkup = STATUS_SHELF_ORDER.map((statusKey) => {
        const group = documents.filter((doc) => doc.status === statusKey);
        if (!group.length) return "";
        return `
            <div class="dw-shelf__row" data-shelf-row>
                <h2 class="docs-shelf__label">${escapeHtml(statusKey)} <span class="docs-shelf__count">${group.length}</span></h2>
                <div class="docs-shelf__cards">
                    ${group
                        .map((doc) => buildLibraryCard(doc))
                        .join("")}
                </div>
            </div>
        `;
    }).join("");

    const statusCounts = counts;
    const pinnedCount = counts.pinned;

    // Text + count stay load-bearing here; the leading glyph only speeds up
    // recognition (survey rule: rail nav gets icons, never goes icon-only).
    const SIDE_VIEW_ICONS: Record<string, string> = {
        all: UI_ICONS.doc,
        pinned: UI_ICONS.pin,
        draft: UI_ICONS.edit,
        active: STREAMLINE_ICONS.check,
        archived: UI_ICONS.archive,
        deleted: UI_ICONS.trash,
    };
    const sideViewButton = (view: string, label: string, count: number, active = false) => `
        <button type="button" class="docs-side-btn${active ? " is-active" : ""}" data-docs-view="${escapeHtml(view)}">
            <span class="docs-side-btn__lead">
                <span class="docs-side-ico" aria-hidden="true">${SIDE_VIEW_ICONS[view] ?? UI_ICONS.doc}</span>
                <span>${escapeHtml(label)}</span>
            </span>
            <span class="docs-side-count">${count}</span>
        </button>
    `;

    const departmentButtons = data.departmentCounts
        .map(({ key, label, count }) => {
            return `
                <button type="button" class="docs-side-btn" data-docs-dept="${escapeHtml(key.toLowerCase())}">
                    <span>${escapeHtml(label)}</span>
                    <span class="docs-side-count">${count}</span>
                </button>
            `;
        })
        .join("");

    const sidebarMarkup = `
        <aside class="docs-sidebar">
            ${
                canCreate
                    ? `<a class="docs-btn docs-btn--primary" href="/documents/new">
                        <span aria-hidden="true">${STREAMLINE_ICONS.start}</span>
                        <span>New document</span>
                    </a>
                    <button type="button" class="docs-btn docs-btn--quiet" data-composer-open>Import or classic editor</button>`
                    : ""
            }
            <div class="docs-side-group dw-rail" data-view-group>
                <span class="docs-side-label">Library</span>
                ${sideViewButton("all", "All documents", documents.length, true)}
                ${sideViewButton("pinned", "Pinned", pinnedCount)}
                ${sideViewButton("draft", "Drafts", statusCounts.draft)}
                ${sideViewButton("active", "Active", statusCounts.active)}
                ${sideViewButton("archived", "Archived", statusCounts.archived)}
                ${
                    deletedCards.length
                        ? sideViewButton("deleted", "Deleted", deletedCards.length)
                        : ""
                }
            </div>
            <div class="docs-side-group dw-rail" data-dept-group>
                <span class="docs-side-label">Departments</span>
                <button type="button" class="docs-side-btn is-active" data-docs-dept="">
                    <span>All departments</span>
                    <span class="docs-side-count">${data.departmentCounts.length}</span>
                </button>
                ${departmentButtons}
            </div>
        </aside>
    `;

    const deletedMarkup = deletedCards.length
        ? `<section class="docs-deleted" data-deleted-panel>
            <p class="docs-subtle">Soft-deleted documents. Restoring returns them to the library with history intact.</p>
            ${deletedCards.map(buildDeletedRow).join("")}
        </section>`
        : "";

    const mastheadMarkup = renderDocsMasthead({
        context: `${documents.length} document${documents.length === 1 ? "" : "s"} &middot; ${data.departmentCounts.length} department${data.departmentCounts.length === 1 ? "" : "s"} in scope`,
        actions: canCreate
            ? `<a class="docs-btn docs-btn--primary" href="/documents/new">New document</a>`
            : "",
        links: [
            { label: "Return to staff", href: "/staff" },
            { label: "Main site", href: "/" },
        ],
    });

    const body = `
        ${DOC_WORLD_STYLESHEET}
        ${libraryStyles}
        <div class="docs-app dw-home">
            ${mastheadMarkup}
            <div class="docs-shell">
                ${sidebarMarkup}
                <main class="docs-main">
                    <div class="docs-controls" data-library-controls>
                        <input id="docs-search" class="docs-search" type="search" placeholder="Search titles, summaries, tags, audience..." />
                        <select id="docs-filter-confidentiality" data-select-panel>
                            <option value="">All confidentiality</option>
                            <option value="internal">Internal</option>
                            <option value="restricted">Restricted</option>
                            <option value="public">Public</option>
                        </select>
                    </div>
                    <section class="docs-shelf" id="docs-grid">
                        ${shelfMarkup || `<p class="docs-empty">No documents yet.${canCreate ? " Create the first one." : ""}</p>`}
                    </section>
                    <p class="docs-empty" id="docs-no-results" style="display:none;">No documents match your filters.</p>
                    ${deletedMarkup}
                </main>
            </div>
            ${canCreate ? buildComposer(availableDepartments) : ""}
        </div>
        <script>
            ${libraryScript()}
        </script>
    `;

    return res.send(
        renderPage({ ...shell, body })
    );
}

const libraryScript = () => `
    ${DOCS_CLIENT_CORE}
    const templateLibrary = ${toScriptJson(DOCS_TEMPLATE_LIBRARY)};

    const state = {
        view: "all",
        dept: "",
        query: "",
        confidentiality: "",
    };

    const grid = document.getElementById("docs-grid");
    const noResults = document.getElementById("docs-no-results");
    const deletedPanel = document.querySelector("[data-deleted-panel]");
    const controls = document.querySelector("[data-library-controls]");
    const cards = Array.from(document.querySelectorAll("[data-doc-card]"));
    const shelfRows = Array.from(document.querySelectorAll("[data-shelf-row]"));
    const viewButtons = Array.from(document.querySelectorAll("[data-docs-view]"));
    const deptButtons = Array.from(document.querySelectorAll("[data-docs-dept]"));
    const searchInput = document.getElementById("docs-search");
    const confidentialitySelect = document.getElementById("docs-filter-confidentiality");

    const persist = () => {
        try {
            window.localStorage.setItem("docs-view", state.view);
            window.localStorage.setItem("docs-dept", state.dept);
        } catch { /* no-op */ }
    };

    const applyFilters = () => {
        const deletedMode = state.view === "deleted";
        if (deletedPanel) deletedPanel.classList.toggle("is-visible", deletedMode);
        if (grid) grid.style.display = deletedMode ? "none" : "";
        if (controls) controls.style.display = deletedMode ? "none" : "flex";
        if (deletedMode) {
            if (noResults) noResults.style.display = "none";
            return;
        }
        let visible = 0;
        cards.forEach((card) => {
            const status = card.getAttribute("data-doc-status") || "";
            const pinned = card.getAttribute("data-doc-pinned") === "true";
            const dept = card.getAttribute("data-doc-department") || "";
            const conf = card.getAttribute("data-doc-confidentiality") || "";
            const haystack = [
                card.getAttribute("data-doc-title") || "",
                card.getAttribute("data-doc-summary") || "",
                card.getAttribute("data-doc-tags") || "",
                card.getAttribute("data-doc-audience") || "",
            ].join(" ");
            let matchesView = true;
            if (state.view === "pinned") matchesView = pinned;
            else if (state.view !== "all") matchesView = status === state.view;
            const matchesDept = !state.dept || dept === state.dept;
            const matchesConf = !state.confidentiality || conf === state.confidentiality;
            const matchesQuery = !state.query || haystack.includes(state.query);
            const show = matchesView && matchesDept && matchesConf && matchesQuery;
            card.style.display = show ? "flex" : "none";
            if (show) visible += 1;
        });
        shelfRows.forEach((row) => {
            const rowCards = row.querySelectorAll("[data-doc-card]");
            let anyVisible = false;
            rowCards.forEach((card) => {
                if (card.style.display !== "none") anyVisible = true;
            });
            row.style.display = anyVisible ? "" : "none";
        });
        if (noResults) noResults.style.display = cards.length && !visible ? "block" : "none";
    };

    const setView = (view) => {
        state.view = view;
        viewButtons.forEach((button) => {
            button.classList.toggle("is-active", button.getAttribute("data-docs-view") === view);
        });
        persist();
        applyFilters();
    };
    const setDept = (dept) => {
        state.dept = dept;
        deptButtons.forEach((button) => {
            button.classList.toggle("is-active", (button.getAttribute("data-docs-dept") || "") === dept);
        });
        persist();
        applyFilters();
    };

    viewButtons.forEach((button) => {
        button.addEventListener("click", () => setView(button.getAttribute("data-docs-view") || "all"));
    });
    deptButtons.forEach((button) => {
        button.addEventListener("click", () => setDept(button.getAttribute("data-docs-dept") || ""));
    });
    searchInput?.addEventListener("input", () => {
        state.query = (searchInput.value || "").toLowerCase().trim();
        applyFilters();
    });
    confidentialitySelect?.addEventListener("change", () => {
        state.confidentiality = (confidentialitySelect.value || "").toLowerCase();
        applyFilters();
    });

    try {
        const storedView = window.localStorage.getItem("docs-view") || "";
        const storedDept = window.localStorage.getItem("docs-dept") || "";
        if (storedView && viewButtons.some((b) => b.getAttribute("data-docs-view") === storedView)) {
            setView(storedView);
        }
        if (storedDept && deptButtons.some((b) => (b.getAttribute("data-docs-dept") || "") === storedDept)) {
            setDept(storedDept);
        }
    } catch { /* no-op */ }
    applyFilters();

    // Pin toggles (manage-level cards only).
    document.querySelectorAll("[data-doc-pin]").forEach((button) => {
        button.addEventListener("click", async (event) => {
            event.preventDefault();
            event.stopPropagation();
            const docId = button.getAttribute("data-doc-pin");
            const pinned = button.getAttribute("data-doc-pin-state") === "true";
            if (!docId) return;
            button.disabled = true;
            try {
                const response = await fetch("/api/documents/" + encodeURIComponent(docId), {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify({ pinned: !pinned }),
                });
                const payload = await response.json();
                if (!response.ok) throw new Error(payload.error || "Pin update failed.");
                window.location.reload();
            } catch (error) {
                button.disabled = false;
                void window.VinDialog.alert({
                    title: "Pin update failed",
                    body: error && error.message ? error.message : "Pin update failed.",
                    tone: "danger",
                });
            }
        });
    });

    // Restore soft-deleted documents.
    document.querySelectorAll("[data-doc-restore]").forEach((button) => {
        button.addEventListener("click", async () => {
            const docId = button.getAttribute("data-doc-restore");
            if (!docId) return;
            button.disabled = true;
            try {
                const response = await fetch("/api/documents/" + encodeURIComponent(docId) + "/restore", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify({}),
                });
                const payload = await response.json();
                if (!response.ok) throw new Error(payload.error || "Restore failed.");
                window.location.reload();
            } catch (error) {
                button.disabled = false;
                void window.VinDialog.alert({
                    title: "Restore failed",
                    body: error && error.message ? error.message : "Restore failed.",
                    tone: "danger",
                });
            }
        });
    });

    // ----- Create composer -----
    const composer = document.getElementById("docs-composer");
    const openButtons = Array.from(document.querySelectorAll("[data-composer-open]"));
    const closeButton = document.querySelector("[data-composer-close]");
    const createForm = document.getElementById("document-create-form");
    const createStatus = document.getElementById("document-create-status");
    const editor = document.getElementById("document-content-editor");
    const importInput = document.getElementById("document-import-input");
    const importStatus = document.getElementById("document-import-status");
    const importList = document.getElementById("document-import-list");

    const setComposerOpen = (open) => {
        if (!composer) return;
        composer.classList.toggle("is-open", open);
        document.body.style.overflow = open ? "hidden" : "";
        if (open) {
            const titleField = createForm ? createForm.querySelector('[name="title"]') : null;
            if (titleField) titleField.focus();
        }
    };
    openButtons.forEach((button) => button.addEventListener("click", () => setComposerOpen(true)));
    closeButton?.addEventListener("click", () => setComposerOpen(false));
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && composer?.classList.contains("is-open")) {
            setComposerOpen(false);
        }
    });

    if (composer) {
        initDocsToolbar(composer, () => editor);
    }

    const getFieldValue = (form, name) => {
        if (!form) return "";
        const field = form.querySelector('[name="' + name + '"]');
        if (!field || !("value" in field)) return "";
        return field.value || "";
    };
    const gatherContent = () => (editor ? editor.innerHTML.trim() : "");

    const insertTemplate = (templateKey) => {
        const template = templateLibrary[templateKey];
        if (!template || !editor) return;
        const existing = gatherContent();
        editor.innerHTML = existing ? existing + "<hr>" + template : template;
        editor.focus();
    };
    document.querySelector("[data-template-insert]")?.addEventListener("click", () => {
        insertTemplate(getFieldValue(createForm, "template"));
    });
    document.querySelectorAll("[data-template-pick]").forEach((button) => {
        button.addEventListener("click", () => {
            const templateKey = button.getAttribute("data-template-pick") || "";
            const templateSelect = createForm ? createForm.querySelector('select[name="template"]') : null;
            if (templateSelect && "value" in templateSelect) templateSelect.value = templateKey;
            document.querySelectorAll("[data-template-pick]").forEach((item) => {
                item.classList.toggle("is-active", item === button);
            });
            insertTemplate(templateKey);
        });
    });

    createForm?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const content = gatherContent();
        if (content.length < 20) {
            showStatus(createStatus, "Add at least 20 characters of content before saving.", "error");
            return;
        }
        showStatus(createStatus, "Creating...", "neutral");
        const data = {
            title: getFieldValue(createForm, "title"),
            department: getFieldValue(createForm, "department"),
            departmentLabel: getFieldValue(createForm, "departmentLabel"),
            summary: getFieldValue(createForm, "summary"),
            status: getFieldValue(createForm, "status"),
            confidentiality: getFieldValue(createForm, "confidentiality"),
            audience: getFieldValue(createForm, "audience"),
            tags: getFieldValue(createForm, "tags"),
            icon: getFieldValue(createForm, "icon"),
            coverUrl: getFieldValue(createForm, "coverUrl"),
            template: getFieldValue(createForm, "template"),
            lastReviewedAt: getFieldValue(createForm, "lastReviewedAt"),
            changeSummary: getFieldValue(createForm, "changeSummary"),
            content,
            contentFormat: "html",
        };
        try {
            const response = await fetch("/api/documents", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify(data),
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || "Failed to create document.");
            const documentId = payload.document && payload.document.id ? payload.document.id : "";
            const initialTargets = parseIdList(getFieldValue(createForm, "initialPermissionUsers"));
            const initialAccessLevel = getFieldValue(createForm, "initialPermissionLevel") || "comment";
            const initialExpiresAt = getFieldValue(createForm, "initialPermissionExpires") || null;
            if (documentId && initialTargets.length) {
                await Promise.all(
                    initialTargets.map((targetId) =>
                        fetch("/api/documents/" + encodeURIComponent(documentId) + "/permissions", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify({
                                targetId,
                                accessLevel: initialAccessLevel,
                                expiresAt: initialExpiresAt,
                            }),
                        })
                    )
                );
            }
            showStatus(createStatus, "Document created. Opening...", "success");
            window.location.href = documentId ? "/documents/" + encodeURIComponent(documentId) : "/documents";
        } catch (error) {
            showStatus(createStatus, error && error.message ? error.message : "Failed to create document.", "error");
        }
    });

    // ----- Import dock -----
    importInput?.addEventListener("change", async () => {
        if (!importInput.files || !importInput.files.length) return;
        const file = importInput.files[0];
        showStatus(importStatus, "Uploading...", "neutral");
        try {
            const response = await fetch("/api/documents/import?filename=" + encodeURIComponent(file.name), {
                method: "POST",
                headers: {
                    "X-Document-Original-Name": file.name,
                    "Content-Type": file.type || "application/octet-stream",
                },
                credentials: "include",
                body: await file.arrayBuffer(),
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || "Upload failed.");
            const warning = payload.file && payload.file.importWarning ? payload.file.importWarning : "";
            showStatus(importStatus, warning || "Document uploaded.", warning ? "neutral" : "success");
            if (payload.file && payload.file.url && importList) {
                const link = document.createElement("a");
                link.href = payload.file.url;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.textContent = payload.file.originalName || file.name;
                const row = document.createElement("div");
                row.appendChild(link);
                importList.appendChild(row);
            }
            if (editor && payload.file && payload.file.content) {
                if (payload.file.contentFormat === "html") {
                    editor.innerHTML = payload.file.content;
                } else {
                    editor.textContent = payload.file.content;
                }
                showStatus(importStatus, warning || "Content imported into the editor.", warning ? "neutral" : "success");
            }
        } catch (error) {
            showStatus(importStatus, error && error.message ? error.message : "Import failed.", "error");
        }
    });

    const importDrop = document.querySelector("[data-import-drop]");
    if (importDrop && importInput) {
        ["dragenter", "dragover"].forEach((eventName) => {
            importDrop.addEventListener(eventName, (event) => {
                event.preventDefault();
                importDrop.classList.add("is-dragging");
            });
        });
        ["dragleave", "drop"].forEach((eventName) => {
            importDrop.addEventListener(eventName, () => {
                importDrop.classList.remove("is-dragging");
            });
        });
        importDrop.addEventListener("drop", (event) => {
            event.preventDefault();
            if (!event.dataTransfer || !event.dataTransfer.files || !event.dataTransfer.files.length) return;
            importInput.files = event.dataTransfer.files;
            importInput.dispatchEvent(new Event("change"));
        });
    }
`;
