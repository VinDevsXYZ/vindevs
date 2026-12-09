import type { Request, Response } from "express";
import { renderPage, escapeHtml } from "@utils/render";
import { STAFF_DEPARTMENT_KEYS } from "@/services/StaffService/definitions";
import type { ViewShell } from "@/views/_types";
import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";
import { buildViewContext } from "@/views/_context";
import { load as loadDocumentView } from "@/views/documents/[documentId]";
import type {
    DocumentPermissionLevel,
    DocumentPermissionRow,
} from "@contracts/document-detail";
import {
    DOCS_BASE_STYLES,
    DOCS_CLIENT_CORE,
    DOC_PERMISSION_LABELS,
    DOC_WORLD_SCRIPT,
    DOC_WORLD_STYLESHEET,
    buildPermissionOptions,
    formatDocDate,
    formatDocDateInput,
    renderDocsMasthead,
    toScriptJson,
} from "./_shared";

// Every read, the create-flow gate, the capability ladder and the
// manage-only permission list live in src/views/documents/[documentId].ts.

const DOCUMENT_STATUSES = ["Draft", "Active", "Archived"] as const;
const DOCUMENT_CONFIDENTIALITY = ["Internal", "Restricted", "Public"] as const;

// Staff chrome around the Document Worlds engine mount: rail cards, comment/
// section/history panels, permission rows. doc-world.css owns every .dw-*
// piece; this block only scopes the engine into the staff column and styles
// the staff-only surfaces with shell tokens.
const pageStyles = `
    <style>
        ${DOCS_BASE_STYLES}
        .docs-doc-shell {
            display: flex;
            gap: 26px;
            align-items: flex-start;
            padding: 26px clamp(16px, 3vw, 32px) 60px;
            width: 100%;
            max-width: 1360px;
            margin: 0 auto;
            box-sizing: border-box;
        }
        .docs-doc-main {
            flex: 1 1 auto;
            min-width: 0;
        }
        .docs-doc-topline {
            display: flex;
            gap: 8px;
            flex-wrap: wrap;
            align-items: center;
            margin-bottom: 14px;
        }
        /* Full-screen staff editor: floating "Details" icon button (VinTip
           carries the label) + slide-over drawer holding every staff panel.
           Base chrome comes from .vd-iconbtn; this block only positions it
           and adds the glass treatment. */
        .dw-staff-details {
            position: fixed;
            top: 16px;
            right: 18px;
            z-index: 45;
            width: 38px;
            height: 38px;
            color: var(--ds-text);
            background: color-mix(in oklab, var(--ds-surface) 85%, transparent);
            border: 1px solid var(--ds-border);
            border-radius: 12px;
            box-shadow: var(--shadow-soft);
            -webkit-backdrop-filter: blur(12px);
            backdrop-filter: blur(12px);
        }
        .dw-staff-details svg {
            width: 17px;
            height: 17px;
        }
        .dw-staff-details:hover {
            background: var(--ds-surface-hover);
            border-color: var(--ds-border-strong);
        }
        /* Narrow screens: the engine bar wraps to two edge-pinned rows and
           would sit under the button, tuck Details bottom-right instead,
           stacked above the Astral orb. */
        @media (max-width: 900px) {
            .dw-staff-details {
                top: auto;
                right: 12px;
                bottom: calc(64px + env(safe-area-inset-bottom));
                border-radius: var(--ds-radius-sm, 3px);
            }
        }
        @media (pointer: coarse) {
            .dw-staff-details {
                width: 44px;
                height: 44px;
            }
        }
        .dw-staff-scrim {
            position: fixed;
            inset: 0;
            z-index: 60;
            background: color-mix(in oklab, #000 46%, transparent);
            opacity: 0;
            transition: opacity 220ms ease;
        }
        .dw-staff-scrim.is-open {
            opacity: 1;
        }
        .dw-staff-drawer {
            position: fixed;
            top: 0;
            right: 0;
            z-index: 61;
            display: flex;
            flex-direction: column;
            gap: 14px;
            width: min(460px, 94vw);
            height: 100dvh;
            padding: 20px 20px 60px;
            overflow-y: auto;
            background: var(--ds-canvas-raised);
            border-left: 1px solid var(--ds-border);
            box-shadow: -30px 0 60px -30px rgba(0, 0, 0, 0.6);
            transform: translateX(100%);
            transition: transform 260ms cubic-bezier(0.16, 1, 0.3, 1);
            box-sizing: border-box;
        }
        .dw-staff-drawer.is-open {
            transform: translateX(0);
        }
        .dw-staff-drawer__head {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 12px;
        }
        .dw-staff-drawer__eyebrow {
            display: block;
            margin-bottom: 8px;
            font-size: 12px;
            color: var(--ds-text-muted);
        }
        .dw-staff-drawer__close {
            flex: 0 0 auto;
        }
        .dw-staff-drawer__links {
            display: flex;
            gap: 14px;
            font-size: 13px;
        }
        .dw-staff-drawer__links a {
            color: var(--ds-accent);
            text-decoration: none;
        }
        .dw-staff-drawer__links a:hover {
            text-decoration: underline;
        }
        @media (prefers-reduced-motion: reduce) {
            .dw-staff-drawer,
            .dw-staff-scrim {
                transition: none;
            }
        }
        .docs-doc-cover {
            height: 180px;
            border-radius: var(--ds-radius-lg);
            background-size: cover;
            background-position: center;
            margin-bottom: 20px;
            border: 1px solid var(--ds-border);
        }
        .docs-doc-title {
            display: flex;
            align-items: flex-start;
            gap: 12px;
            margin: 0 0 8px;
            font-family: var(--font-display, inherit);
            font-size: clamp(1.6rem, 3.2vw, 2.2rem);
            line-height: 1.14;
            color: var(--ds-text);
        }
        .docs-doc-title .docs-doc-icon {
            font-size: 0.9em;
            line-height: 1.25;
        }
        .docs-doc-summary {
            margin: 0 0 14px;
            font-size: 1rem;
            line-height: 1.6;
            color: var(--ds-text-subtle);
            max-width: 72ch;
        }
        .docs-deleted-banner {
            margin: 18px clamp(16px, 3vw, 32px) 0;
            max-width: 1360px;
            padding: 14px 16px;
            border-radius: var(--ds-radius-md);
            border: 1px dashed color-mix(in srgb, var(--ds-danger) 50%, transparent);
            background: color-mix(in srgb, var(--ds-danger) 7%, transparent);
            color: var(--ds-text);
            display: flex;
            gap: 14px;
            align-items: center;
            flex-wrap: wrap;
        }
        .docs-rail {
            flex: 0 0 300px;
            position: sticky;
            top: 78px;
            display: flex;
            flex-direction: column;
            gap: 14px;
        }
        .docs-rail-card {
            border-radius: var(--ds-radius-lg);
            border: 1px solid var(--ds-border);
            background: var(--ds-canvas-raised);
            padding: 16px;
        }
        .docs-rail-card h4 {
            margin: 0 0 12px;
            font-size: 0.72rem;
            letter-spacing: 0.14em;
            text-transform: uppercase;
            color: var(--ds-text-muted);
        }
        .docs-meta-list {
            display: grid;
            gap: 10px;
            margin: 0;
        }
        .docs-meta-row {
            display: flex;
            justify-content: space-between;
            gap: 12px;
            font-size: 0.84rem;
        }
        .docs-meta-row dt {
            color: var(--ds-text-muted);
            flex-shrink: 0;
        }
        .docs-meta-row dd {
            margin: 0;
            color: var(--ds-text);
            text-align: right;
            overflow-wrap: anywhere;
        }
        /* Condensed action row: quiet icon buttons + the export pill pair,
           labels ride on VinTip. */
        .docs-rail-actions {
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 6px;
        }
        .docs-tag-row {
            display: flex;
            gap: 6px;
            flex-wrap: wrap;
        }
        .docs-tag-row span {
            padding: 2px 9px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid var(--ds-border);
            font-size: 0.72rem;
            color: var(--ds-text-subtle);
        }
        .docs-panel-section {
            margin-top: 20px;
            padding: 18px;
            border-radius: var(--ds-radius-lg);
            border: 1px solid var(--ds-border);
            background: var(--ds-canvas-raised);
        }
        .docs-panel-section > h3 {
            margin: 0 0 4px;
            font-size: 1rem;
        }
        .docs-panel-section > .docs-subtle {
            margin-bottom: 12px;
        }
        .docs-subtle {
            font-size: 0.82rem;
            color: var(--ds-text-muted);
            margin: 4px 0 0;
        }
        .docs-comment {
            padding: 10px 12px;
            border-radius: var(--ds-radius-md);
            border: 1px solid var(--ds-border);
            background: var(--ds-surface);
            margin-bottom: 8px;
            font-size: 0.88rem;
        }
        .docs-comment strong {
            color: var(--ds-accent);
            font-size: 0.8rem;
        }
        .docs-comment time {
            margin-left: 8px;
            font-size: 0.72rem;
            color: var(--ds-text-muted);
        }
        .docs-comment .docs-mention {
            display: inline-block;
            padding: 0 6px;
            border-radius: var(--ds-radius-sm);
            background: color-mix(in srgb, var(--ds-accent) 12%, transparent);
            color: var(--ds-accent);
        }
        .docs-comment-form textarea {
            width: 100%;
            box-sizing: border-box;
        }
        .docs-history-item {
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 10px;
            padding: 9px 12px;
            border-radius: var(--ds-radius-md);
            border: 1px solid var(--ds-border);
            margin-bottom: 6px;
            font-size: 0.85rem;
        }
        .docs-section-card {
            border: 1px solid var(--ds-border);
            border-radius: var(--ds-radius-md);
            padding: 14px;
            margin-bottom: 10px;
            background: var(--ds-surface);
        }
        .docs-section-card h5 {
            margin: 0 0 6px;
            font-size: 0.98rem;
        }
        .docs-section-card .docs-section-meta {
            font-size: 0.76rem;
            color: var(--ds-text-muted);
            margin-bottom: 8px;
        }
        .docs-section-card p {
            margin: 0;
            font-size: 0.88rem;
            line-height: 1.6;
            white-space: pre-wrap;
        }
        .docs-section-card .docs-field {
            margin-bottom: 8px;
        }
        .docs-perm-row {
            display: grid;
            grid-template-columns: minmax(140px, 1fr) minmax(120px, 150px) minmax(120px, 150px) auto;
            gap: 8px;
            align-items: center;
            padding: 10px;
            border-radius: var(--ds-radius-md);
            background: var(--ds-surface);
            border: 1px solid var(--ds-border);
            margin-bottom: 8px;
            font-size: 0.84rem;
        }
        .docs-perm-row strong,
        .docs-perm-row small {
            display: block;
        }
        .docs-perm-row small {
            color: var(--ds-text-muted);
        }
        .docs-perm-row select,
        .docs-perm-row input {
            border-radius: var(--ds-radius-sm);
            border: 1px solid var(--ds-border);
            background: var(--ds-canvas);
            color: var(--ds-text);
            padding: 7px 9px;
            font-family: inherit;
            font-size: 0.82rem;
        }
        .docs-perm-actions {
            display: flex;
            gap: 6px;
            justify-content: flex-end;
            flex-wrap: wrap;
        }
        @media (max-width: 980px) {
            .docs-doc-shell {
                flex-direction: column;
            }
            .docs-rail {
                position: relative;
                top: auto;
                width: 100%;
                flex: 1 1 auto;
            }
            .docs-perm-row {
                grid-template-columns: 1fr;
            }
        }
        /* Mobile: the permission-row select/date inputs set a sub-16px
           font-size, so raise them to stop iOS zooming on focus. */
        @media (max-width: 760px) {
            .docs-perm-row select,
            .docs-perm-row input {
                font-size: 16px;
            }
        }
    </style>
`;

