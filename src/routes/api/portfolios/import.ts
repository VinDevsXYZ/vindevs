import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { sanitizeUserText } from "@/utils/textFilter";

const IMPORTER_PRICE_USD = 2.99;
const MAX_REMOTE_BYTES = 1_500_000;
const MAX_MEDIA = 10;
const MAX_LINKS = 8;
const IMPORT_FETCH_TIMEOUT_MS = 14_000;
const IMPORT_FETCH_RETRY_TIMEOUT_MS = 22_000;

const normalizeText = (value: string, maxLength: number) =>
    sanitizeUserText(value)
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, maxLength);

const decodeHtmlEntities = (value: string) =>
    value
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, "\"")
        .replace(/&#39;|&#039;/gi, "'");

const stripTags = (value: string) => decodeHtmlEntities(value.replace(/<[^>]+>/g, " "));

const extractMeta = (html: string, key: string) => {
    const expression = new RegExp(
        `<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["'][^>]*>`,
        "i"
    );
    const match = html.match(expression);
    return match?.[1] ? stripTags(match[1]) : "";
};

const extractTitle = (html: string) => {
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return match?.[1] ? stripTags(match[1]) : "";
};

const extractH1 = (html: string) => {
    const match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    return match?.[1] ? stripTags(match[1]) : "";
};

const extractAttribute = (htmlFragment: string, attribute: string) => {
    const expression = new RegExp(
        `${attribute}\\s*=\\s*["']([^"']+)["']`,
        "i"
    );
    const match = htmlFragment.match(expression);
    return match?.[1] ? match[1].trim() : "";
};

const pickSrcsetCandidate = (value: string) => {
    if (!value.trim()) return "";
    const candidates = value
        .split(",")
        .map((chunk) => chunk.trim().split(/\s+/)[0] ?? "")
        .filter(Boolean);
    return candidates[0] ?? "";
};

const resolveAbsoluteUrl = (value: string, base: URL) => {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
        const resolved = new URL(trimmed, base);
        if (!/^https?:$/i.test(resolved.protocol)) return null;
        return resolved.toString();
    } catch {
        return null;
    }
};

