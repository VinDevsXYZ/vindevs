import type { Request, Response } from "express";
import fs from "fs";
import path from "path";
import { Resvg } from "@resvg/resvg-js";
import { Prisma } from "@utils/prisma";
import { escapeHtml, getGlobalStyles } from "@utils/render";
import { getDecorationConfig } from "@/services/ExperienceService";
import type { Browser } from "playwright";

const OG_WIDTH = 1200;
const OG_HEIGHT = 630;
const FALLBACK_TITLE = "VinDevs";
const FALLBACK_SUBTITLE =
    "Unified creative marketplace bridging Discord guilds, Roblox builders, and verified escrow.";
const FALLBACK_BADGE = "VinDevs Network";
const FALLBACK_ACCENT = "#7d66ff";
const OG_FONT_FILES = [
    path.resolve("assets/fonts/inter-latin-400.woff2"),
    path.resolve("assets/fonts/inter-latin-600.woff2"),
    path.resolve("assets/fonts/inter-all-400.woff"),
    path.resolve("assets/fonts/inter-all-600.woff"),
];
const RESOLVED_FONT_FILES = OG_FONT_FILES.filter((file) =>
    fs.existsSync(file)
);
const OG_FRAME_ID = "og-frame";
const OG_FONT_MARKUP = `
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=Share+Tech+Mono&family=Sora:wght@500;600;700&display=swap" rel="stylesheet">
`;

type PortfolioOgDecoration = {
    label: string;
    accent: string;
    background: string;
};

type PortfolioOgData = {
    title: string;
    tagline: string;
    description: string;
    focusAreas: string[];
    availability: string;
    rate: string;
    likes: number;
    published: string;
    decoration?: PortfolioOgDecoration | null;
};

type CardSpec = {
    title: string;
    eyebrow?: string;
    accent: string;
};

const queryValue = (input: unknown) => {
    if (Array.isArray(input)) return input[0];
    return typeof input === "string" ? input : undefined;
};

const clampText = (value: string, max: number) =>
    value.length > max ? `${value.slice(0, max - 1).trim()}…` : value;

const parseTextParam = (input: unknown, fallback: string, max: number) => {
    const value = queryValue(input)?.trim();
    if (!value) return fallback;
    return clampText(value, max);
};

const parseOptionalTextParam = (input: unknown, max: number) => {
    const value = queryValue(input)?.trim();
    if (!value) return undefined;
    return clampText(value, max);
};

const parseAccent = (input: unknown) => {
    const value = queryValue(input)?.trim();
    if (!value) return FALLBACK_ACCENT;
    return /^#([0-9a-fA-F]{6})$/.test(value) ? value : FALLBACK_ACCENT;
};

const parseOptionalAccent = (input: unknown) => {
    const value = queryValue(input)?.trim();
    if (!value) return undefined;
    return /^#([0-9a-fA-F]{6})$/.test(value) ? value : undefined;
};

const clampChannel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)));

const adjustColor = (hex: string, amount: number) => {
    const clean = hex.replace("#", "");
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const ratio = Math.max(-100, Math.min(100, amount)) / 100;
    const mix = (channel: number) =>
        ratio >= 0
            ? channel + (255 - channel) * ratio
            : channel * (1 + ratio);
    const toHex = (channel: number) =>
        clampChannel(channel).toString(16).padStart(2, "0");
    return `#${toHex(mix(r))}${toHex(mix(g))}${toHex(mix(b))}`;
};

const estimateBadgeWidth = (label: string) =>
    Math.min(520, Math.max(220, label.length * 18));

const wrapText = (value: string, maxChars: number) => {
    const words = value.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
        const next = current ? `${current} ${word}` : word;
        if (next.length <= maxChars) {
            current = next;
            continue;
        }
        if (current) lines.push(current);
        current = word;
    }
    if (current) lines.push(current);
    return lines;
};