const buildNotFoundPage = (shell: Partial<ViewShell> | undefined) =>
    renderPage({
        ...shell,
        title: shell?.title ?? "Document not found - VinDevs Docs",
        body: `
            ${DOC_WORLD_STYLESHEET}
            ${pageStyles}
            <div class="docs-app">
                ${renderDocsMasthead({
                    context: "Document not found",
                    links: [
                        { label: "All documents", href: "/documents" },
                        { label: "Return to staff", href: "/staff" },
                    ],
                })}
                <div class="docs-doc-shell">
                    <div class="docs-doc-main">
                        <h1 class="docs-doc-title">This document does not exist</h1>
                        <p class="docs-doc-summary">It may have been deleted, or you may not have access to it. Ask the owning department for an invite.</p>
                        <p style="margin-top:18px;"><a class="docs-btn" href="/documents">Back to the library</a></p>
                    </div>
                </div>
            </div>
        `,
    });

const buildPermissionRows = (permissions: DocumentPermissionRow[]) =>
    permissions
        .map((entry) => {
            const { level } = entry;
            const expiresValue = formatDocDateInput(entry.expiresAt);
            const expiresLabel = entry.expiresAt
                ? `Expires ${formatDocDate(entry.expiresAt)}`
                : "No expiry";
            return `
                <li class="docs-perm-row" data-permission-row data-permission-user="${escapeHtml(entry.userId)}">
                    <span>
                        <strong>${escapeHtml(entry.userId)}</strong>
                        <small>${escapeHtml(DOC_PERMISSION_LABELS[level])} &middot; ${escapeHtml(expiresLabel)}</small>
                    </span>
                    <select name="permissionLevel">${buildPermissionOptions(level)}</select>
                    <input type="date" name="permissionExpires" value="${escapeHtml(expiresValue)}" />
                    <span class="docs-perm-actions">
                        <button class="vd-iconbtn vd-iconbtn--box" type="button" data-permission-save aria-label="Save access" data-vd-tip="Save access">${STREAMLINE_ICONS.check}</button>
                        <button class="vd-iconbtn vd-iconbtn--box vd-iconbtn--danger" type="button" data-permission-revoke aria-label="Revoke access" data-vd-tip="Revoke access">${UI_ICONS.close}</button>
                    </span>
                </li>
            `;
        })
        .join("");

