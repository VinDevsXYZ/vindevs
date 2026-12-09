import { escapeHtml } from "@utils/render";
import {
    DOCUMENT_PERMISSION_LEVELS,
    type DocumentPermissionLevel,
} from "@/services/DocumentService";

// Leading underscore keeps this file out of the lazy file router.

export const DOC_PERMISSION_LABELS: Record<DocumentPermissionLevel, string> = {
    view: "View only",
    comment: "Can comment",
    edit: "Can edit",
    manage: "Full manage",
};

export const buildPermissionOptions = (selected: DocumentPermissionLevel = "view") =>
    DOCUMENT_PERMISSION_LEVELS.map(
        (level) =>
            `<option value="${level}" ${
                level === selected ? "selected" : ""
            }>${escapeHtml(DOC_PERMISSION_LABELS[level])}</option>`
    ).join("");

export const formatDocDate = (value?: Date | string | null) => {
    if (!value) return "Unknown";
    const date = typeof value === "string" ? new Date(value) : value;
    return Number.isNaN(date.getTime())
        ? "Unknown"
        : date.toLocaleString("en-US", { hour12: true });
};

export const formatDocDateInput = (value?: Date | string | null) => {
    if (!value) return "";
    const date = typeof value === "string" ? new Date(value) : value;
    return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
};

// Document Worlds assets (shared with the workspace product). The workspace
// doc routes import this constant for their doc-world.{css,js} links too, so
// bumping here cache-busts the engine everywhere.
export const DOC_WORLD_ASSET_VERSION = "20260812-visual-a";
export const DOC_WORLD_STYLESHEET = `<link rel="stylesheet" href="/ux/doc-world.css?v=${DOC_WORLD_ASSET_VERSION}" />`;
export const DOC_WORLD_SCRIPT = `<script defer src="/ux/doc-world.js?v=${DOC_WORLD_ASSET_VERSION}"></script>`;

// JSON destined for inline <script> blocks: neutralize `</script>` breakouts
// and JS line separators.
export const toScriptJson = (value: unknown) =>
    JSON.stringify(value ?? null)
        .replace(/</g, "\\u003c")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

export const DOCS_TEMPLATE_LIBRARY: Record<string, string> = {
    "Standard Operating Procedure":
        "<h3>Purpose</h3><p>Explain why this process exists.</p><h3>Scope</h3><p>Who should follow this SOP.</p><h3>Steps</h3><ol><li>Step one</li><li>Step two</li></ol><h3>Escalation</h3><p>Who to contact if issues appear.</p>",
    "Policy & Rules":
        "<h3>Policy statement</h3><p>Summary of the policy.</p><h3>Rules</h3><ul><li>Rule one</li><li>Rule two</li></ul><h3>Enforcement</h3><p>How violations are handled.</p>",
    "Checklist":
        "<h3>Checklist</h3><ul><li>Item one</li><li>Item two</li><li>Item three</li></ul>",
    "Incident Playbook":
        "<h3>Trigger</h3><p>What starts this playbook.</p><h3>Immediate actions</h3><ol><li>First response</li><li>Containment</li></ol><h3>Communication</h3><p>Who gets notified.</p>",
    "Training Outline":
        "<h3>Training goals</h3><p>What the team will learn.</p><h3>Modules</h3><ol><li>Module 1</li><li>Module 2</li></ol><h3>Resources</h3><p>Links or assets.</p>",
};

