import type { Request, Response } from "express";
import { buildAbsoluteUrl } from "@utils/render";

export function GET(req: Request, res: Response) {
    const sitemapUrl = buildAbsoluteUrl("/sitemap.xml");
    const baseUrl = buildAbsoluteUrl("/");
    let hostLine = "";
    try {
        hostLine = `Host: ${new URL(baseUrl).host}`;
    } catch {
        hostLine = "";
    }

    const body = [
        "User-agent: *",
        "Allow: /",
        // /api/og generates the default Open Graph card for every page on the
        // site. The broader /api rule below was making every social preview
        // uncrawlable; longest-match wins, so this Allow has to sit above it.
        "Allow: /api/og",
        "Disallow: /api",
        "Disallow: /auth",
        "Disallow: /login",
        "Disallow: /redirect",
        // Internal consoles render a sign-in state at 200 rather than 401, so
        // they stay crawlable unless said otherwise. The Allow lines are the
        // public Careers pages, which sit under /staff by routing accident;
        // longest-match wins for Google and Bing.
        "Disallow: /staff",
        "Allow: /staff/apps",
        "Allow: /staff/applications",
        "Disallow: /workspaces",
        "Disallow: /cases",
        "Disallow: /middleman",
        "Disallow: /documents",
        "Disallow: /organizations",
        "Disallow: /orgs",
        "Disallow: /proposals",
        "Disallow: /special-access",
        "Disallow: /vinauth",
        // Guild & Partner Network: /network, /network/directory and the
        // individual /network/:slug listings are public and indexable. Only
        // the two authenticated surfaces are disallowed, and both also serve
        // "noindex, nofollow" so the two directives agree.
        "Disallow: /network/dashboard",
        "Disallow: /network/applications",
        `Sitemap: ${sitemapUrl}`,
        hostLine,
        "",
    ]
        .filter(Boolean)
        .join("\n");

    res.header("Content-Type", "text/plain");
    return res.send(body);
}