const isAudioUrl = (value: string) => /\.(mp3|wav|ogg|m4a|aac|flac)(\?|#|$)/i.test(value);
const isVideoUrl = (value: string) => /\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(value);
const isImageUrl = (value: string) => /\.(png|jpe?g|webp|gif|avif|svg)(\?|#|$)/i.test(value);

const parseMediaFromHtml = (html: string, baseUrl: URL) => {
    const media: Array<{ type: "IMAGE" | "VIDEO" | "AUDIO"; url: string; caption: string }> = [];
    const seen = new Set<string>();

    const pushMedia = (
        type: "IMAGE" | "VIDEO" | "AUDIO",
        rawUrl: string,
        caption: string
    ) => {
        if (media.length >= MAX_MEDIA) return;
        const absolute = resolveAbsoluteUrl(rawUrl, baseUrl);
        if (!absolute || seen.has(absolute)) return;
        seen.add(absolute);
        media.push({
            type,
            url: absolute,
            caption: normalizeText(caption || `${type} from imported site`, 120),
        });
    };

    const ogImage = extractMeta(html, "og:image") || extractMeta(html, "twitter:image");
    if (ogImage) pushMedia("IMAGE", ogImage, "Site preview image");

    const ogVideo = extractMeta(html, "og:video") || extractMeta(html, "twitter:player");
    if (ogVideo) pushMedia("VIDEO", ogVideo, "Site preview video");

    const ogAudio = extractMeta(html, "og:audio");
    if (ogAudio) pushMedia("AUDIO", ogAudio, "Site preview audio");

    const imageRegex = /<img\b([^>]*)>/gi;
    for (const match of html.matchAll(imageRegex)) {
        const attrs = match[1] ?? "";
        const rawUrl =
            extractAttribute(attrs, "src") ||
            extractAttribute(attrs, "data-src") ||
            extractAttribute(attrs, "data-lazy-src") ||
            extractAttribute(attrs, "data-original") ||
            pickSrcsetCandidate(extractAttribute(attrs, "srcset")) ||
            pickSrcsetCandidate(extractAttribute(attrs, "data-srcset"));
        if (!rawUrl) continue;
        const altText = extractAttribute(attrs, "alt");
        pushMedia("IMAGE", rawUrl, altText || "Imported image");
        if (media.length >= MAX_MEDIA) break;
    }

    if (media.length < MAX_MEDIA) {
        const videoRegex = /<(?:video|source)\b([^>]*)>/gi;
        for (const match of html.matchAll(videoRegex)) {
            const attrs = match[1] ?? "";
            const rawUrl =
                extractAttribute(attrs, "src") ||
                pickSrcsetCandidate(extractAttribute(attrs, "srcset"));
            if (!rawUrl) continue;
            if (isAudioUrl(rawUrl)) {
                pushMedia("AUDIO", rawUrl, "Imported audio");
            } else if (isVideoUrl(rawUrl)) {
                pushMedia("VIDEO", rawUrl, "Imported video");
            }
            const poster = extractAttribute(attrs, "poster");
            if (poster) {
                pushMedia("IMAGE", poster, "Video poster");
            }
            if (media.length >= MAX_MEDIA) break;
        }
    }

    if (media.length < MAX_MEDIA) {
        const audioRegex = /<(?:audio|source)[^>]+src=["']([^"']+)["'][^>]*>/gi;
        for (const match of html.matchAll(audioRegex)) {
            const rawUrl = match[1];
            if (!rawUrl) continue;
            pushMedia("AUDIO", rawUrl, "Imported audio");
            if (media.length >= MAX_MEDIA) break;
        }
    }

    return media.filter((item) => {
        if (item.type === "IMAGE") return isImageUrl(item.url) || item.url.includes("image");
        if (item.type === "AUDIO") return isAudioUrl(item.url) || item.url.includes("audio");
        return true;
    });
};

const parseLinksFromHtml = (html: string, baseUrl: URL) => {
    const links: Array<{ label: string; url: string }> = [];
    const seen = new Set<string>();
    const anchorRegex = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (const match of html.matchAll(anchorRegex)) {
        if (links.length >= MAX_LINKS) break;
        const rawHref = match[1];
        if (!rawHref) continue;
        if (rawHref.trim().startsWith("#")) continue;
        const absolute = resolveAbsoluteUrl(rawHref, baseUrl);
        if (!absolute || seen.has(absolute)) continue;
        seen.add(absolute);

        const rawLabel = stripTags(match[2] ?? "");
        const label = normalizeText(rawLabel, 60) || new URL(absolute).hostname;
        links.push({ label, url: absolute });
    }
    return links;
};

const readBodySnippet = async (response: globalThis.Response) => {
    const text = await response.text();
    if (text.length <= MAX_REMOTE_BYTES) return text;
    return text.slice(0, MAX_REMOTE_BYTES);
};

const isPrivateIpv4 = (hostname: string) => {
    const parts = hostname.split(".").map((part) => Number.parseInt(part, 10));
    if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) return false;
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 127) return true;
    return false;
};

const isBlockedHost = (hostname: string) => {
    const normalized = hostname.toLowerCase();
    if (
        normalized === "localhost" ||
        normalized.endsWith(".localhost") ||
        normalized.endsWith(".local") ||
        normalized === "::1"
    ) {
        return true;
    }
    return isPrivateIpv4(normalized);
};

const isAbortError = (error: unknown) => {
    if (!error || typeof error !== "object") return false;
    const name = (error as { name?: unknown }).name;
    const code = (error as { code?: unknown }).code;
    return name === "AbortError" || code === 20;
};

