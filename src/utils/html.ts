// The four renderer helpers that outlive the renderer.
//
// src/utils/render.ts is deleted in Phase 3 of docs/frontend-rebuild-plan.md,
// but these four are used by the JSON API, the Discord embed builders, the
// Playwright OG renderer and the view layer. They move here so that Phase 3 is
// a pure delete rather than a delete plus a scavenge. render.ts re-exports
// them, so the ~300 existing import sites keep working unchanged.

import Configuration from "@/Configuration";

const BASE_SITE_URL = Configuration.webApp.baseUrl.replace(/\/+$/, "");

export const escapeHtml = (value: string | number | null | undefined) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

/**
 * JSON for embedding inside a <script> block. Escapes the sequences that would
 * otherwise terminate the element or break a JS string literal. Never use
 * escapeHtml for this: it mangles the JSON instead of protecting it.
 */
export const serializeJsonForScript = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

export const formatNumber = (value: number | string | null | undefined) => {
    if (typeof value === "number") return value.toLocaleString("en-US");
    const parsed = typeof value === "string" ? Number(value) : NaN;
    return Number.isFinite(parsed) ? parsed.toLocaleString("en-US") : "0";
};

export const buildAbsoluteUrl = (path?: string) => {
    if (!path) return BASE_SITE_URL;
    try {
        return new URL(path, BASE_SITE_URL).toString();
    } catch {
        return BASE_SITE_URL;
    }
};

export const getBaseSiteUrl = () => BASE_SITE_URL;