// Shared contenteditable toolbar. Buttons carry data-editor-command and are
// wired by initDocsToolbar in DOCS_CLIENT_CORE.
export const renderEditorToolbar = (options?: { extraButtons?: string }) => {
    const group = (
        entries: Array<{ command: string; label: string; value?: string; title?: string }>
    ) =>
        `<div class="docs-toolbar-group">${entries
            .map(
                (entry) =>
                    `<button type="button" data-editor-command="${escapeHtml(entry.command)}"${
                        entry.value ? ` data-editor-value="${escapeHtml(entry.value)}"` : ""
                    }${
                        // VinTip hover label, native title is banned on controls.
                        entry.title
                            ? ` aria-label="${escapeHtml(entry.title)}" data-vd-tip="${escapeHtml(entry.title)}"`
                            : ""
                    }>${entry.label}</button>`
            )
            .join("")}</div>`;
    return `
        <div class="docs-editor-toolbar" data-docs-toolbar>
            ${group([
                { command: "bold", label: "<strong>B</strong>", title: "Bold" },
                { command: "italic", label: "<em>I</em>", title: "Italic" },
                { command: "underline", label: "<u>U</u>", title: "Underline" },
                {
                    command: "strikeThrough",
                    label: "<span style='text-decoration:line-through;'>S</span>",
                    title: "Strikethrough",
                },
            ])}
            ${group([
                { command: "formatBlock", label: "H1", value: "H1" },
                { command: "formatBlock", label: "H2", value: "H2" },
                { command: "formatBlock", label: "H3", value: "H3" },
                { command: "formatBlock", label: "P", value: "P" },
            ])}
            ${group([
                { command: "insertUnorderedList", label: "&bull; List", title: "Bulleted list" },
                { command: "insertOrderedList", label: "1. List", title: "Numbered list" },
                { command: "indent", label: "Indent" },
                { command: "outdent", label: "Outdent" },
            ])}
            ${group([
                { command: "justifyLeft", label: "Left" },
                { command: "justifyCenter", label: "Center" },
                { command: "justifyRight", label: "Right" },
            ])}
            ${group([
                { command: "createLink", label: "Link" },
                { command: "unlink", label: "Unlink" },
                { command: "insertHorizontalRule", label: "Divider" },
                { command: "removeFormat", label: "Clear" },
            ])}
            ${options?.extraButtons ?? ""}
        </div>
    `;
};

export const renderDocsMasthead = (options: {
    context: string;
    links: Array<{ label: string; href: string }>;
    actions?: string;
}) => `
    <header class="docs-masthead">
        <div class="docs-masthead__brand">
            <span class="docs-masthead__mark">Docs</span>
            <span class="docs-masthead__dot" aria-hidden="true">&middot;</span>
            <span class="docs-masthead__org">VinDevs</span>
        </div>
        <div class="docs-masthead__context">${options.context}</div>
        <nav class="docs-masthead__links">
            ${options.actions ?? ""}
            ${options.links
                .map(
                    (link) =>
                        `<a class="docs-btn docs-btn--quiet" href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a>`
                )
                .join("")}
        </nav>
    </header>
`;

