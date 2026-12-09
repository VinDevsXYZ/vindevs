import type { Request, Response } from "express";
import { escapeHtml, renderPage } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/workspaces/documents/[docId]";
import { DOC_WORLD_ASSET_VERSION } from "@/routes/documents/_shared";

/** Document Worlds editor page. SSR emits the readable article (works with
 *  JS off) plus the world config payload; doc-world.js builds the chrome,
 *  views, canvas, and AI dock on top.
 *
 *  Access goes through resolveWorkspaceDocAccess (Living Documents): the
 *  owner keeps full control, and a doc explicitly shared with its linked
 *  workspace (or owned by an org) opens for those members with the granted
 *  capabilities, non-editors boot the engine read-only. */

const jsonForScript = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026");

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { config, content, csrfToken } } = result.envelope;
    const { doc } = config;
    const cover = doc?.coverUrl ?? null;
    const coverMarkup = cover
        ? cover.startsWith("grad:")
            ? `<div class="dw-fallback__cover" data-cover="${escapeHtml(cover)}"></div>`
            : `<div class="dw-fallback__cover" style="background-image:url('${escapeHtml(cover)}')"></div>`
        : "";
    const atmosphere = doc?.atmosphere ?? null;

    // Full-screen immersive: the floating .dw-bar (with its back link to
    // /workspaces/documents) is the only chrome, so the writing surface owns
    // the whole viewport instead of sharing it with the Workspace OS rail.
    const body = `
        <link rel="stylesheet" href="/ux/doc-world.css?v=${DOC_WORLD_ASSET_VERSION}" />
        <div class="dw dw--immersive" data-dw data-dw-mode="workspace"${
            atmosphere ? ` data-atmosphere="${escapeHtml(atmosphere)}"` : ""
        }>
            <div class="dw-atmos" data-dw-atmos aria-hidden="true"><div class="dw-atmos__scene"></div><div class="dw-atmos__vignette"></div></div>
            <div class="dw-stage" data-dw-stage>
                <article class="dw-fallback" data-dw-fallback>
                    ${coverMarkup}
                    ${doc?.icon ? `<span class="dw-fallback__icon">${escapeHtml(doc.icon)}</span>` : ""}
                    <h1 class="dw-fallback__title">${escapeHtml(doc ? doc.title : "New document")}</h1>
                    ${doc ? content : '<p class="dw-fallback__hint">This document opens in the editor. Enable JavaScript to write.</p>'}
                </article>
            </div>
            <script type="application/json" data-dw-config>${jsonForScript(config)}</script>
        </div>
        <script defer src="/ux/doc-world.js?v=${DOC_WORLD_ASSET_VERSION}"></script>
    `;

    return res.send(
        renderPage({
            ...shell,
            csrfToken,
            body,
        })
    );
}