const buildPortfolioCardHtml = (data: PortfolioOgData) => {
    const focusChips = data.focusAreas
        .slice(0, 4)
        .map((focus) => `<span class="preview-chip">${escapeHtml(focus)}</span>`)
        .join("");
    const decorationStyle = data.decoration
        ? ` style="--decoration-accent:${escapeHtml(
              data.decoration.accent
          )};--decoration-bg:${escapeHtml(data.decoration.background)}"`
        : "";
    const decorationBadge = data.decoration
        ? `<div class="decoration-pill">Style overlay - ${escapeHtml(
              data.decoration.label
          )}</div>`
        : "";
    const cardClasses = ["portfolio-card"];
    if (data.decoration) cardClasses.push("decorated");
    const likesLabel = data.likes === 1 ? "like" : "likes";

    const ogStyles = `
        ${getGlobalStyles()}
        html, body {
            width: ${OG_WIDTH}px;
            height: ${OG_HEIGHT}px;
            overflow: hidden;
        }
        body {
            display: flex;
            align-items: center;
            justify-content: center;
        }
        #${OG_FRAME_ID} {
            width: ${OG_WIDTH}px;
            height: ${OG_HEIGHT}px;
            padding: 48px 64px;
            display: flex;
            align-items: center;
            justify-content: center;
        }
        #${OG_FRAME_ID} .portfolio-card {
            width: min(920px, 100%);
        }
        #${OG_FRAME_ID} .apply-button {
            pointer-events: none;
        }
    `;

    return `
        <!doctype html>
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1" />
                ${OG_FONT_MARKUP}
                <style>${ogStyles}</style>
            </head>
            <body>
                <main id="${OG_FRAME_ID}">
                    <article class="${cardClasses.join(" ")}"${decorationStyle}>
                        <div class="portfolio-card-header">
                            <h2>${escapeHtml(data.title)}</h2>
                            <p class="portfolio-tagline">${escapeHtml(data.tagline)}</p>
                        </div>
                        <p class="portfolio-snippet">${escapeHtml(
                            data.description
                        )}</p>
                        ${
                            focusChips
                                ? `<div class="preview-chip-row">${focusChips}</div>`
                                : ""
                        }
                        ${decorationBadge}
                        <div class="portfolio-card-meta">
                            <span>${escapeHtml(data.availability)}</span>
                            <span>${escapeHtml(data.rate)}</span>
                            <span>❤ ${data.likes} ${likesLabel}</span>
                        </div>
                        <div class="portfolio-card-footer">
                            <a class="apply-button" href="#">View Portfolio</a>
                            <span class="portfolio-card-date">Published ${escapeHtml(
                                data.published
                            )}</span>
                        </div>
                    </article>
                </main>
            </body>
        </html>
    `;
};

let browserPromise: Promise<Browser> | null = null;

const getBrowser = async () => {
    if (!browserPromise) {
        browserPromise = (async () => {
            const { chromium } = await import("playwright");
            return chromium.launch({
                args: [
                    "--no-sandbox",
                    "--disable-setuid-sandbox",
                    "--disable-dev-shm-usage",
                ],
            });
        })().catch((error) => {
            browserPromise = null;
            throw error;
        });
    }
    return browserPromise;
};

const renderPortfolioCardImage = async (html: string) => {
    const browser = await getBrowser();
    const page = await browser.newPage({
        viewport: { width: OG_WIDTH, height: OG_HEIGHT },
        deviceScaleFactor: 1,
    });
    try {
        page.setDefaultTimeout(5000);
        await page.setContent(html, { waitUntil: "load" });
        await page
            .waitForFunction(
                () => !document.fonts || document.fonts.status === "loaded",
                null,
                { timeout: 3000 }
            )
            .catch(() => {});
        const frame = await page.$(`#${OG_FRAME_ID}`);
        if (!frame) {
            throw new Error("OG frame missing.");
        }
        return await frame.screenshot({ type: "png" });
    } finally {
        await page.close();
    }
};