// Base design system for both Docs pages. Developer OS look: token-driven
// charcoal surfaces + electric-blue accent (gold is reserved for premium and
// nothing here is premium). Class names are kept for client-JS hooks.
export const DOCS_BASE_STYLES = `
    body.vd-immersive {
        background: var(--ds-canvas, #101318);
    }
    .docs-app {
        min-height: 100vh;
        min-height: 100dvh;
        display: flex;
        flex-direction: column;
        color: var(--ds-text);
        font-family: var(--font-sans);
    }
    .docs-masthead {
        display: flex;
        align-items: center;
        gap: 18px;
        flex-wrap: wrap;
        padding: 12px clamp(16px, 3vw, 32px);
        border-bottom: 1px solid var(--ds-border);
        background: var(--bg-glass, var(--ds-canvas-raised));
        backdrop-filter: blur(14px);
        position: sticky;
        top: 0;
        z-index: 30;
    }
    .docs-masthead__brand {
        display: inline-flex;
        align-items: baseline;
        gap: 8px;
        font-family: var(--font-display, inherit);
        font-weight: 600;
        font-size: 1rem;
        letter-spacing: 0.01em;
    }
    .docs-masthead__mark {
        color: var(--ds-accent);
    }
    .docs-masthead__dot {
        color: var(--ds-text-muted);
    }
    .docs-masthead__org {
        color: var(--ds-text-subtle);
    }
    .docs-masthead__context {
        font-size: 0.82rem;
        color: var(--ds-text-muted);
        flex: 1 1 auto;
        min-width: 160px;
    }
    .docs-masthead__links {
        display: inline-flex;
        gap: 8px;
        flex-wrap: wrap;
        align-items: center;
    }
    .docs-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 8px 14px;
        border-radius: var(--ds-radius-md);
        border: 1px solid var(--ds-border);
        background: var(--ds-surface);
        color: var(--ds-text);
        font-size: 0.85rem;
        font-family: inherit;
        text-decoration: none;
        cursor: pointer;
        transition: border-color var(--motion-duration-short) var(--motion-ease-standard),
            background var(--motion-duration-short) var(--motion-ease-standard),
            color var(--motion-duration-short) var(--motion-ease-standard);
    }
    .docs-btn:hover {
        border-color: var(--ds-border-strong);
        background: var(--ds-surface-hover);
    }
    .docs-btn:focus-visible {
        outline: 2px solid var(--ds-accent);
        outline-offset: 2px;
    }
    .docs-btn--quiet {
        background: transparent;
        border-color: transparent;
        color: var(--ds-text-subtle);
    }
    .docs-btn--quiet:hover {
        border-color: var(--ds-border);
        color: var(--ds-text);
    }
    .docs-btn--primary {
        background: var(--ds-accent);
        border-color: var(--ds-accent);
        color: var(--ds-accent-ink);
        font-weight: 600;
    }
    .docs-btn--primary:hover {
        background: var(--ds-accent-hover, var(--ds-accent));
        border-color: var(--ds-accent-hover, var(--ds-accent));
        color: var(--ds-accent-ink);
    }
    .docs-btn--danger {
        border-color: color-mix(in srgb, var(--ds-danger) 40%, transparent);
        color: var(--ds-danger);
    }
    .docs-btn--danger:hover {
        border-color: var(--ds-danger);
        background: color-mix(in srgb, var(--ds-danger) 10%, transparent);
        color: var(--ds-danger);
    }
    .docs-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 10px;
        border-radius: var(--ds-radius-sm, 3px);
        border: 1px solid var(--ds-border);
        background: var(--ds-surface);
        color: var(--ds-text-subtle);
        font-size: 0.72rem;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        white-space: nowrap;
    }
    .docs-chip--status-draft { border-color: color-mix(in srgb, var(--ds-warning) 45%, transparent); color: var(--ds-warning); }
    .docs-chip--status-active { border-color: color-mix(in srgb, var(--ds-success) 45%, transparent); color: var(--ds-success); }
    .docs-chip--status-archived { color: var(--ds-text-muted); }
    .docs-chip--conf-internal { border-color: color-mix(in srgb, var(--ds-accent) 45%, transparent); color: var(--ds-accent); }
    .docs-chip--conf-restricted { border-color: color-mix(in srgb, var(--ds-danger) 45%, transparent); color: var(--ds-danger); }
    .docs-chip--conf-public { color: var(--ds-text-subtle); }
    .docs-chip--pinned { border-color: color-mix(in srgb, var(--ds-accent) 55%, transparent); color: var(--ds-accent); }
    .docs-field {
        display: flex;
        flex-direction: column;
        gap: 6px;
        font-size: 0.8rem;
        color: var(--ds-text-subtle);
    }
    .docs-field input,
    .docs-field textarea,
    .docs-field select {
        border-radius: var(--ds-radius-md);
        border: 1px solid var(--ds-border);
        background: var(--ds-canvas);
        color: var(--ds-text);
        padding: 9px 12px;
        font-family: inherit;
        font-size: 0.9rem;
    }
    .docs-field input:focus,
    .docs-field textarea:focus,
    .docs-field select:focus {
        outline: none;
        border-color: var(--ds-accent);
    }
    .docs-form-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
        gap: 12px;
    }
    .docs-editor-toolbar {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        padding: 8px;
        border-radius: var(--ds-radius-md);
        border: 1px solid var(--ds-border);
        background: var(--ds-canvas-raised);
        position: sticky;
        top: 66px;
        z-index: 5;
        backdrop-filter: blur(12px);
    }
    .docs-toolbar-group {
        display: inline-flex;
        gap: 4px;
        padding: 3px;
        border-radius: var(--ds-radius-sm);
        border: 1px solid var(--ds-border);
    }
    .docs-editor-toolbar button {
        min-height: 30px;
        padding: 4px 10px;
        border-radius: var(--ds-radius-sm);
        border: 1px solid transparent;
        background: transparent;
        color: var(--ds-text-subtle);
        font-family: inherit;
        font-size: 0.8rem;
        cursor: pointer;
    }
    .docs-editor-toolbar button:hover {
        border-color: var(--ds-border-strong);
        background: var(--ds-surface-hover);
        color: var(--ds-text);
    }
    .docs-editor {
        min-height: 320px;
        border: 1px solid var(--ds-border);
        border-radius: var(--ds-radius-lg);
        padding: 24px clamp(16px, 3vw, 36px);
        background: var(--ds-canvas-raised);
        color: var(--ds-text);
        font-size: 1rem;
        line-height: 1.7;
        outline: none;
    }
    .docs-editor:empty:before {
        content: attr(data-placeholder);
        opacity: 0.45;
        display: block;
    }
    .docs-editor:focus {
        border-color: var(--ds-accent);
    }
    .docs-prose :where(h1, h2, h3, h4) {
        color: var(--ds-text);
        line-height: 1.18;
        margin: 1.2em 0 0.45em;
    }
    .docs-prose :where(h1) { font-size: 1.7rem; }
    .docs-prose :where(h2) { font-size: 1.35rem; }
    .docs-prose :where(h3) { font-size: 1.12rem; }
    .docs-prose :where(p, li) {
        max-width: 74ch;
        line-height: 1.72;
    }
    .docs-prose :where(ul, ol) { padding-left: 1.4em; }
    .docs-prose :where(blockquote) {
        margin: 1em 0;
        padding: 10px 16px;
        border: 1px solid var(--ds-border-strong);
        background: var(--ds-surface);
        border-radius: var(--ds-radius-md);
        color: var(--ds-text-subtle);
    }
    .docs-prose :where(pre) {
        padding: 14px;
        border-radius: var(--ds-radius-md);
        border: 1px solid var(--ds-border);
        background: var(--ds-canvas);
        overflow-x: auto;
        font-size: 0.88rem;
    }
    .docs-prose :where(code) {
        font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
        font-size: 0.9em;
        background: var(--ds-surface);
        border-radius: var(--ds-radius-sm);
        padding: 1px 5px;
    }
    .docs-prose :where(pre code) {
        background: transparent;
        padding: 0;
    }
    .docs-prose :where(img) {
        max-width: 100%;
        border-radius: var(--ds-radius-md);
    }
    .docs-prose :where(hr) {
        border: 0;
        border-top: 1px solid var(--ds-border);
        margin: 1.4em 0;
    }
    .docs-prose :where(table) {
        border-collapse: collapse;
        width: 100%;
        margin: 1em 0;
        font-size: 0.92rem;
    }
    .docs-prose :where(th, td) {
        border: 1px solid var(--ds-border);
        padding: 8px 10px;
        text-align: left;
    }
    .docs-prose :where(th) {
        background: var(--ds-surface);
    }
    .docs-prose :where(a) {
        color: var(--ds-accent);
    }
    .docs-status {
        font-size: 0.83rem;
        margin: 8px 0 0;
        display: none;
    }
    .docs-empty {
        color: var(--ds-text-muted);
        font-size: 0.88rem;
    }
    @media (max-width: 720px) {
        .docs-masthead__context { order: 3; flex-basis: 100%; }
    }
    /* Mobile: component inputs set their own sub-16px font-size, so the
       shell's generic 16px rule can't reach them, raise them here or iOS
       zooms the page on focus. */
    @media (max-width: 760px) {
        .docs-field input,
        .docs-field textarea,
        .docs-field select {
            font-size: 16px;
        }
    }
    /* Coarse pointers: grow the small chrome controls to a 44px tap target
       (padding only, the label/glyph keeps its size). */
    @media (pointer: coarse) {
        .docs-btn {
            min-height: 44px;
        }
        .docs-editor-toolbar button {
            min-height: 44px;
            padding-left: 12px;
            padding-right: 12px;
        }
    }
`;

