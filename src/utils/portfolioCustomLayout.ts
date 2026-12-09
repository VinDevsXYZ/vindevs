/**
 * Single source of truth for rendering portfolio custom-canvas layouts.
 *
 * The published portfolio page (src/routes/portfolios/[slug]/index.ts) calls
 * createPortfolioCustomRenderer() directly, and the builder page
 * (src/routes/portfolios/create.ts) embeds PORTFOLIO_CUSTOM_RENDERER_SOURCE
 * into its client script so the canvas renders the exact same markup.
 * Builder and visitor output cannot drift: there is only one renderer.
 *
 * IMPORTANT: the factory below is serialized with Function.prototype.toString()
 * and evaluated in the browser. It must stay fully self-contained, no imports
 * and no references to module-scope values. Type annotations inside are fine:
 * Bun strips them before execution, so toString() yields plain JS (verified by
 * the serialization round-trip; keep that behavior in mind when editing).
 */

export type PortfolioCustomNode = {
    id: string;
    type: string;
    label: string;
    content: string;
    url: string;
    font: string;
    radius: number;
    color: string;
    asset: string;
    parentId: string;
    items: Array<{ id: string; label: string }>;
    x: number;
    y: number;
    w: number;
    h: number;
    z: number;
};

export type PortfolioCustomRenderContext = {
    /** Whether per-node custom colors are active (a decoration/style overlay is equipped). */
    colorEnabled: boolean;
    /** Resolve a node's media URL for display ("" hides it). Server signs it; builder uses previewUrl. */
    resolveUrl: (node: PortfolioCustomNode) => string;
    /** Resolve a PORTFOLIO_ASSET_LIBRARY id to its SVG body, or null when unknown. */
    resolveAsset: (assetId: string) => { svg: string } | null | undefined;
    /** Portfolio image media used by gallery nodes (already URL-resolved, not HTML-escaped). */
    galleryImages: Array<{ url: string; alt: string }>;
    /** Children of a node id, sorted by z ascending. */
    childrenOf: (id: string) => PortfolioCustomNode[];
};

export type PortfolioCustomRenderer = {
    FONT_MAP: Record<string, string>;
    escapeHtml: (value: unknown) => string;
    hexToRgba: (value: string, alpha: number) => string;
    isHexColor: (value: unknown) => boolean;
    nodeLines: (node: { content?: string }) => string[];
    isValidNodeUrl: (url: unknown) => boolean;
    isImportedSitePreviewCaption: (caption: unknown) => boolean;
    nodeZ: (node: { z?: unknown }) => number;
    renderNode: (node: PortfolioCustomNode, ctx: PortfolioCustomRenderContext) => string;
    renderCanvas: (nodes: PortfolioCustomNode[], ctx: PortfolioCustomRenderContext) => string;
    canvasSize: (nodes: PortfolioCustomNode[]) => { width: number; height: number };
};