const buildSvg = (
    title: string,
    subtitle: string,
    badge: string | undefined,
    accent: string,
    card?: CardSpec | null
) => {
    const badgeWidth = badge ? estimateBadgeWidth(badge) : 0;
    const titleSize =
        title.length > 44 ? 54 : title.length > 32 ? 62 : 72;
    const textY = badge ? 250 : 220;
    const subtitleStartY = textY + Math.round(titleSize * 0.9);
    const subtitleLines = wrapText(subtitle, 54).slice(0, 2);
    const subtitleMarkup = subtitleLines
        .map((line, index) => {
            const y = subtitleStartY + index * 36;
            return `
        <text
            x="80"
            y="${y}"
            font-size="30"
            fill="rgba(235,238,255,0.88)"
            font-family="'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
            font-weight="400"
        >${escapeHtml(line)}</text>`;
        })
        .join("");
    const cardAccent = card?.accent ?? accent;
    const cardBright = adjustColor(cardAccent, 35);
    const cardDeep = adjustColor(cardAccent, -40);
    const cardStroke = adjustColor(cardAccent, -20);
    const cardGlow = adjustColor(cardAccent, 55);
    const cardTitle = card?.title ?? "";
    const cardEyebrow = card?.eyebrow
        ? card.eyebrow.toUpperCase()
        : "STYLE OVERLAY";
    const cardTitleSize = cardTitle.length > 18 ? 30 : 34;
    const cardX = OG_WIDTH - 440;
    const cardY = 120;
    const cardWidth = 360;
    const cardHeight = 200;
    const badgeMarkup = badge
        ? `<g transform="translate(80 120)">
                <rect width="${badgeWidth}" height="52" rx="26" fill="rgba(255,255,255,0.06)" stroke="${accent}" stroke-width="1" stroke-opacity="0.7" />
                <text
                    x="${badgeWidth / 2}"
                    y="34"
                    font-size="26"
                    font-weight="600"
                    fill="#f5f6ff"
                    text-anchor="middle"
                    font-family="'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
                    letter-spacing="0.08em"
                >${escapeHtml(badge.toUpperCase())}</text>
            </g>`
        : "";
    const cardDefs = card
        ? `
            <linearGradient id="card-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="${cardBright}" />
                <stop offset="100%" stop-color="${cardDeep}" />
            </linearGradient>
            <linearGradient id="card-sheen" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="${cardGlow}" stop-opacity="0.35" />
                <stop offset="100%" stop-color="${cardGlow}" stop-opacity="0" />
            </linearGradient>
        `
        : "";
    const cardMarkup = card
        ? `
            <g transform="translate(${cardX} ${cardY})">
                <rect width="${cardWidth}" height="${cardHeight}" rx="26" fill="url(#card-gradient)" />
                <rect x="2" y="2" width="${cardWidth - 4}" height="${cardHeight - 4}" rx="24" fill="rgba(10,12,18,0.55)" stroke="${cardStroke}" stroke-width="1.5" />
                <rect x="16" y="16" width="${cardWidth - 32}" height="6" rx="3" fill="url(#card-sheen)" />
                <text
                    x="32"
                    y="64"
                    font-size="18"
                    font-weight="600"
                    letter-spacing="0.18em"
                    fill="rgba(255,255,255,0.75)"
                    font-family="'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
                >${escapeHtml(cardEyebrow)}</text>
                <text
                    x="32"
                    y="118"
                    font-size="${cardTitleSize}"
                    font-weight="600"
                    fill="#f7f7ff"
                    font-family="'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
                >${escapeHtml(cardTitle)}</text>
                <rect x="32" y="146" width="72" height="6" rx="3" fill="${cardAccent}" />
                <text
                    x="32"
                    y="178"
                    font-size="18"
                    font-weight="400"
                    fill="rgba(255,255,255,0.78)"
                    font-family="'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
                >VinDevs showcase</text>
            </g>
        `
        : "";

    return `<?xml version="1.0" encoding="UTF-8"?>
    <svg width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" xmlns="http://www.w3.org/2000/svg">
        <defs>
            <linearGradient id="bg-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#05060d" />
                <stop offset="40%" stop-color="#10142a" />
                <stop offset="100%" stop-color="#090b18" />
            </linearGradient>
            <radialGradient id="orb" cx="30%" cy="0%" r="70%">
                <stop offset="0%" stop-color="${accent}" stop-opacity="0.9" />
                <stop offset="60%" stop-color="${accent}" stop-opacity="0.15" />
                <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
            </radialGradient>
            <pattern id="grid" width="60" height="60" patternUnits="userSpaceOnUse">
                <path d="M 60 0 L 0 0 0 60" fill="none" stroke="rgba(255,255,255,0.05)" stroke-width="1" />
            </pattern>
            <filter id="soft-glow" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="40" result="blur" />
                <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="blur" />
                </feMerge>
            </filter>
            ${cardDefs}
        </defs>
        <rect width="100%" height="100%" rx="40" fill="url(#bg-gradient)" />
        <rect width="100%" height="100%" rx="40" fill="url(#grid)" opacity="0.15" />
        <circle cx="960" cy="140" r="360" fill="url(#orb)" filter="url(#soft-glow)" />
        <circle cx="220" cy="520" r="220" fill="url(#orb)" opacity="0.4" filter="url(#soft-glow)" />
        <path d="M0 480 C 320 360 520 760 1200 420 L 1200 630 L 0 630 Z" fill="rgba(3,7,18,0.85)" />
        ${badgeMarkup}
        ${cardMarkup}
        <text
            x="80"
            y="${textY}"
            font-size="${titleSize}"
            font-weight="600"
            fill="#f3f5ff"
            font-family="'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
            letter-spacing="-0.02em"
        >${escapeHtml(title)}</text>
        ${subtitleMarkup}
    </svg>`;
};