const fetchPortfolioSource = async (url: string) => {
    const timeouts = [IMPORT_FETCH_TIMEOUT_MS, IMPORT_FETCH_RETRY_TIMEOUT_MS];
    let lastError: unknown;

    for (let index = 0; index < timeouts.length; index += 1) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeouts[index]);

        try {
            return await fetch(url, {
                method: "GET",
                redirect: "follow",
                signal: controller.signal,
                headers: {
                    "User-Agent": "VinDevsPortfolioImporter/1.0 (+https://vindevs.gg)",
                    Accept: "text/html,application/xhtml+xml",
                },
            });
        } catch (error) {
            lastError = error;
            if (!isAbortError(error) || index === timeouts.length - 1) {
                throw error;
            }
        } finally {
            clearTimeout(timeout);
        }
    }

    throw lastError ?? new Error("Portfolio import request failed.");
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const sourceUrlRaw =
        typeof req.body?.url === "string" ? req.body.url.trim() : "";
    if (!sourceUrlRaw) {
        return res.status(400).json({
            success: false,
            error: "Provide a website URL to import.",
        });
    }

    let sourceUrl: URL;
    try {
        sourceUrl = new URL(sourceUrlRaw);
    } catch {
        return res.status(400).json({
            success: false,
            error: "Invalid URL.",
        });
    }

    if (!/^https?:$/i.test(sourceUrl.protocol)) {
        return res.status(400).json({
            success: false,
            error: "Only http/https URLs are supported.",
        });
    }

    if (isBlockedHost(sourceUrl.hostname)) {
        return res.status(400).json({
            success: false,
            error: "Private/local URLs are blocked for security.",
        });
    }

    try {
        const response = await fetchPortfolioSource(sourceUrl.toString());

        if (!response.ok) {
            return res.status(400).json({
                success: false,
                error: `Unable to import site (${response.status}).`,
            });
        }
        const contentType = response.headers.get("content-type") ?? "";
        if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
            return res.status(400).json({
                success: false,
                error: "Provided URL does not return an HTML page.",
            });
        }

        const finalUrl = new URL(response.url || sourceUrl.toString());
        if (isBlockedHost(finalUrl.hostname)) {
            return res.status(400).json({
                success: false,
                error: "Redirected URL is blocked for security.",
            });
        }
        const html = await readBodySnippet(response);
        const titleCandidate =
            extractMeta(html, "og:title") ||
            extractTitle(html) ||
            extractH1(html) ||
            finalUrl.hostname;
        const descriptionCandidate =
            extractMeta(html, "og:description") ||
            extractMeta(html, "description");

        const title = normalizeText(titleCandidate, 120);
        const rawTagline = normalizeText(descriptionCandidate, 180);
        const tagline = rawTagline ? rawTagline.slice(0, 140) : "";
        const bio = rawTagline
            ? normalizeText(rawTagline, 1200)
            : "Imported from website. Add project highlights, outcomes, and contact details before submitting.";

        const media = parseMediaFromHtml(html, finalUrl);
        const links = parseLinksFromHtml(html, finalUrl);
        const provider = finalUrl.hostname.includes("carrd.co")
            ? "Carrd"
            : "Website";

        return res.json({
            success: true,
            imported: {
                sourceUrl: finalUrl.toString(),
                host: finalUrl.hostname,
                provider,
                premiumPriceUsd: IMPORTER_PRICE_USD,
                paymentRequiredAfterApproval: true,
                title,
                tagline,
                bio,
                customDomainIntent: finalUrl.hostname,
                media,
                links,
            },
        });
    } catch (error) {
        if (isAbortError(error)) {
            console.warn("Portfolio import timed out.", {
                sourceUrl: sourceUrl.toString(),
            });
            return res.status(504).json({
                success: false,
                error: "Import timed out while loading this site. Try again in a moment.",
            });
        }
        console.error("Portfolio import failed:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to import this site. Try again or fill the form manually.",
        });
    }
}