export function createPortfolioCustomRenderer() {
    const FONT_MAP: Record<string, string> = {
        display: 'var(--font-display), "Sora", system-ui, sans-serif',
        sans: "Inter, var(--font-sans), system-ui, sans-serif",
        serif: 'Georgia, "Times New Roman", serif',
        mono: '"JetBrains Mono", "SFMono-Regular", ui-monospace, monospace',
        rounded: '"Arial Rounded MT Bold", "Nunito", system-ui, sans-serif',
    };
    const escapeHtml = (value: unknown) =>
        String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    const isHexColor = (value: unknown) => /^#[0-9a-f]{6}$/i.test(String(value || ""));
    const hexToRgba = (value: string, alpha: number) => {
        if (!isHexColor(value)) return "rgba(95, 227, 197, " + alpha + ")";
        const raw = String(value).slice(1);
        const red = parseInt(raw.slice(0, 2), 16);
        const green = parseInt(raw.slice(2, 4), 16);
        const blue = parseInt(raw.slice(4, 6), 16);
        return "rgba(" + red + ", " + green + ", " + blue + ", " + alpha + ")";
    };
    const nodeLines = (node: { content?: string }) =>
        String((node && node.content) || "")
            .split(/\n+/)
            .map((line) => line.trim())
            .filter(Boolean);
    const isValidNodeUrl = (url: unknown) =>
        typeof url === "string" &&
        (/^https?:\/\//i.test(url) || url.startsWith("/api/media/") || url.startsWith("/media/"));
    // Mirrors the published page's imported-site preview filter; keep in sync
    // with isImportedPreviewCaption in routes/portfolios/[slug]/index.ts.
    const isImportedSitePreviewCaption = (caption: unknown) =>
        /^site preview\b/i.test(String(caption ?? "").trim());
    const nodeZ = (node: { z?: unknown }) => {
        const parsed = Number(node && node.z);
        return Number.isFinite(parsed) ? parsed : 1;
    };
    const finiteOr = (value: unknown, fallback: number) => {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : fallback;
    };
    const renderNodeInternal = (
        node: PortfolioCustomNode,
        ctx: PortfolioCustomRenderContext,
        stack: string[]
    ): string => {
        if (!node || stack.indexOf(node.id) !== -1) return "";
        const safeLabel = escapeHtml(node.label || "Component");
        const safeContent = escapeHtml(node.content || "");
        const resolvedUrl = ctx.resolveUrl(node) || "";
        const safeUrl = escapeHtml(resolvedUrl);
        const colorActive = Boolean(ctx.colorEnabled && node.color);
        const style = [
            `left:${finiteOr(node.x, 0)}px`,
            `top:${finiteOr(node.y, 0)}px`,
            `width:${finiteOr(node.w, 280)}px`,
            `height:${finiteOr(node.h, 160)}px`,
            `z-index:${nodeZ(node)}`,
            `--custom-node-radius:${finiteOr(node.radius, 14)}px`,
            colorActive ? `--custom-node-accent:${escapeHtml(node.color)}` : "",
            colorActive ? `border-color:${hexToRgba(node.color, 0.72)}` : "",
            colorActive
                ? `background:linear-gradient(145deg,${hexToRgba(node.color, 0.22)},rgba(20,24,32,0.94))`
                : "",
            node.font && FONT_MAP[node.font] ? `font-family:${FONT_MAP[node.font]}` : "",
        ].join(";");
        let content = `<p>${safeContent}</p>`;
        if (node.type === "hero") {
            content = `<span class="custom-published-kicker">Portfolio Hero</span><h2>${safeContent || safeLabel}</h2>`;
        } else if (node.type === "image") {
            content = safeUrl
                ? `<img src="${safeUrl}" alt="${safeLabel}" loading="lazy" />`
                : `<span class="custom-published-placeholder">Image block</span>`;
        } else if (node.type === "model") {
            content = `<span class="custom-published-icon" aria-hidden="true">3D</span><strong>${safeLabel}</strong><p>${safeContent || "Model preview"}</p>${
                safeUrl
                    ? `<a href="${safeUrl}" target="_blank" rel="noopener">Open model</a>`
                    : ""
            }`;
        } else if (node.type === "card") {
            content = `<span class="custom-published-kicker">Case Card</span><strong>${safeLabel}</strong><p>${safeContent}</p>`;
        } else if (node.type === "stats") {
            const rows = String(node.content || "")
                .split(/\n+/)
                .map((row) => row.trim())
                .filter(Boolean)
                .slice(0, 6)
                .map((row) => {
                    const parts = row.split(/\s+/);
                    const value = parts[0];
                    const rest = parts.slice(1);
                    return `<span><strong>${escapeHtml(value ?? "")}</strong><small>${escapeHtml(
                        rest.join(" ") || "Signal"
                    )}</small></span>`;
                })
                .join("");
            content = `<span class="custom-published-kicker">${safeLabel}</span><div class="custom-published-stats">${rows}</div>`;
        } else if (node.type === "quote") {
            content = `<span class="custom-published-quote-mark">&quot;</span><blockquote>${safeContent}</blockquote><small>${safeLabel}</small>`;
        } else if (node.type === "gallery") {
            const images = (ctx.galleryImages || [])
                .slice(0, 6)
                .map(
                    (item) =>
                        `<img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.alt || "Portfolio media")}" loading="lazy" />`
                )
                .join("");
            content = images
                ? `<span class="custom-published-kicker">${safeLabel}</span><div class="custom-published-gallery">${images}</div>`
                : `<span class="custom-published-placeholder">Gallery media appears here</span>`;
        } else if (node.type === "button") {
            const href = safeUrl || "/marketplace";
            content = `<a class="custom-published-button" href="${href}"${
                safeUrl ? ' target="_blank" rel="noopener"' : ""
            }>${safeContent || safeLabel}</a>`;
        } else if (node.type === "divider") {
            content = `<span class="custom-published-divider"></span>`;
        } else if (node.type === "page") {
            content = `<span class="custom-published-kicker">Page</span><strong>${safeLabel}</strong><p>${safeContent}</p>`;
        } else if (node.type === "menu") {
            const items =
                Array.isArray(node.items) && node.items.length
                    ? node.items
                    : nodeLines(node).map((label, index) => ({ id: `inline-${index}`, label }));
            content = `<span class="custom-published-kicker">Selection Menu</span><nav class="custom-published-menu">${items
                .map((item) => `<a href="#${escapeHtml(item.id)}">${escapeHtml(item.label)}</a>`)
                .join("")}</nav>`;
        } else if (node.type === "color") {
            content = `<span class="custom-published-swatch"></span><strong>${safeLabel}</strong><p>${safeContent || escapeHtml(node.color || "")}</p>`;
        } else if (node.type === "slider") {
            const slides = nodeLines(node).slice(0, 6);
            content = `<span class="custom-published-kicker">Image Slider</span><div class="custom-published-slider">${slides
                .map((slide) => `<span>${escapeHtml(slide)}</span>`)
                .join("") || "<span>Slide</span>"}</div>`;
        } else if (node.type === "assets" || node.type === "marketplace") {
            content = `<span class="custom-published-kicker">${node.type === "assets" ? "Assets" : "Marketplace"}</span><strong>${safeLabel}</strong><p>${safeContent}</p>`;
        } else if (node.type === "contact") {
            content = `<span class="custom-published-kicker">Contact</span><strong>${safeLabel}</strong><p>${safeContent}</p>`;
        } else if (node.type === "tags") {
            content = `<span class="custom-published-kicker">Tags</span><div class="custom-published-tags">${nodeLines(node)
                .slice(0, 12)
                .map((tag) => `<span>${escapeHtml(tag)}</span>`)
                .join("")}</div>`;
        } else if (node.type === "asset") {
            const asset = node.asset ? ctx.resolveAsset(node.asset) : null;
            const tint =
                ctx.colorEnabled && node.color
                    ? escapeHtml(node.color)
                    : "var(--decoration-accent, #5fe3c5)";
            content = asset
                ? `<span class="custom-published-asset" style="color:${tint}"><svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${asset.svg}</svg></span>`
                : `<span class="custom-published-placeholder">Asset</span>`;
        }
        const nextStack = stack.concat([node.id]);
        // An empty id would match every top-level node (parentId === "")
        // through childrenOf and duplicate the whole canvas inside this node.
        const children = node.id
            ? (ctx.childrenOf(node.id) || [])
                  .map((child) => renderNodeInternal(child, ctx, nextStack))
                  .join("")
            : "";
        return `<article id="${escapeHtml(node.id)}" class="custom-published-node custom-published-node--${escapeHtml(
            node.type
        )}${node.parentId ? " is-docked" : ""}" data-parent-id="${escapeHtml(node.parentId || "")}" style="${style}">${content}${children}</article>`;
    };
    const renderNode = (node: PortfolioCustomNode, ctx: PortfolioCustomRenderContext) =>
        renderNodeInternal(node, ctx, []);
    const canvasSize = (nodes: PortfolioCustomNode[]) => {
        const list = Array.isArray(nodes) ? nodes : [];
        return {
            width: Math.max(
                1600,
                ...list.map((node) => finiteOr(node.x, 0) + finiteOr(node.w, 280) + 160)
            ),
            height: Math.max(
                1060,
                ...list.map((node) => finiteOr(node.y, 0) + finiteOr(node.h, 160) + 160)
            ),
        };
    };
    const renderCanvas = (nodes: PortfolioCustomNode[], ctx: PortfolioCustomRenderContext) => {
        const list = Array.isArray(nodes) ? nodes : [];
        const hasRenderedParent = (node: PortfolioCustomNode) =>
            Boolean(
                node.parentId &&
                    list.some((entry) => entry !== node && entry.id === node.parentId)
            );
        return (
            '<div class="custom-published-grid" aria-hidden="true"></div>' +
            list
                .slice()
                .sort((a, b) => nodeZ(a) - nodeZ(b))
                .filter((node) => !hasRenderedParent(node))
                .map((node) => renderNode(node, ctx))
                .join("")
        );
    };
    return {
        FONT_MAP,
        escapeHtml,
        hexToRgba,
        isHexColor,
        nodeLines,
        isValidNodeUrl,
        isImportedSitePreviewCaption,
        nodeZ,
        renderNode,
        renderCanvas,
        canvasSize,
    };
}

/**
 * Browser-embeddable source of the renderer. Interpolate into a <script> as
 * `const VinCustomRenderer = ${PORTFOLIO_CUSTOM_RENDERER_SOURCE};`.
 * Only the exact sequence "</script" can terminate an HTML script element, so
 * only that is escaped (a broader "</" escape would corrupt regex literals).
 */
export const PORTFOLIO_CUSTOM_RENDERER_SOURCE = `(${createPortfolioCustomRenderer.toString()})()`.replace(
    /<\/script/gi,
    "<\\/script"
);
