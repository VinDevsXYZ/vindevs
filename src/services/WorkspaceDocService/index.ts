import { Prisma } from "@/utils/prisma";
import { escapeHtml } from "@/utils/render";

/** Owner-scoped documents authored in the Workspaces document creator.
 *  Content is sanitized HTML produced by the client editor. */

const TITLE_MAX = 160;
const CONTENT_MAX = 200_000;
const SUMMARY_MAX = 400;

export type WorkspaceDocumentRecord = {
    id: string;
    ownerId: string;
    // Org ownership fields are nullable and absent on legacy rows, always
    // read with `?? null`, never use in a where clause.
    ownerOrgId?: string | null;
    orgProjectId?: string | null;
    workspaceId: string | null;
    parentId: string | null;
    title: string;
    icon: string | null;
    coverUrl: string | null;
    summary: string | null;
    content: string;
    // Document Worlds fields, legacy rows return undefined for these, so
    // serialize with `?? null` and never use them in a where clause.
    docType: string | null;
    atmosphere: string | null;
    blocksJson: string | null;
    pinnedAt: Date | string | null;
    archivedAt: Date | string | null;
    createdAt: Date | string;
    updatedAt: Date | string;
};

const cleanTitle = (value: unknown) => {
    const text =
        typeof value === "string"
            ? value.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX)
            : "";
    return text || "Untitled document";
};

// Allowlist sanitizer. A blocklist over raw-injected HTML is bypassable
// (e.g. `<svg/onload=…>` uses `/` as the attribute separator, dodging any
// whitespace-anchored on-handler strip), so instead: drop every tag not on
// the allowlist and strip ALL attributes except a scheme-validated href on
// <a>. That neutralizes event handlers regardless of separator, plus
// style/data:/javascript: vectors, without trusting a denylist.
const ALLOWED_TAGS = new Set([
    "p", "br", "h1", "h2", "h3", "h4", "strong", "b", "em", "i", "u", "s",
    "strike", "ul", "ol", "li", "blockquote", "pre", "code", "hr", "a",
    "div", "span", "table", "thead", "tbody", "tr", "th", "td",
]);
// A tiny whitelist of structural class tokens the editor emits for rich
// blocks. Everything else (inline styles, arbitrary classes) is dropped.
const ALLOWED_CLASSES = new Set([
    "doc-callout", "doc-check", "doc-toggle", "doc-toggle-title",
    "doc-toggle-body", "dw-mention",
]);
const DANGEROUS_BLOCK =
    /<\s*(script|style|iframe|object|embed|svg|math|template|noscript|link|meta|base)\b[\s\S]*?<\s*\/\s*\1\s*>/gi;
const DANGEROUS_OPEN =
    /<\s*(script|style|iframe|object|embed|svg|math|template|noscript|link|meta|base)\b[^>]*>/gi;