// Shared client-side helpers. Every renderer built on top of this MUST route
// untrusted values through escHtml before touching innerHTML.
export const DOCS_CLIENT_CORE = `
    const escHtml = (value) => String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    const showStatus = (element, text, tone) => {
        if (!element) return;
        element.textContent = text || "";
        element.style.display = text ? "block" : "none";
        element.style.color = tone === "error" ? "var(--ds-danger)" : tone === "success" ? "var(--ds-success)" : "var(--ds-text-subtle)";
    };
    const parseIdList = (value) => {
        if (!value) return [];
        return String(value)
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean);
    };
    const initDocsToolbar = (scope, resolveEditor) => {
        if (!scope) return;
        scope.querySelectorAll("[data-editor-command]").forEach((button) => {
            button.addEventListener("click", async () => {
                const editorEl = resolveEditor();
                if (!editorEl) return;
                editorEl.focus();
                const command = button.getAttribute("data-editor-command");
                const value = button.getAttribute("data-editor-value");
                if (!command) return;
                if (command === "createLink") {
                    const url = await window.VinDialog.prompt({
                        title: "Insert link",
                        label: "Link URL",
                        placeholder: "https://... or /path",
                        required: true,
                    });
                    editorEl.focus();
                    if (url && (/^https?:\\/\\//i.test(url) || (url.startsWith("/") && !url.startsWith("//")))) {
                        document.execCommand("createLink", false, url);
                    }
                    return;
                }
                if (command === "formatBlock" && value) {
                    document.execCommand("formatBlock", false, value);
                    return;
                }
                document.execCommand(command);
            });
        });
    };
`;