export async function GET(req: Request, res: Response) {
    const result = await loadDocumentView(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(buildNotFoundPage(result.shell));

    const { shell, data } = result.envelope;
    const { config: dwConfig, csrfToken } = data;
    if (data.mode === "new") {
        const body = `
            ${DOC_WORLD_STYLESHEET}
            ${pageStyles}
            <div class="dw dw--immersive" data-dw data-dw-mode="staff">
                <div class="dw-atmos" data-dw-atmos aria-hidden="true"><div class="dw-atmos__scene"></div><div class="dw-atmos__vignette"></div></div>
                <div class="dw-stage" data-dw-stage>
                    <article class="dw-fallback docs-prose" data-dw-fallback>
                        <h1 class="docs-doc-title"><span>New document</span></h1>
                        <p class="docs-subtle">This document opens in the editor. Enable JavaScript to write.</p>
                    </article>
                </div>
                <script type="application/json" data-dw-config>${toScriptJson(dwConfig)}</script>
            </div>
            ${DOC_WORLD_SCRIPT}
        `;

        return res.send(renderPage({ ...shell, body, csrfToken }));
    }

    const document = { ...data, id: data.documentId };
    const { isDeleted, canEdit, canManage, canComment, renderedBody, departmentLabel, status, confidentiality, creatorLabel, icon } = data;
    const accessLabel = data.accessLevel
        ? DOC_PERMISSION_LABELS[data.accessLevel as DocumentPermissionLevel]
        : "No access";

    const metaRow = (label: string, value: string) => `
        <div class="docs-meta-row">
            <dt>${escapeHtml(label)}</dt>
            <dd>${escapeHtml(value)}</dd>
        </div>
    `;

    // Condensed Photoshop-style action row: 30px icon buttons whose labels
    // live on VinTip (data-vd-tip). The export pair keeps short visible
    // labels, two identical download glyphs would be ambiguous at a glance.
    const pinLabel = document.pinned ? "Unpin from library" : "Pin to library";
    const railActions = [
        canManage && !isDeleted
            ? `<button type="button" class="vd-iconbtn vd-iconbtn--box${document.pinned ? " is-active" : ""}" data-doc-pin-toggle aria-pressed="${document.pinned ? "true" : "false"}" aria-label="${escapeHtml(pinLabel)}" data-vd-tip="${escapeHtml(pinLabel)}">${UI_ICONS.pin}</button>`
            : "",
        `<span class="vd-seg" role="group" aria-label="Export">
            <a href="/api/documents/${escapeHtml(document.id)}/export?format=pdf" target="_blank" rel="noopener" aria-label="Export PDF" data-vd-tip="Export PDF">${UI_ICONS.download}<span class="vd-seg__label">PDF</span></a>
            <a href="/api/documents/${escapeHtml(document.id)}/export?format=docx" target="_blank" rel="noopener" aria-label="Export DOCX" data-vd-tip="Export DOCX">${UI_ICONS.doc}<span class="vd-seg__label">DOCX</span></a>
        </span>`,
        canManage && !isDeleted && status !== "Archived"
            ? `<button type="button" class="vd-iconbtn vd-iconbtn--box" data-doc-archive aria-label="Archive document" data-vd-tip="Archive document">${UI_ICONS.archive}</button>`
            : "",
        canManage && !isDeleted && status === "Archived"
            ? `<button type="button" class="vd-iconbtn vd-iconbtn--box" data-doc-unarchive aria-label="Restore to active" data-vd-tip="Restore to active">${UI_ICONS.refresh}</button>`
            : "",
        canManage && !isDeleted
            ? `<button type="button" class="vd-iconbtn vd-iconbtn--box vd-iconbtn--danger" data-doc-delete aria-label="Delete document" data-vd-tip="Delete document">${UI_ICONS.trash}</button>`
            : "",
        canManage && isDeleted
            ? `<button type="button" class="docs-btn docs-btn--primary" data-doc-restore-deleted>Restore document</button>`
            : "",
    ]
        .filter(Boolean)
        .join("");

    // Document Worlds engine mount. Edit-capable users get the full editor;
    // everyone else boots the engine read-only over the same SSR fallback.
    // Full-screen immersive: the staff panels live in a slide-over drawer.
    const engineMount = `
        <div class="dw dw--immersive" data-dw data-dw-mode="staff"${
            document.atmosphere
                ? ` data-atmosphere="${escapeHtml(document.atmosphere)}"`
                : ""
        }>
            <div class="dw-atmos" data-dw-atmos aria-hidden="true"><div class="dw-atmos__scene"></div><div class="dw-atmos__vignette"></div></div>
            <div class="dw-stage" data-dw-stage>
                <article class="dw-fallback docs-prose" data-dw-fallback>
                    ${
                        document.coverUrl
                            ? `<div class="docs-doc-cover" style="background-image:url('${escapeHtml(document.coverUrl)}');"></div>`
                            : ""
                    }
                    <h1 class="docs-doc-title">
                        ${icon ? `<span class="docs-doc-icon" aria-hidden="true">${escapeHtml(icon)}</span>` : ""}
                        <span>${escapeHtml(document.title)}</span>
                    </h1>
                    ${document.summary?.trim() ? `<p class="docs-doc-summary">${escapeHtml(document.summary)}</p>` : ""}
                    ${renderedBody}
                </article>
            </div>
            <script type="application/json" data-dw-config>${toScriptJson(dwConfig)}</script>
        </div>
    `;

    const commentsSection = `
        <section class="docs-panel-section">
            <h3>Comments</h3>
            <p class="docs-subtle">Discussion is visible to everyone who can read this document.</p>
            <div data-comment-list><p class="docs-subtle">Loading comments...</p></div>
            ${
                canComment
                    ? `<form class="docs-comment-form" data-comment-form>
                        <label class="docs-field">
                            <textarea name="body" rows="2" placeholder="Add a comment or @1234567890123456789"></textarea>
                        </label>
                        <p class="docs-status" data-comment-status></p>
                        <button class="docs-btn" type="submit" style="margin-top:8px;">Send</button>
                    </form>`
                    : `<p class="docs-subtle">Comment access is required to join the discussion.</p>`
            }
        </section>
    `;

    const sectionsSection = `
        <section class="docs-panel-section">
            <h3>Sections</h3>
            <p class="docs-subtle">Appendix blocks with their own visibility rules.</p>
            <div data-section-list><p class="docs-subtle">Loading sections...</p></div>
            ${
                canEdit
                    ? `<form data-section-create>
                        <div class="docs-form-grid">
                            <label class="docs-field">
                                Section title
                                <input type="text" name="title" placeholder="Section title" />
                            </label>
                            <label class="docs-field">
                                Visibility
                                <select name="visibility" data-select-panel>
                                    <option value="All">All document viewers</option>
                                    <option value="Restricted">Restricted</option>
                                </select>
                            </label>
                            <label class="docs-field">
                                Allowed user IDs (comma separated)
                                <input type="text" name="allowedUsers" placeholder="123..., 456..." />
                            </label>
                            <label class="docs-field">
                                Allowed departments (comma separated)
                                <input type="text" name="allowedDepartments" placeholder="marketplace, admissions_evaluators" />
                            </label>
                        </div>
                        <label class="docs-field" style="margin-top:10px;">
                            Section content
                            <textarea name="content" rows="3" placeholder="Section body"></textarea>
                        </label>
                        <p class="docs-status" data-section-status></p>
                        <button class="docs-btn" type="submit" style="margin-top:8px;">Add section</button>
                    </form>`
                    : ""
            }
        </section>
    `;

    const historySection = `
        <section class="docs-panel-section">
            <h3>Version history</h3>
            <p class="docs-subtle">Latest 25 revisions. Restoring snapshots the current state first.</p>
            <div data-history-list><p class="docs-subtle">Loading revisions...</p></div>
        </section>
    `;

    // Compact metadata editor: the engine mount owns title/content/blocks, but
    // the staff-only fields (summary, confidentiality, audience, tags, cover,
    // template, last reviewed, plus Draft status for managers) still need an
    // edit surface. Wired to the same PUT /api/documents/:id fields.
    const statusOptions = DOCUMENT_STATUSES.map(
        (value) =>
            `<option value="${value}"${status === value ? " selected" : ""}>${value}</option>`
    ).join("");
    const confidentialityOptions = DOCUMENT_CONFIDENTIALITY.map(
        (value) =>
            `<option value="${value}"${confidentiality === value ? " selected" : ""}>${value}</option>`
    ).join("");
    const settingsCard = canEdit
        ? `
        <div class="docs-rail-card">
            <h4>Document settings</h4>
            <form data-doc-settings>
                <label class="docs-field">
                    Summary
                    <textarea name="summary" rows="2" placeholder="One-line summary">${escapeHtml(document.summary ?? "")}</textarea>
                </label>
                <label class="docs-field">
                    Confidentiality
                    <select name="confidentiality" data-select-panel>${confidentialityOptions}</select>
                </label>
                ${
                    canManage
                        ? `<label class="docs-field">
                    Status
                    <select name="status" data-select-panel>${statusOptions}</select>
                </label>`
                        : ""
                }
                <label class="docs-field">
                    Audience
                    <input type="text" name="audience" value="${escapeHtml(document.audience ?? "")}" placeholder="All staff" />
                </label>
                <label class="docs-field">
                    Tags (comma separated)
                    <input type="text" name="tags" value="${escapeHtml((document.tags ?? []).join(", "))}" placeholder="onboarding, policy" />
                </label>
                <label class="docs-field">
                    Cover image URL
                    <input type="text" name="coverUrl" value="${escapeHtml(document.coverUrl ?? "")}" placeholder="https://" />
                </label>
                <label class="docs-field">
                    Template
                    <input type="text" name="template" value="${escapeHtml(document.template ?? "")}" placeholder="Optional" />
                </label>
                <label class="docs-field">
                    Last reviewed
                    <input type="date" name="lastReviewedAt" value="${escapeHtml(formatDocDateInput(document.lastReviewedAt))}" />
                </label>
                <label class="docs-field">
                    Change note
                    <input type="text" name="changeSummary" placeholder="What changed" />
                </label>
                <p class="docs-status" data-doc-settings-status></p>
                <button class="docs-btn docs-btn--primary" type="submit" style="margin-top:8px;">Save settings</button>
            </form>
        </div>
    `
        : "";

    const permissionsSection = canManage
        ? `
        <div class="docs-rail-card">
            <h4>Permissions</h4>
            <form data-permission-form>
                <div class="docs-form-grid" style="grid-template-columns: 1fr;">
                    <label class="docs-field">
                        Discord ID
                        <input type="text" name="targetId" placeholder="123456789012345678" />
                    </label>
                    <label class="docs-field">
                        Access level
                        <select name="accessLevel" data-select-panel>${buildPermissionOptions("comment")}</select>
                    </label>
                    <label class="docs-field">
                        Expires (optional)
                        <input type="date" name="expiresAt" />
                    </label>
                </div>
                <p class="docs-status" data-permission-status></p>
                <button class="docs-btn" type="submit" style="margin-top:10px;">Grant access</button>
            </form>
            <ul class="docs-meta-list" style="list-style:none;padding:0;margin-top:14px;">
                ${buildPermissionRows(document.permissions ?? []) || `<li class="docs-subtle">No additional permissions.</li>`}
            </ul>
        </div>
    `
        : "";

    const deletedBanner = isDeleted
        ? `<div class="docs-deleted-banner">
            <strong>This document is deleted.</strong>
            <span>It is hidden from the library and APIs until restored.</span>
            <button type="button" class="docs-btn docs-btn--primary" data-doc-restore-deleted>Restore document</button>
        </div>`
        : "";

    const chips = `
        <span class="docs-chip docs-chip--status-${escapeHtml(status.toLowerCase())}">${escapeHtml(status)}</span>
        <span class="docs-chip docs-chip--conf-${escapeHtml(confidentiality.toLowerCase())}">${escapeHtml(confidentiality)}</span>
        ${document.pinned ? `<span class="docs-chip docs-chip--pinned">Pinned</span>` : ""}
    `;

    const aboutCard = `
        <div class="docs-rail-card">
            <h4>About</h4>
            <dl class="docs-meta-list">
                ${metaRow("Department", departmentLabel)}
                ${metaRow("Status", status)}
                ${metaRow("Confidentiality", confidentiality)}
                ${metaRow("Audience", document.audience?.trim() || "All staff")}
                ${document.template ? metaRow("Template", document.template) : ""}
                ${metaRow("Updated", formatDocDate(document.updatedAt))}
                ${metaRow("Created", formatDocDate(document.createdAt))}
                ${metaRow("Creator", creatorLabel)}
                ${metaRow(
                    "Last reviewed",
                    document.lastReviewedAt ? formatDocDate(document.lastReviewedAt) : "Review pending"
                )}
                ${metaRow("Your access", accessLabel)}
            </dl>
            ${
                (document.tags ?? []).length
                    ? `<div class="docs-tag-row" style="margin-top:12px;">${(document.tags ?? [])
                          .map((tag) => `<span>${escapeHtml(tag)}</span>`)
                          .join("")}</div>`
                    : ""
            }
        </div>
    `;

    // Full-screen editor with a slide-over "Details" drawer holding every staff
    // panel (actions, settings, permissions, about, comments, sections,
    // history). Their inline-script hooks live inside the drawer DOM, so they
    // keep working; the drawer just relocates them off the writing surface.
    const body = `
        ${DOC_WORLD_STYLESHEET}
        ${pageStyles}
        ${engineMount}
        <button type="button" class="vd-iconbtn dw-staff-details" data-staff-details-open aria-haspopup="dialog" aria-controls="dw-staff-drawer" aria-label="Details" data-vd-tip="Details" data-vd-tip-pos="left">${UI_ICONS.info}</button>
        <div class="dw-staff-scrim" data-staff-scrim hidden></div>
        <aside class="dw-staff-drawer" id="dw-staff-drawer" data-staff-drawer role="dialog" aria-label="Document details" aria-hidden="true">
            <div class="dw-staff-drawer__head">
                <div class="dw-staff-drawer__lead">
                    <span class="dw-staff-drawer__eyebrow">${escapeHtml(departmentLabel)} &middot; Updated ${escapeHtml(formatDocDate(document.updatedAt))}</span>
                    <div class="docs-doc-topline">${chips}</div>
                </div>
                <button type="button" class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box dw-staff-drawer__close" data-staff-details-close aria-label="Close details" data-vd-tip="Close" data-vd-tip-pos="left">${UI_ICONS.close}</button>
            </div>
            <nav class="dw-staff-drawer__links" aria-label="Document navigation">
                <a href="/documents">All documents</a>
                <a href="/staff">Return to staff</a>
            </nav>
            ${deletedBanner}
            <div class="docs-rail-card">
                <h4>Actions</h4>
                <div class="docs-rail-actions">${railActions}</div>
                <p class="docs-status" data-action-status></p>
            </div>
            ${settingsCard}
            ${aboutCard}
            ${permissionsSection}
            ${commentsSection}
            ${sectionsSection}
            ${historySection}
        </aside>
        <script>
            ${documentPageScript({
                documentId: document.id,
                canEdit,
                canManage,
                canComment,
                isDeleted,
                pinned: document.pinned,
            })}
        </script>
        <script>
            (function () {
                var drawer = document.querySelector("[data-staff-drawer]");
                var scrim = document.querySelector("[data-staff-scrim]");
                var openBtn = document.querySelector("[data-staff-details-open]");
                if (!drawer || !openBtn) return;
                var lastFocus = null;
                function open() {
                    lastFocus = document.activeElement;
                    drawer.classList.add("is-open");
                    drawer.setAttribute("aria-hidden", "false");
                    if (scrim) {
                        scrim.hidden = false;
                        requestAnimationFrame(function () { scrim.classList.add("is-open"); });
                    }
                    var first = drawer.querySelector("[data-staff-details-close]");
                    if (first) first.focus();
                }
                function close() {
                    drawer.classList.remove("is-open");
                    drawer.setAttribute("aria-hidden", "true");
                    if (scrim) {
                        scrim.classList.remove("is-open");
                        setTimeout(function () { scrim.hidden = true; }, 220);
                    }
                    if (lastFocus && lastFocus.focus) lastFocus.focus();
                }
                openBtn.addEventListener("click", open);
                var closers = drawer.querySelectorAll("[data-staff-details-close]");
                for (var i = 0; i < closers.length; i++) closers[i].addEventListener("click", close);
                if (scrim) scrim.addEventListener("click", close);
                document.addEventListener("keydown", function (e) {
                    if (e.key === "Escape" && drawer.classList.contains("is-open")) {
                        e.stopPropagation();
                        close();
                    }
                });
            })();
        </script>
        ${DOC_WORLD_SCRIPT}
    `;

    return res.send(renderPage({ ...shell, body, csrfToken }));
}

const documentPageScript = (config: {
    documentId: string;
    canEdit: boolean;
    canManage: boolean;
    canComment: boolean;
    isDeleted: boolean;
    pinned: boolean;
}) => `
    ${DOCS_CLIENT_CORE}
    const CONFIG = ${toScriptJson(config)};
    const DEPARTMENT_KEYS = ${toScriptJson(STAFF_DEPARTMENT_KEYS)};
    const apiBase = "/api/documents/" + encodeURIComponent(CONFIG.documentId);

    const jsonRequest = async (url, options) => {
        const response = await fetch(url, Object.assign({
            headers: { "Content-Type": "application/json" },
            credentials: "include",
        }, options || {}));
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(payload && payload.error ? payload.error : "Request failed.");
        }
        return payload;
    };

    const actionStatus = document.querySelector("[data-action-status]");

    // ----- Rail actions (editing itself lives in the doc-world engine) -----
    document.querySelector("[data-doc-pin-toggle]")?.addEventListener("click", async () => {
        showStatus(actionStatus, CONFIG.pinned ? "Unpinning..." : "Pinning...", "neutral");
        try {
            await jsonRequest(apiBase, { method: "PUT", body: JSON.stringify({ pinned: !CONFIG.pinned }) });
            window.location.reload();
        } catch (error) {
            showStatus(actionStatus, error && error.message ? error.message : "Pin update failed.", "error");
        }
    });
    document.querySelector("[data-doc-archive]")?.addEventListener("click", async () => {
        showStatus(actionStatus, "Archiving...", "neutral");
        try {
            await jsonRequest(apiBase, {
                method: "PUT",
                body: JSON.stringify({ status: "Archived", changeSummary: "Archived from document page" }),
            });
            window.location.reload();
        } catch (error) {
            showStatus(actionStatus, error && error.message ? error.message : "Archive failed.", "error");
        }
    });
    document.querySelector("[data-doc-unarchive]")?.addEventListener("click", async () => {
        showStatus(actionStatus, "Restoring to active...", "neutral");
        try {
            await jsonRequest(apiBase, {
                method: "PUT",
                body: JSON.stringify({ status: "Active", changeSummary: "Unarchived from document page" }),
            });
            window.location.reload();
        } catch (error) {
            showStatus(actionStatus, error && error.message ? error.message : "Update failed.", "error");
        }
    });
    document.querySelector("[data-doc-delete]")?.addEventListener("click", async () => {
        const confirmed = await window.VinDialog.confirm({
            title: "Delete document",
            body: "Delete this document? It can be restored later by a manager.",
            danger: true,
            confirmLabel: "Delete",
        });
        if (!confirmed) return;
        showStatus(actionStatus, "Deleting...", "neutral");
        try {
            await jsonRequest(apiBase, { method: "DELETE" });
            window.location.href = "/documents";
        } catch (error) {
            showStatus(actionStatus, error && error.message ? error.message : "Delete failed.", "error");
        }
    });
    document.querySelectorAll("[data-doc-restore-deleted]").forEach((button) => {
        button.addEventListener("click", async () => {
            showStatus(actionStatus, "Restoring...", "neutral");
            try {
                await jsonRequest(apiBase + "/restore", { method: "POST", body: JSON.stringify({}) });
                window.location.reload();
            } catch (error) {
                showStatus(actionStatus, error && error.message ? error.message : "Restore failed.", "error");
            }
        });
    });

    // ----- Comments (all rendering escaped) -----
    const commentList = document.querySelector("[data-comment-list]");
    const renderCommentBody = (raw) => {
        const escaped = escHtml(raw);
        return escaped
            .split(" ")
            .map((part) => {
                if (part.startsWith("@") && part.length > 2) {
                    return '<span class="docs-mention">' + part + "</span>";
                }
                return part;
            })
            .join(" ");
    };
    const loadComments = async () => {
        if (!commentList) return;
        try {
            const payload = await jsonRequest(apiBase + "/comments", { method: "GET" });
            if (!payload.comments || !payload.comments.length) {
                commentList.innerHTML = '<p class="docs-subtle">No comments yet.</p>';
                return;
            }
            commentList.innerHTML = payload.comments
                .map((comment) => {
                    const created = comment.createdAt ? new Date(comment.createdAt).toLocaleString() : "";
                    return (
                        '<div class="docs-comment"><strong>' +
                        escHtml(comment.authorId || "Staff") +
                        "</strong><time>" +
                        escHtml(created) +
                        "</time><div>" +
                        renderCommentBody(comment.body || "") +
                        "</div></div>"
                    );
                })
                .join("");
        } catch (error) {
            commentList.innerHTML = '<p class="docs-subtle">Unable to load comments.</p>';
        }
    };
    loadComments();

    document.querySelector("[data-comment-form]")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const textarea = form.querySelector('textarea[name="body"]');
        const statusEl = form.querySelector("[data-comment-status]");
        if (!textarea) return;
        const body = textarea.value.trim();
        if (body.length < 3) {
            showStatus(statusEl, "Comment is too short.", "error");
            return;
        }
        showStatus(statusEl, "Posting...", "neutral");
        try {
            await jsonRequest(apiBase + "/comments", { method: "POST", body: JSON.stringify({ body }) });
            textarea.value = "";
            showStatus(statusEl, "", "neutral");
            loadComments();
        } catch (error) {
            showStatus(statusEl, error && error.message ? error.message : "Comment failed.", "error");
        }
    });

    // ----- Version history -----
    const historyList = document.querySelector("[data-history-list]");
    const loadHistory = async () => {
        if (!historyList) return;
        try {
            const payload = await jsonRequest(apiBase + "/revisions", { method: "GET" });
            if (!payload.revisions || !payload.revisions.length) {
                historyList.innerHTML = '<p class="docs-subtle">No revisions yet.</p>';
                return;
            }
            historyList.innerHTML = payload.revisions
                .map((revision) => {
                    const created = revision.createdAt ? new Date(revision.createdAt).toLocaleString() : "";
                    const summary = revision.changeSummary ? " &middot; " + escHtml(revision.changeSummary) : "";
                    return (
                        '<div class="docs-history-item"><span>v' +
                        escHtml(String(revision.version)) +
                        " &middot; " +
                        escHtml(created) +
                        summary +
                        "</span>" +
                        (CONFIG.canEdit
                            ? '<button type="button" class="vd-iconbtn vd-iconbtn--box" data-restore-revision="' +
                              escHtml(revision.id) +
                              '" aria-label="Restore this version" data-vd-tip="Restore this version">' +
                              (window.VinIcons && window.VinIcons.refresh ? window.VinIcons.refresh : "Restore") +
                              "</button>"
                            : "") +
                        "</div>"
                    );
                })
                .join("");
        } catch (error) {
            historyList.innerHTML = '<p class="docs-subtle">Unable to load history.</p>';
        }
    };
    loadHistory();

    historyList?.addEventListener("click", async (event) => {
        // closest(): the click may land on the icon svg inside the button.
        const origin = event.target instanceof Element ? event.target : null;
        const target = origin ? origin.closest("[data-restore-revision]") : null;
        if (!target) return;
        const revisionId = target.getAttribute("data-restore-revision");
        if (!revisionId) return;
        const confirmed = await window.VinDialog.confirm({
            title: "Restore version",
            body: "Restore this version? The block layout resets to the restored content.",
            confirmLabel: "Restore",
        });
        if (!confirmed) return;
        try {
            await jsonRequest(apiBase + "/revisions", { method: "POST", body: JSON.stringify({ revisionId }) });
            window.location.reload();
        } catch (error) {
            void window.VinDialog.alert({
                title: "Restore failed",
                body: error && error.message ? error.message : "Restore failed.",
                tone: "danger",
            });
        }
    });

    // ----- Sections (all rendering escaped) -----
    const sectionList = document.querySelector("[data-section-list]");
    const buildSectionCard = (section) => {
        const idAttr = escHtml(section.id || "");
        const meta =
            "Visibility: " + escHtml(section.visibility || "All") + " &middot; Order: " + escHtml(String(section.order || 0));
        if (!CONFIG.canEdit) {
            return (
                '<div class="docs-section-card"><h5>' +
                escHtml(section.title || "Untitled section") +
                '</h5><div class="docs-section-meta">' +
                meta +
                "</div><p>" +
                escHtml(section.content || "") +
                "</p></div>"
            );
        }
        return (
            '<div class="docs-section-card" data-section-id="' + idAttr + '">' +
            "<h5>" + escHtml(section.title || "Untitled section") + "</h5>" +
            '<div class="docs-section-meta">' + meta + "</div>" +
            '<label class="docs-field">Title<input type="text" name="title" value="' +
            escHtml(section.title || "") +
            '" /></label>' +
            '<label class="docs-field">Visibility<select name="visibility">' +
            '<option value="All"' + (section.visibility === "All" ? " selected" : "") + ">All document viewers</option>" +
            '<option value="Restricted"' + (section.visibility === "Restricted" ? " selected" : "") + ">Restricted</option>" +
            "</select></label>" +
            '<label class="docs-field">Allowed user IDs<input type="text" name="allowedUsers" value="' +
            escHtml((section.allowedUserIds || []).join(", ")) +
            '" /></label>' +
            '<label class="docs-field">Allowed departments<input type="text" name="allowedDepartments" value="' +
            escHtml((section.allowedDepartments || []).join(", ")) +
            '" /></label>' +
            '<label class="docs-field">Content<textarea name="content" rows="3">' +
            escHtml(section.content || "") +
            "</textarea></label>" +
            '<div style="display:flex;gap:8px;">' +
            '<button type="button" class="docs-btn" data-section-save="' + idAttr + '">Save</button>' +
            '<button type="button" class="docs-btn docs-btn--danger" data-section-delete="' + idAttr + '">Delete</button>' +
            "</div></div>"
        );
    };
    const loadSections = async () => {
        if (!sectionList) return;
        try {
            const payload = await jsonRequest(apiBase + "/sections", { method: "GET" });
            if (!payload.sections || !payload.sections.length) {
                sectionList.innerHTML = '<p class="docs-subtle">No sections yet.</p>';
                return;
            }
            sectionList.innerHTML = payload.sections.map(buildSectionCard).join("");
        } catch (error) {
            sectionList.innerHTML = '<p class="docs-subtle">Unable to load sections.</p>';
        }
    };
    loadSections();

    const normalizeDeptList = (value) =>
        parseIdList(value)
            .map((item) => item.toLowerCase())
            .filter((item) => DEPARTMENT_KEYS.indexOf(item) !== -1);

    document.querySelector("[data-section-create]")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const statusEl = form.querySelector("[data-section-status]");
        const payload = {
            title: form.title.value,
            content: form.content.value,
            visibility: form.visibility.value,
            allowedUsers: parseIdList(form.allowedUsers.value),
            allowedDepartments: normalizeDeptList(form.allowedDepartments.value),
        };
        showStatus(statusEl, "Creating section...", "neutral");
        try {
            await jsonRequest(apiBase + "/sections", { method: "POST", body: JSON.stringify(payload) });
            form.reset();
            showStatus(statusEl, "Section added.", "success");
            loadSections();
        } catch (error) {
            showStatus(statusEl, error && error.message ? error.message : "Section creation failed.", "error");
        }
    });

    sectionList?.addEventListener("click", async (event) => {
        const target = event.target;
        if (!(target instanceof HTMLElement)) return;
        const card = target.closest("[data-section-id]");
        if (!card) return;
        if (target.matches("[data-section-save]")) {
            const sectionId = target.getAttribute("data-section-save");
            if (!sectionId) return;
            const payload = {
                title: card.querySelector('input[name="title"]')?.value || "",
                content: card.querySelector('textarea[name="content"]')?.value || "",
                visibility: card.querySelector('select[name="visibility"]')?.value || "All",
                allowedUsers: parseIdList(card.querySelector('input[name="allowedUsers"]')?.value || ""),
                allowedDepartments: normalizeDeptList(card.querySelector('input[name="allowedDepartments"]')?.value || ""),
            };
            try {
                await jsonRequest(apiBase + "/sections/" + encodeURIComponent(sectionId), {
                    method: "PUT",
                    body: JSON.stringify(payload),
                });
                loadSections();
            } catch (error) {
                void window.VinDialog.alert({
                    title: "Section update failed",
                    body: error && error.message ? error.message : "Section update failed.",
                    tone: "danger",
                });
            }
        }
        if (target.matches("[data-section-delete]")) {
            const sectionId = target.getAttribute("data-section-delete");
            if (!sectionId) return;
            const confirmed = await window.VinDialog.confirm({
                title: "Delete section",
                body: "Delete this section?",
                danger: true,
                confirmLabel: "Delete",
            });
            if (!confirmed) return;
            try {
                await jsonRequest(apiBase + "/sections/" + encodeURIComponent(sectionId), { method: "DELETE" });
                loadSections();
            } catch (error) {
                void window.VinDialog.alert({
                    title: "Section delete failed",
                    body: error && error.message ? error.message : "Section delete failed.",
                    tone: "danger",
                });
            }
        }
    });

    // ----- Document settings (metadata editor) -----
    document.querySelector("[data-doc-settings]")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const statusEl = form.querySelector("[data-doc-settings-status]");
        const fieldValue = (name) => {
            const field = form.querySelector('[name="' + name + '"]');
            return field ? field.value : undefined;
        };
        const payload = {
            summary: fieldValue("summary") || "",
            confidentiality: fieldValue("confidentiality"),
            audience: fieldValue("audience") || "",
            tags: fieldValue("tags") || "",
            coverUrl: fieldValue("coverUrl") || "",
            template: fieldValue("template") || "",
            lastReviewedAt: fieldValue("lastReviewedAt") || "",
            changeSummary: fieldValue("changeSummary") || "",
        };
        const statusValue = fieldValue("status");
        if (statusValue) payload.status = statusValue;
        showStatus(statusEl, "Saving settings...", "neutral");
        try {
            await jsonRequest(apiBase, { method: "PUT", body: JSON.stringify(payload) });
            showStatus(statusEl, "Settings saved. Reloading...", "success");
            window.setTimeout(() => window.location.reload(), 600);
        } catch (error) {
            showStatus(statusEl, error && error.message ? error.message : "Save failed.", "error");
        }
    });

    // ----- Permissions console -----
    document.querySelector("[data-permission-form]")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const statusEl = form.querySelector("[data-permission-status]");
        const payload = {
            targetId: form.targetId.value,
            accessLevel: form.accessLevel.value,
            expiresAt: form.expiresAt.value || null,
        };
        showStatus(statusEl, "Saving...", "neutral");
        try {
            await jsonRequest(apiBase + "/permissions", { method: "POST", body: JSON.stringify(payload) });
            showStatus(statusEl, "Access saved. Reloading...", "success");
            window.setTimeout(() => window.location.reload(), 700);
        } catch (error) {
            showStatus(statusEl, error && error.message ? error.message : "Update failed.", "error");
        }
    });

    document.addEventListener("click", async (event) => {
        // closest(): the click may land on the icon svg inside the button.
        const origin = event.target instanceof Element ? event.target : null;
        const control = origin
            ? origin.closest("[data-permission-save], [data-permission-revoke]")
            : null;
        if (!control) return;
        const row = control.closest("[data-permission-row]");
        if (!row) return;
        const targetId = row.getAttribute("data-permission-user");
        if (!targetId) return;
        const isRevoke = control.matches("[data-permission-revoke]");
        const payload = {
            targetId,
            accessLevel: row.querySelector('select[name="permissionLevel"]')?.value || "view",
            expiresAt: row.querySelector('input[name="permissionExpires"]')?.value || null,
        };
        try {
            await jsonRequest(apiBase + "/permissions", {
                method: isRevoke ? "DELETE" : "POST",
                body: JSON.stringify(payload),
            });
            if (isRevoke) {
                row.remove();
            }
        } catch (error) {
            void window.VinDialog.alert({
                title: "Permission update failed",
                body: error && error.message ? error.message : "Permission update failed.",
                tone: "danger",
            });
        }
    });
`;