const SAFE_URL = /^(https?:\/\/|mailto:|\/|#)/i;

const decodeEntities = (value: string) =>
    value
        .replace(/&#x([0-9a-f]+);/gi, (_, h) =>
            String.fromCharCode(parseInt(h, 16))
        )
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
        .replace(/&colon;/gi, ":")
        .replace(/&Tab;|&NewLine;/gi, "")
        .replace(/\s+/g, "");

const safeHref = (attrs: string) => {
    const match = attrs.match(
        /href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i
    );
    if (!match) return null;
    const raw = (match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (!SAFE_URL.test(decodeEntities(raw))) return null;
    // Re-escape so the value cannot break out of the attribute.
    return raw
        .replace(/"/g, "%22")
        .replace(/</g, "%3C")
        .replace(/>/g, "%3E");
};

const safeClass = (attrs: string) => {
    const match = attrs.match(/class\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!match) return "";
    const raw = match[2] ?? match[3] ?? match[4] ?? "";
    const tokens = raw
        .split(/\s+/)
        .filter((t) => ALLOWED_CLASSES.has(t));
    return tokens.length ? ` class="${tokens.join(" ")}"` : "";
};

export const sanitizeDocumentHtml = (value: unknown) => {
    if (typeof value !== "string") return "";
    return value
        .slice(0, CONTENT_MAX)
        .replace(DANGEROUS_BLOCK, "")
        .replace(DANGEROUS_OPEN, "")
        .replace(
            /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g,
            (_, slash: string, tag: string, attrs: string) => {
                const name = tag.toLowerCase();
                if (!ALLOWED_TAGS.has(name)) return "";
                if (slash) return `</${name}>`;
                if (name === "a") {
                    const href = safeHref(attrs);
                    return href
                        ? `<a href="${href}"${safeClass(attrs)} rel="noopener nofollow" target="_blank">`
                        : "<a>";
                }
                // li may carry a validated data-checked flag for checklists.
                let extra = safeClass(attrs);
                if (name === "li" && /data-checked\s*=\s*["']?true/i.test(attrs)) {
                    extra += ' data-checked="true"';
                }
                return `<${name}${extra}>`;
            }
        );
};

const deriveSummary = (html: string) => {
    const text = html
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    return text ? text.slice(0, SUMMARY_MAX) : null;
};

export const listWorkspaceDocuments = async (
    ownerId: string,
    options?: { workspaceId?: string | null }
) => {
    // No `take` on the query: archiving force-stamps @updatedAt, so archived
    // docs sort to the top, a pre-filter cap would let them crowd active
    // docs out of the window. VinDB null-filters are unreliable, so filter
    // archived/workspace in memory, then cap the active result.
    const docs = (await Prisma.workspaceDocument.findMany({
        where: { ownerId },
        orderBy: { updatedAt: "desc" },
    })) as WorkspaceDocumentRecord[];
    return docs
        .filter((doc) => {
            if (doc.archivedAt) return false;
            if (
                options?.workspaceId &&
                doc.workspaceId !== options.workspaceId
            ) {
                return false;
            }
            return true;
        })
        .slice(0, 500);
};

export const getWorkspaceDocument = async (
    id: string,
    ownerId: string
): Promise<WorkspaceDocumentRecord | null> => {
    const doc = (await Prisma.workspaceDocument.findUnique({
        where: { id },
    })) as WorkspaceDocumentRecord | null;
    if (!doc || doc.ownerId !== ownerId || doc.archivedAt) return null;
    return doc;
};

const cleanIcon = (value: unknown) =>
    typeof value === "string" && value.trim()
        ? value.trim().slice(0, 8)
        : null;

// Cover is a preset gradient token (grad:1..8), a same-origin path, or an
// external https image URL. Anything else is rejected.
const cleanCover = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return null;
    const raw = value.trim().slice(0, 500);
    if (/^grad:[1-8]$/.test(raw)) return raw;
    // Reject quotes/parens/angle brackets/whitespace so the value can never
    // break out of the `background-image:url('…')` CSS it is rendered into
    // (HTML entity-encoding revives quotes inside a style attribute).
    if (/['"()<>\s\\]/.test(raw)) return null;
    return /^(https?:\/\/|\/)/i.test(raw) ? raw : null;
};

export const createWorkspaceDocument = async (options: {
    ownerId: string;
    title?: string;
    content?: string;
    icon?: string | null;
    coverUrl?: string | null;
    workspaceId?: string | null;
    parentId?: string | null;
    // Org ownership: ownerId stays the human creator (so they keep edit
    // access), ownerOrgId tags the doc as belonging to the organization and
    // makes it appear in the org HQ. orgProjectId optionally groups it.
    ownerOrgId?: string | null;
    orgProjectId?: string | null;
}) => {
    const content = sanitizeDocumentHtml(options.content ?? "");
    return (await Prisma.workspaceDocument.create({
        data: {
            ownerId: options.ownerId,
            ownerOrgId: options.ownerOrgId ?? null,
            orgProjectId: options.orgProjectId ?? null,
            workspaceId: options.workspaceId ?? null,
            parentId: options.parentId ?? null,
            title: cleanTitle(options.title),
            icon: cleanIcon(options.icon),
            coverUrl: cleanCover(options.coverUrl),
            content,
            summary: deriveSummary(content),
        },
    })) as WorkspaceDocumentRecord;
};

export const updateWorkspaceDocument = async (options: {
    id: string;
    ownerId: string;
    title?: string;
    content?: string;
    icon?: string | null;
    coverUrl?: string | null;
}) => {
    const existing = await getWorkspaceDocument(options.id, options.ownerId);
    if (!existing) return null;

    const data: Record<string, unknown> = {};
    if (options.title !== undefined) data.title = cleanTitle(options.title);
    if (options.content !== undefined) {
        const content = sanitizeDocumentHtml(options.content);
        data.content = content;
        data.summary = deriveSummary(content);
    }
    if (options.icon !== undefined) data.icon = cleanIcon(options.icon);
    if (options.coverUrl !== undefined) {
        data.coverUrl = cleanCover(options.coverUrl);
    }
    if (!Object.keys(data).length) return existing;

    return (await Prisma.workspaceDocument.update({
        where: { id: existing.id },
        data,
    })) as WorkspaceDocumentRecord;
};

/** Direct child pages of a document (for nested-page navigation). */
export const listChildDocuments = async (parentId: string, ownerId: string) => {
    const docs = (await Prisma.workspaceDocument.findMany({
        where: { ownerId },
        orderBy: { updatedAt: "desc" },
    })) as WorkspaceDocumentRecord[];
    return docs.filter((d) => !d.archivedAt && d.parentId === parentId);
};

export const archiveWorkspaceDocument = async (id: string, ownerId: string) => {
    const existing = await getWorkspaceDocument(id, ownerId);
    if (!existing) return false;
    await Prisma.workspaceDocument.update({
        where: { id: existing.id },
        data: { archivedAt: new Date() },
    });
    return true;
};

export const countWorkspaceDocuments = async (ownerId: string) => {
    const docs = await listWorkspaceDocuments(ownerId);
    return docs.length;
};

/* ---- Document Worlds (v2 block payload) --------------------------------- */

export type DocWorldBlock = {
    id: string;
    type: string;
    html: string;
    meta: Record<string, unknown>;
    order: number;
    x: number;
    y: number;
    w: number;
};

export type DocWorldEdge = {
    from: string;
    to: string;
    label: string;
};

export type DocWorldMention = {
    kind: string;
    id: string;
    label: string;
};

export type DocWorldPayload = {
    v: 2;
    view: string;
    camera: { x: number; y: number; z: number };
    blocks: DocWorldBlock[];
    edges: DocWorldEdge[];
    mentions: DocWorldMention[];
};

export const DOC_TYPE_KEYS: readonly string[] = [
    "brainstorm", "meeting", "research", "story", "project-plan",
    "game-design", "script", "study-notes", "wiki", "journal",
    "ai-conversation", "knowledge-base", "mind-map", "whiteboard",
    "tech-doc", "listing", "portfolio", "contract", "proposal", "changelog",
];

export const ATMOSPHERE_KEYS: readonly string[] = [
    "minimal", "library", "cyber-lab", "command", "coffee",
    "forest", "night-city", "paper", "office", "luxury",
];

const DOC_WORLD_VIEWS = new Set(["doc", "canvas", "outline", "board"]);
const DOC_BLOCK_TYPES = new Set([
    "text", "heading", "todo", "code", "sticky", "callout", "quote",
    "divider", "table", "image", "embed", "frame", "model3d",
]);
const BLOCK_ID_PATTERN = /^b_[a-z0-9]{4,16}$/;
const BLOCKS_MAX = 600;
const BLOCK_HTML_MAX = 40_000;
const EDGES_MAX = 400;
const EDGE_LABEL_MAX = 80;
const MENTIONS_MAX = 100;
const MENTION_ID_MAX = 128;
const MENTION_LABEL_MAX = 120;
const PAYLOAD_TOTAL_MAX = 400_000;
const COORD_MAX = 200_000;

const clampNumber = (
    value: unknown,
    min: number,
    max: number,
    fallback: number,
    round = false
) => {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) return fallback;
    const clamped = Math.min(max, Math.max(min, n));
    return round ? Math.round(clamped) : clamped;
};

export const cleanShortText = (value: unknown, max: number) =>
    typeof value === "string"
        ? value.replace(/\s+/g, " ").trim().slice(0, max)
        : "";

// Image/embed URLs share the coverUrl character rules (no quotes, parens,
// angle brackets, or whitespace) but never accept gradient tokens.
export const cleanBlockUrl = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return null;
    const raw = value.trim().slice(0, 500);
    if (/['"()<>\s\\]/.test(raw)) return null;
    return /^(https?:\/\/|\/)/i.test(raw) ? raw : null;
};

// Per-type meta whitelist; every unknown key is dropped. The `ai` flag is
// preserved across all types so Astral attribution survives round-trips.
const cleanBlockMeta = (
    type: string,
    value: unknown
): Record<string, unknown> => {
    const raw = (
        value && typeof value === "object" && !Array.isArray(value)
            ? value
            : {}
    ) as Record<string, unknown>;
    const meta: Record<string, unknown> = {};
    if (raw.ai === true) meta.ai = true;
    switch (type) {
        case "heading":
            meta.level = clampNumber(raw.level, 1, 3, 2, true);
            break;
        case "todo":
            meta.checked = raw.checked === true;
            meta.status =
                raw.status === "doing" || raw.status === "done"
                    ? raw.status
                    : "todo";
            break;
        case "code": {
            const lang =
                typeof raw.lang === "string" ? raw.lang.toLowerCase() : "";
            if (lang && /^[a-z0-9+#.-]{1,24}$/.test(lang)) meta.lang = lang;
            break;
        }
        case "sticky":
            meta.color = clampNumber(raw.color, 1, 6, 1, true);
            break;
        case "callout":
            meta.tone =
                raw.tone === "warn" || raw.tone === "success"
                    ? raw.tone
                    : "info";
            break;
        case "image": {
            const url = cleanBlockUrl(raw.url);
            if (url) meta.url = url;
            break;
        }
        case "embed": {
            const url = cleanBlockUrl(raw.url);
            if (url) meta.url = url;
            const title = cleanShortText(raw.title, 160);
            if (title) meta.title = title;
            const category = cleanShortText(raw.category, 40);
            if (category) meta.category = category;
            break;
        }
        case "model3d": {
            const url = cleanBlockUrl(raw.url);
            if (url) meta.url = url;
            const title = cleanShortText(raw.title, 160);
            if (title) meta.title = title;
            if (Array.isArray(raw.pins)) {
                meta.pins = raw.pins.slice(0, 30).flatMap((p) => {
                    if (!p || typeof p !== "object") return [];
                    const row = p as Record<string, unknown>;
                    const text = cleanShortText(row.text, 300);
                    const author = cleanShortText(row.author, 80) || "Member";
                    if (!text) return [];
                    return [
                        {
                            id: cleanShortText(row.id, 64) || `pin_${meta.title?.toString().length ?? 1}_${Math.random().toString(36).slice(2, 8)}`,
                            x: clampNumber(row.x, 4, 96, 50, true),
                            y: clampNumber(row.y, 4, 96, 50, true),
                            author,
                            text,
                        },
                    ];
                });
            }
            break;
        }
        case "frame": {
            const title = cleanShortText(raw.title, 120);
            if (title) meta.title = title;
            meta.h = clampNumber(raw.h, 80, 4000, 320, true);
            break;
        }
        default:
            break;
    }
    return meta;
};

/** Defensive normalization of an untrusted client payload. Returns null for
 *  anything that is not a v2 world; clamps/drops instead of throwing. */
export const normalizeDocWorldPayload = (
    value: unknown
): DocWorldPayload | null => {
    try {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
            return null;
        }
        const raw = value as Record<string, unknown>;
        if (Number(raw.v) !== 2) return null;
        if (!Array.isArray(raw.blocks)) return null;

        const view =
            typeof raw.view === "string" && DOC_WORLD_VIEWS.has(raw.view)
                ? raw.view
                : "doc";
        const cam = (
            raw.camera && typeof raw.camera === "object" ? raw.camera : {}
        ) as Record<string, unknown>;
        const camera = {
            x: clampNumber(cam.x, -COORD_MAX, COORD_MAX, 0),
            y: clampNumber(cam.y, -COORD_MAX, COORD_MAX, 0),
            z: clampNumber(cam.z, 0.25, 2, 1),
        };

        const blocks: DocWorldBlock[] = [];
        const seenIds = new Set<string>();
        for (const entry of raw.blocks) {
            if (blocks.length >= BLOCKS_MAX) break;
            if (!entry || typeof entry !== "object") continue;
            const b = entry as Record<string, unknown>;
            const id =
                typeof b.id === "string" && BLOCK_ID_PATTERN.test(b.id)
                    ? b.id
                    : null;
            if (!id || seenIds.has(id)) continue;
            const type =
                typeof b.type === "string" && DOC_BLOCK_TYPES.has(b.type)
                    ? b.type
                    : null;
            if (!type) continue;
            seenIds.add(id);
            blocks.push({
                id,
                type,
                html: sanitizeDocumentHtml(
                    typeof b.html === "string"
                        ? b.html.slice(0, BLOCK_HTML_MAX)
                        : ""
                ),
                meta: cleanBlockMeta(type, b.meta),
                order: clampNumber(b.order, 0, 9999, blocks.length, true),
                x: clampNumber(b.x, -COORD_MAX, COORD_MAX, 0),
                y: clampNumber(b.y, -COORD_MAX, COORD_MAX, 0),
                w: clampNumber(b.w, 120, 2400, 480),
            });
        }

        const edges: DocWorldEdge[] = [];
        if (Array.isArray(raw.edges)) {
            for (const entry of raw.edges) {
                if (edges.length >= EDGES_MAX) break;
                if (!entry || typeof entry !== "object") continue;
                const e = entry as Record<string, unknown>;
                const from = typeof e.from === "string" ? e.from : "";
                const to = typeof e.to === "string" ? e.to : "";
                if (!seenIds.has(from) || !seenIds.has(to) || from === to) {
                    continue;
                }
                edges.push({
                    from,
                    to,
                    label: cleanShortText(e.label, EDGE_LABEL_MAX),
                });
            }
        }

        const mentions: DocWorldMention[] = [];
        if (Array.isArray(raw.mentions)) {
            for (const entry of raw.mentions) {
                if (mentions.length >= MENTIONS_MAX) break;
                if (!entry || typeof entry !== "object") continue;
                const m = entry as Record<string, unknown>;
                const kind =
                    m.kind === "doc" ||
                    m.kind === "user" ||
                    m.kind === "workspace"
                        ? m.kind
                        : null;
                // Ids are referenced verbatim (VinDB ids may contain spaces);
                // an over-long id is dropped rather than truncated.
                const mentionId =
                    typeof m.id === "string" &&
                    m.id.length > 0 &&
                    m.id.length <= MENTION_ID_MAX
                        ? m.id
                        : null;
                if (!kind || !mentionId) continue;
                mentions.push({
                    kind,
                    id: mentionId,
                    label: cleanShortText(m.label, MENTION_LABEL_MAX),
                });
            }
        }

        const payload: DocWorldPayload = {
            v: 2,
            view,
            camera,
            blocks,
            edges,
            mentions,
        };
        if (JSON.stringify(payload).length > PAYLOAD_TOTAL_MAX) return null;
        return payload;
    } catch {
        return null;
    }
};

// A block's html is a rich fragment that may arrive wrapped in one outer
// container; unwrap it so headings/todos/quotes re-wrap cleanly.
const stripOuterTag = (html: string) => {
    const match = html
        .trim()
        .match(/^<(p|h[1-4]|div)(?:\s[^>]*)?>([\s\S]*)<\/\1>$/i);
    return match ? match[2] : html.trim();
};

/** Deterministic linear projection of a world payload into the sanitized
 *  HTML stored in `content` (SSR fallback, summaries, search). */
export const renderBlocksHtml = (payload: DocWorldPayload): string => {
    const blocks = [...payload.blocks].sort((a, b) => a.order - b.order);
    const parts: string[] = [];
    for (const block of blocks) {
        switch (block.type) {
            case "heading": {
                const level = clampNumber(block.meta.level, 1, 3, 2, true);
                parts.push(
                    `<h${level}>${stripOuterTag(block.html)}</h${level}>`
                );
                break;
            }
            case "text":
            case "table":
                if (block.html) parts.push(block.html);
                break;
            case "todo": {
                const checked =
                    block.meta.checked === true
                        ? ' data-checked="true"'
                        : "";
                parts.push(
                    `<ul class="doc-check"><li${checked}>${stripOuterTag(block.html)}</li></ul>`
                );
                break;
            }
            case "code":
                parts.push(
                    /^\s*<pre[\s>]/i.test(block.html)
                        ? block.html
                        : `<pre>${block.html}</pre>`
                );
                break;
            case "sticky":
            case "callout":
                parts.push(
                    `<div class="doc-callout">${block.html}</div>`
                );
                break;
            case "quote":
                parts.push(
                    /^\s*<blockquote[\s>]/i.test(block.html)
                        ? block.html
                        : `<blockquote>${stripOuterTag(block.html)}</blockquote>`
                );
                break;
            case "divider":
                parts.push("<hr>");
                break;
            case "image": {
                const url =
                    typeof block.meta.url === "string" ? block.meta.url : "";
                if (url) {
                    parts.push(
                        `<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>`
                    );
                }
                break;
            }
            case "embed":
            case "model3d": {
                const url =
                    typeof block.meta.url === "string" ? block.meta.url : "";
                const title =
                    typeof block.meta.title === "string" && block.meta.title
                        ? block.meta.title
                        : url;
                if (url) {
                    parts.push(
                        `<p><a href="${escapeHtml(url)}">${escapeHtml(title)}</a></p>`
                    );
                }
                break;
            }
            case "frame": {
                const title =
                    typeof block.meta.title === "string"
                        ? block.meta.title
                        : "";
                if (title) parts.push(`<h2>${escapeHtml(title)}</h2>`);
                break;
            }
            default:
                break;
        }
    }
    return sanitizeDocumentHtml(parts.join("\n"));
};

/** Create or update a Document Worlds document. Returns null when an id is
 *  given but the document is missing, archived, or owned by someone else. */
export const saveWorkspaceDocumentWorld = async (options: {
    id?: string;
    ownerId: string;
    title?: string;
    icon?: string | null;
    coverUrl?: string | null;
    workspaceId?: string | null;
    docType?: string;
    atmosphere?: string | null;
    pinned?: boolean;
    world?: unknown;
}): Promise<WorkspaceDocumentRecord | null> => {
    const normalized =
        options.world !== undefined
            ? normalizeDocWorldPayload(options.world)
            : null;

    const data: Record<string, unknown> = {};
    if (options.title !== undefined) data.title = cleanTitle(options.title);
    if (options.icon !== undefined) data.icon = cleanIcon(options.icon);
    if (options.coverUrl !== undefined) {
        data.coverUrl = cleanCover(options.coverUrl);
    }
    if (
        options.docType !== undefined &&
        DOC_TYPE_KEYS.includes(options.docType)
    ) {
        data.docType = options.docType;
    }
    if (options.atmosphere !== undefined) {
        if (options.atmosphere === null) {
            data.atmosphere = null;
        } else if (ATMOSPHERE_KEYS.includes(options.atmosphere)) {
            data.atmosphere = options.atmosphere;
        }
    }
    if (options.pinned !== undefined) {
        data.pinnedAt = options.pinned ? new Date() : null;
    }
    if (normalized) {
        const content = renderBlocksHtml(normalized);
        data.blocksJson = JSON.stringify(normalized);
        data.content = content;
        data.summary = deriveSummary(content);
    }

    if (options.id) {
        const existing = await getWorkspaceDocument(
            options.id,
            options.ownerId
        );
        if (!existing) return null;
        if (!Object.keys(data).length) return existing;
        return (await Prisma.workspaceDocument.update({
            where: { id: existing.id },
            data,
        })) as WorkspaceDocumentRecord;
    }

    return (await Prisma.workspaceDocument.create({
        data: {
            ownerId: options.ownerId,
            workspaceId: options.workspaceId ?? null,
            parentId: null,
            title: cleanTitle(options.title),
            icon: cleanIcon(options.icon),
            coverUrl: cleanCover(options.coverUrl),
            content: typeof data.content === "string" ? data.content : "",
            summary: (data.summary as string | null | undefined) ?? null,
            docType: (data.docType as string | undefined) ?? null,
            atmosphere:
                (data.atmosphere as string | null | undefined) ?? null,
            blocksJson: (data.blocksJson as string | undefined) ?? null,
            pinnedAt: options.pinned ? new Date() : null,
        },
    })) as WorkspaceDocumentRecord;
};