export async function GET(req: Request, res: Response) {
    const layout = queryValue(req.query.layout);
    if (layout === "portfolio") {
        try {
            const slug = queryValue(req.query.slug);
            if (!slug) {
                return res.status(404).send("Not found.");
            }
            const preview = queryValue(req.query.preview);
            const portfolio = await Prisma.portfolio.findUnique({
                where: { slug },
                select: {
                    title: true,
                    tagline: true,
                    bio: true,
                    focusAreas: true,
                    availability: true,
                    rateCard: true,
                    decorationId: true,
                    publishedAt: true,
                    shareCode: true,
                    isPublic: true,
                    _count: { select: { likes: true } },
                },
            });
            if (!portfolio) {
                return res.status(404).send("Not found.");
            }
            const canView =
                portfolio.isPublic ||
                (preview && preview === portfolio.shareCode);
            if (!canView) {
                return res.status(404).send("Not found.");
            }
            const decoration = portfolio.decorationId
                ? getDecorationConfig(portfolio.decorationId)
                : null;
            const description = (portfolio.bio ??
                "This creator has not written a bio yet.").slice(0, 220);
            const data: PortfolioOgData = {
                title: portfolio.title ?? "Untitled Portfolio",
                tagline:
                    portfolio.tagline ??
                    "Add a tagline that highlights results, not just roles.",
                description,
                focusAreas: Array.isArray(portfolio.focusAreas)
                    ? portfolio.focusAreas
                    : [],
                availability:
                    portfolio.availability ?? "Availability on request",
                rate: portfolio.rateCard ?? "Ask for pricing",
                likes: portfolio._count?.likes ?? 0,
                published:
                    portfolio.publishedAt?.toLocaleDateString() ??
                    "Awaiting schedule",
                decoration: decoration
                    ? {
                          label: decoration.label,
                          accent: decoration.accent,
                          background: decoration.background,
                      }
                    : null,
            };
            const html = buildPortfolioCardHtml(data);
            const pngData = await renderPortfolioCardImage(html);
            res.setHeader("Content-Type", "image/png");
            res.setHeader(
                "Cache-Control",
                "public, max-age=86400, stale-while-revalidate=604800"
            );
            res.setHeader(
                "CDN-Cache-Control",
                "public, max-age=86400, stale-while-revalidate=604800"
            );
            res.setHeader("X-Robots-Tag", "noindex");
            return res.send(Buffer.from(pngData));
        } catch (error) {
            console.error("Failed to render portfolio OG card", error);
            return res.status(500).json({ error: "preview_generation_failed" });
        }
    }

    try {
        const titleText = parseTextParam(req.query.title, FALLBACK_TITLE, 72);
        const subtitleText = parseTextParam(req.query.subtitle, FALLBACK_SUBTITLE, 160);
        const badgeText = parseOptionalTextParam(req.query.badge, 32) ?? FALLBACK_BADGE;
        const accent = parseAccent(req.query.accent);
        const cardTitle = parseOptionalTextParam(req.query.cardTitle, 28);
        const cardEyebrow = parseOptionalTextParam(req.query.cardEyebrow, 22);
        const cardAccent = parseOptionalAccent(req.query.cardAccent);
        const card = cardTitle
            ? {
                  title: cardTitle,
                  eyebrow: cardEyebrow,
                  accent: cardAccent ?? accent,
              }
            : null;
        const svg = buildSvg(titleText, subtitleText, badgeText, accent, card);
        const renderer = new Resvg(svg, {
            fitTo: { mode: "original" },
            font: {
                loadSystemFonts: true,
                fontFiles: RESOLVED_FONT_FILES,
            },
        });
        const pngData = renderer.render().asPng();
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
        res.setHeader("CDN-Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
        res.setHeader("X-Robots-Tag", "noindex");
        return res.send(Buffer.from(pngData));
    } catch (error) {
        console.error("Failed to render OG card", error);
        return res.status(500).json({ error: "preview_generation_failed" });
    }
}
