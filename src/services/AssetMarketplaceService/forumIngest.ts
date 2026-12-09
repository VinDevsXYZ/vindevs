import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { container } from "@sapphire/framework";
import {
    ChannelType,
    type ForumChannel,
    type Message,
    type ThreadChannel,
} from "discord.js";
import Configuration from "@/Configuration";
import { Prisma } from "@/utils/prisma";
import { getAllGuilds } from "@/services/GuildService";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";
import { sanitizeUserText } from "@/utils/textFilter";
import { sendAiOpsLog } from "@/services/AiOpsLogService";
import { writeJsonFileAtomic } from "@/utils/jsonPersistence";
import {
    callAiText,
    callGeminiJson,
    hasAiTextProvider,
} from "@/services/AiAssistService";

const FORUM_PROMPT_CACHE_PATH = path.join(
    process.cwd(),
    "data",
    "asset-forum-prompt-cache.json"
);
const FORUM_DRAFT_CACHE_PATH = path.join(
    process.cwd(),
    "data",
    "asset-forum-drafts.json"
);
const FORUM_SELLING_CHANNEL_IDS = new Set(
    (process.env.ASSET_FORUM_CHANNEL_IDS ?? "").split(/[\s,]+/).filter(Boolean)
);
const FORUM_SELLER_DMS_ENABLED = false;
export const FORUM_EXAMPLE_BUY_PREFIX = "FORUM_EXAMPLE_BUY:";
export const FORUM_EXAMPLE_REPORT_PREFIX = "FORUM_EXAMPLE_REPORT:";
export const FORUM_EXAMPLE_RATE_PREFIX = "FORUM_EXAMPLE_RATE:";
export const FORUM_SUBMIT_YES_PREFIX = "FORUM_SUBMIT_YES:";
export const FORUM_SUBMIT_NO_PREFIX = "FORUM_SUBMIT_NO:";
const MAX_THREADS_PER_FORUM = 35;
const MAX_PRODUCTS_PER_THREAD = 6;
const THREAD_LOOKBACK_DAYS = 45;
const GEMINI_MIN_INTERVAL_MS = Math.max(
    1000,
    Number(Configuration.thirdParty.gemini.minIntervalMs ?? 7000)
);
const GEMINI_MAX_RETRIES = Math.max(
    1,
    Number(Configuration.thirdParty.gemini.maxRetries ?? 4)
);
const GEMINI_RETRY_BASE_MS = Math.max(
    2000,
    Number(Configuration.thirdParty.gemini.retryBaseMs ?? 8000)
);
const GEMINI_COOLDOWN_MS = Math.max(
    30000,
    Number(Configuration.thirdParty.gemini.cooldownMs ?? 180000)
);
const GEMINI_UNAVAILABLE_MODEL_TTL_MS = Math.max(
    60000,
    Number(Configuration.thirdParty.gemini.unavailableModelTtlMs ?? 21600000)
);
const GEMINI_MAX_BACKOFF_MS = 180000;

type ParsedForumProduct = {
    name: string;
    priceUsd: number | null;
    priceRobux: number | null;
    showcaseUrl: string | null;
    thumbnailUrl: string | null;
};

type ParsedForumListing = {
    summary: string;
    products: ParsedForumProduct[];
    thumbnails: string[];
    showcases: string[];
    parser: "gemini" | "fallback";
};

type ForumPromptCache = {
    licensePromptedThreadIds: string[];
    submissionPromptedThreadIds: string[];
};

type ForumDraftStatus =
    | "PENDING_LICENSE"
    | "AWAITING_CONFIRMATION"
    | "DECLINED"
    | "SUBMITTED";

type ForumDraftRecord = {
    threadId: string;
    guildId: string;
    guildName: string;
    threadTitle: string;
    threadUrl: string;
    sellerId: string;
    parser: "gemini" | "fallback";
    summary: string;
    products: ParsedForumProduct[];
    thumbnails: string[];
    showcases: string[];
    status: ForumDraftStatus;
    submittedListingIds: string[];
    submittedAt: string | null;
    licensePromptSentAt: string | null;
    submissionPromptSentAt: string | null;
    sourceFingerprint: string | null;
    updatedAt: string;
};

type ForumDraftCache = {
    drafts: Record<string, ForumDraftRecord>;
};

export type ForumAssetSyncSummary = {
    scannedForums: number;
    scannedThreads: number;
    importedListings: number;
    promptedSellers: number;
    deactivatedListings: number;
};

export type ForumAssetSyncState = {
    running: boolean;
    startedAt: string | null;
    finishedAt: string | null;
    lastSummary: ForumAssetSyncSummary | null;
    lastError: string | null;
};

const URL_REGEX = /https?:\/\/[^\s<>()]+/gi;
const YOUTUBE_REGEX =
    /https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=[\w-]{6,}|youtu\.be\/[\w-]{6,})[^\s<>()]*/gi;
const IMAGE_SUFFIX_REGEX = /\.(png|jpe?g|webp|gif|bmp|svg)(\?.*)?$/i;
const ASSET_FILE_SUFFIX_REGEX = /\.(rbxm|rbxl|zip|glb|gltf|fbx|obj|mtl|bin)(\?.*)?$/i;
const NAME_LINE_REGEX = /^([A-Za-z0-9][A-Za-z0-9 '&+._/\-]{1,50})\s*:\s*(.*)$/;
const SALE_KEYWORD_REGEX =
    /\b(for sale|selling|sell|price|usd|bucks|robux|r\$|each|buy)\b/i;

const dedupe = <T>(values: T[]) => Array.from(new Set(values));

const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
    });

let geminiNextAllowedAt = 0;
let geminiCooldownUntil = 0;
let geminiQueue: Promise<void> = Promise.resolve();
const geminiUnavailableModels = new Map<string, number>();
let forumSyncRunPromise: Promise<ForumAssetSyncSummary> | null = null;
const forumSyncState: ForumAssetSyncState = {
    running: false,
    startedAt: null,
    finishedAt: null,
    lastSummary: null,
    lastError: null,
};

const enqueueGeminiRequest = async <T>(job: () => Promise<T>) => {
    const queued = geminiQueue.then(job, job);
    geminiQueue = queued.then(
        () => undefined,
        () => undefined
    );
    return queued;
};

const parseRetryAfterMs = (value: string | null) => {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed.length) return null;
    const asSeconds = Number(trimmed);
    if (Number.isFinite(asSeconds) && asSeconds >= 0) {
        return Math.round(asSeconds * 1000);
    }
    const asDate = Date.parse(trimmed);
    if (Number.isFinite(asDate)) {
        return Math.max(0, asDate - Date.now());
    }
    return null;
};

const filterUnavailableGeminiModels = (models: string[]) => {
    const now = Date.now();
    for (const [model, blockedUntil] of geminiUnavailableModels.entries()) {
        if (blockedUntil <= now) {
            geminiUnavailableModels.delete(model);
        }
    }
    const filtered = models.filter(
        (model) => (geminiUnavailableModels.get(model) ?? 0) <= now
    );
    return filtered.length ? filtered : models;
};

const normalizeUrl = (value: string | null | undefined) => {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return null;
        }
        return parsed.toString();
    } catch {
        return null;
    }
};

const isYoutubeUrl = (value: string) =>
    /(?:youtube\.com\/watch\?v=|youtu\.be\/)/i.test(value);

const isImageUrl = (value: string) => IMAGE_SUFFIX_REGEX.test(value);
const looksLikeUrlToken = (value: string) =>
    /^(https?:\/\/|www\.|[a-z0-9.-]+\.[a-z]{2,})(\/|$)/i.test(value.trim());

const normalizeMoney = (value: number | null) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        return null;
    }
    return Number(value.toFixed(2));
};

const escapeRegExp = (value: string) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parseUsdValues = (line: string) => {
    const matches: number[] = [];
    const regex =
        /(?:\$|usd|bucks)\s*([0-9]+(?:\.[0-9]{1,2})?)|([0-9]+(?:\.[0-9]{1,2})?)\s*(?:usd|bucks|\$)/gi;
    let match: RegExpExecArray | null = regex.exec(line);
    while (match) {
        const parsed = Number(match[1] ?? match[2] ?? "");
        if (Number.isFinite(parsed) && parsed > 0) {
            matches.push(parsed);
        }
        match = regex.exec(line);
    }
    return matches;
};

const parseRobuxValues = (line: string) => {
    const matches: number[] = [];
    const regex = /(?:r\$|robux)\s*([0-9]+)|([0-9]+)\s*(?:r\$|robux)/gi;
    let match: RegExpExecArray | null = regex.exec(line);
    while (match) {
        const parsed = Number(match[1] ?? match[2] ?? "");
        if (Number.isFinite(parsed) && parsed > 0) {
            matches.push(parsed);
        }
        match = regex.exec(line);
    }
    return matches;
};

const stripMarkdown = (value: string) =>
    value
        .replace(/```[\s\S]*?```/g, " ")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/^\s*[-*+]\s+/gm, "")
        .replace(/^\s*\d+\.\s+/gm, "")
        .replace(/!\[.*?\]\(.*?\)/g, "")
        .replace(/\[(.*?)\]\(.*?\)/g, "$1")
        .replace(/[*_~]/g, "")
        .replace(/\s+/g, " ")
        .trim();

const buildSummary = (title: string, body: string) => {
    const cleaned = stripMarkdown(body);
    if (!cleaned) return sanitizeUserText(title).slice(0, 200);
    return sanitizeUserText(cleaned).slice(0, 220);
};

const extractUrls = (text: string) =>
    dedupe((text.match(URL_REGEX) ?? []).map((entry) => normalizeUrl(entry) ?? "").filter(Boolean));

const extractYoutubeUrls = (text: string) =>
    dedupe(
        (text.match(YOUTUBE_REGEX) ?? [])
            .map((entry) => normalizeUrl(entry) ?? "")
            .filter(Boolean)
    );

const extractImageCandidates = (message: Message) => {
    const candidates: string[] = [];
    for (const attachment of message.attachments.values()) {
        const normalized = normalizeUrl(attachment.url);
        if (!normalized) continue;
        if (attachment.contentType?.startsWith("image/") || isImageUrl(normalized)) {
            candidates.push(normalized);
        }
    }
    for (const embed of message.embeds) {
        const imageUrl = normalizeUrl(embed.image?.url ?? null);
        const thumbnailUrl = normalizeUrl(embed.thumbnail?.url ?? null);
        if (imageUrl) candidates.push(imageUrl);
        if (thumbnailUrl) candidates.push(thumbnailUrl);
    }
    return dedupe(candidates);
};

const extractAttachmentUrls = (message: Message) =>
    dedupe(
        Array.from(message.attachments.values())
            .map((attachment) => normalizeUrl(attachment.url))
            .filter((value): value is string => Boolean(value))
    );

const hasSupportedAssetAttachment = (message: Message) => {
    for (const attachment of message.attachments.values()) {
        const normalized = normalizeUrl(attachment.url);
        if (!normalized) continue;
        if (attachment.contentType?.startsWith("image/") || isImageUrl(normalized)) {
            continue;
        }
        if (ASSET_FILE_SUFFIX_REGEX.test(normalized)) {
            return true;
        }
        if (
            typeof attachment.name === "string" &&
            ASSET_FILE_SUFFIX_REGEX.test(attachment.name)
        ) {
            return true;
        }
    }
    return false;
};

const extractStructuredBody = (message: Message) => {
    const parts: string[] = [];
    if (message.content?.trim()) {
        parts.push(message.content.trim());
    }
    for (const embed of message.embeds) {
        if (embed.title) parts.push(embed.title);
        if (embed.description) parts.push(embed.description);
        for (const field of embed.fields ?? []) {
            parts.push(`${field.name}: ${field.value}`);
        }
        if (embed.url) parts.push(embed.url);
    }
    return parts.join("\n");
};

const buildThreadSourceFingerprint = (input: {
    threadId: string;
    threadTitle: string;
    starter: Message;
    body: string;
    thumbnails: string[];
}) => {
    const payload = {
        threadId: input.threadId,
        threadTitle: input.threadTitle,
        starterId: input.starter.id,
        starterCreatedAt: input.starter.createdTimestamp ?? null,
        starterEditedAt: input.starter.editedTimestamp ?? null,
        body: input.body,
        thumbnails: dedupe(input.thumbnails).sort(),
        attachments: extractAttachmentUrls(input.starter).sort(),
    };

    return createHash("sha256")
        .update(JSON.stringify(payload))
        .digest("hex");
};

const looksLikeSalePost = (text: string) => {
    if (!text.trim()) return false;
    if (SALE_KEYWORD_REGEX.test(text)) return true;
    return parseUsdValues(text).length > 0 || parseRobuxValues(text).length > 0;
};

const parseForumFallback = (input: {
    title: string;
    body: string;
    thumbnails: string[];
}) => {
    const rawLines = input.body
        .split(/\r?\n/g)
        .map((line) => line.trim())
        .filter(Boolean);
    const products: ParsedForumProduct[] = [];
    let currentProduct: ParsedForumProduct | null = null;

    const ensureProduct = (name: string) => {
        const normalizedName = sanitizeUserText(name).slice(0, 80);
        if (!normalizedName) return null;
        if (looksLikeUrlToken(normalizedName)) return null;
        const existing = products.find(
            (item) => item.name.toLowerCase() === normalizedName.toLowerCase()
        );
        if (existing) {
            currentProduct = existing;
            return existing;
        }
        const created: ParsedForumProduct = {
            name: normalizedName,
            priceUsd: null,
            priceRobux: null,
            showcaseUrl: null,
            thumbnailUrl: null,
        };
        products.push(created);
        currentProduct = created;
        return created;
    };

    for (const line of rawLines) {
        const nameLine = line.match(NAME_LINE_REGEX);
        if (nameLine) {
            const headerName = sanitizeUserText(nameLine[1]).slice(0, 80);
            const entry = looksLikeUrlToken(headerName) ? null : ensureProduct(headerName);
            const urls = extractUrls(nameLine[2] ?? "");
            for (const url of urls) {
                if (entry && !entry.showcaseUrl && isYoutubeUrl(url)) {
                    entry.showcaseUrl = url;
                }
                if (entry && !entry.thumbnailUrl && isImageUrl(url)) {
                    entry.thumbnailUrl = url;
                }
            }
            continue;
        }

        const scopedProduct = currentProduct as ParsedForumProduct | null;
        if (scopedProduct) {
            const lineUrls = extractUrls(line);
            for (const url of lineUrls) {
                if (!scopedProduct.showcaseUrl && isYoutubeUrl(url)) {
                    scopedProduct.showcaseUrl = url;
                } else if (!scopedProduct.thumbnailUrl && isImageUrl(url)) {
                    scopedProduct.thumbnailUrl = url;
                }
            }
        }
    }

    if (!products.length) {
        const fallbackTitle = sanitizeUserText(input.title).slice(0, 80) || "Asset";
        products.push({
            name: fallbackTitle,
            priceUsd: null,
            priceRobux: null,
            showcaseUrl: null,
            thumbnailUrl: null,
        });
    }

    let sharedUsd: number | null = null;
    let sharedRobux: number | null = null;
    let firstUsd: number | null = null;
    let firstRobux: number | null = null;

    for (const line of rawLines) {
        const lower = line.toLowerCase();
        const usd = parseUsdValues(lower).map((value) => normalizeMoney(value));
        const robux = parseRobuxValues(lower).map((value) => normalizeMoney(value));
        const usdValue = usd.find((value) => typeof value === "number") ?? null;
        const robuxValue = robux.find((value) => typeof value === "number") ?? null;

        if (usdValue && firstUsd === null) firstUsd = usdValue;
        if (robuxValue && firstRobux === null) firstRobux = robuxValue;

        let assigned = false;
        for (const product of products) {
            const nameLower = product.name.toLowerCase();
            if (lower.includes(nameLower)) {
                const escapedName = escapeRegExp(nameLower);
                const namedUsdMatch = lower.match(
                    new RegExp(
                        `${escapedName}[^\\n]{0,40}?(?:\\$\\s*([0-9]+(?:\\.[0-9]{1,2})?)|([0-9]+(?:\\.[0-9]{1,2})?)\\s*(?:usd|bucks))`,
                        "i"
                    )
                );
                const namedRobuxMatch = lower.match(
                    new RegExp(
                        `${escapedName}[^\\n]{0,40}?(?:r\\$\\s*([0-9]+)|([0-9]+)\\s*robux)`,
                        "i"
                    )
                );
                const namedUsd = normalizeMoney(
                    Number(namedUsdMatch?.[1] ?? namedUsdMatch?.[2] ?? NaN)
                );
                const namedRobux = normalizeMoney(
                    Number(namedRobuxMatch?.[1] ?? namedRobuxMatch?.[2] ?? NaN)
                );
                if (namedUsd !== null) {
                    product.priceUsd = namedUsd;
                } else if (usdValue !== null) {
                    product.priceUsd = usdValue;
                }
                if (namedRobux !== null) {
                    product.priceRobux = namedRobux;
                } else if (robuxValue !== null) {
                    product.priceRobux = robuxValue;
                }
                assigned = true;
            }
        }

        if (!assigned && /\beach\b/i.test(lower)) {
            if (usdValue !== null) sharedUsd = usdValue;
            if (robuxValue !== null) sharedRobux = robuxValue;
        }
    }

    for (const product of products) {
        if (product.priceUsd === null && sharedUsd !== null) {
            product.priceUsd = sharedUsd;
        }
        if (product.priceRobux === null && sharedRobux !== null) {
            product.priceRobux = sharedRobux;
        }
    }

    if (products.length === 1) {
        if (products[0].priceUsd === null && firstUsd !== null) {
            products[0].priceUsd = firstUsd;
        }
        if (products[0].priceRobux === null && firstRobux !== null) {
            products[0].priceRobux = firstRobux;
        }
    }

    const showcases = extractYoutubeUrls(input.body);
    let showcaseIndex = 0;
    for (const product of products) {
        if (!product.showcaseUrl && showcases[showcaseIndex]) {
            product.showcaseUrl = showcases[showcaseIndex];
            showcaseIndex += 1;
        }
    }

    const thumbnails = dedupe(input.thumbnails);
    for (const product of products) {
        if (!product.thumbnailUrl && thumbnails[0]) {
            product.thumbnailUrl = thumbnails[0];
        }
    }

    return {
        summary: buildSummary(input.title, input.body),
        products,
        thumbnails,
        showcases,
        parser: "fallback" as const,
    };
};

const extractJsonObject = (value: string) => {
    const trimmed = value.trim();
    const fenced = trimmed
        .replace(/^```json/i, "")
        .replace(/^```/i, "")
        .replace(/```$/i, "")
        .trim();
    const start = fenced.indexOf("{");
    const end = fenced.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) return null;
    return fenced.slice(start, end + 1);
};

const callGemini = async (input: {
    prompt: string;
    responseMimeType?: string;
    contextKey: string;
}) => {
    const text = await callAiText(input.prompt, input.contextKey, {
        responseMimeType:
            input.responseMimeType === "application/json"
                ? "application/json"
                : "text/plain",
    }).catch(() => null);

    if (!text) {
        await sendAiOpsLog({
            title: "AI Parser Fallback",
            key: `ai-fallback:${input.contextKey}`,
            autoUpdate: true,
            lines: [
                `Context: ${input.contextKey}`,
                "No AI provider returned a usable response.",
                "Fallback parser/output was used.",
            ],
        }).catch(() => null);
    }

    return text;
};

const parseGeminiListing = async (input: {
    title: string;
    body: string;
    thumbnails: string[];
}) => {
    if (!hasAiTextProvider()) return null;

    const prompt = [
        "You extract sellable asset entries from a forum post.",
        "Return only strict JSON with this shape:",
        '{"summary":"string","products":[{"name":"string","priceUsd":number|null,"priceRobux":number|null,"showcaseUrl":"string|null","thumbnailUrl":"string|null"}]}',
        "Rules:",
        "- Use one product per separately named item.",
        "- If text says each price, apply to all items.",
        "- Parse USD and Robux independently.",
        "- Showcase URL should be the best YouTube URL for that product when possible.",
        "- thumbnailUrl should be an image URL if present; otherwise null.",
        "",
        `Thread title: ${input.title}`,
        "Forum post content:",
        input.body.slice(0, 6000),
        "",
        input.thumbnails.length
            ? `Image candidates: ${input.thumbnails.join(", ")}`
            : "Image candidates: none",
    ].join("\n");

    try {
        const parsed = (await callGeminiJson(
            prompt,
            `forum-parse:${input.title.slice(0, 40).toLowerCase()}`
        )) as {
            summary?: unknown;
            products?: Array<{
                name?: unknown;
                priceUsd?: unknown;
                priceRobux?: unknown;
                showcaseUrl?: unknown;
                thumbnailUrl?: unknown;
            }>;
        } | null;
        if (!parsed) return null;

        const products = Array.isArray(parsed.products)
            ? parsed.products
                  .map((entry) => {
                      const name =
                          typeof entry?.name === "string"
                              ? sanitizeUserText(entry.name).slice(0, 80)
                              : "";
                      if (!name) return null;
                      return {
                          name,
                          priceUsd: normalizeMoney(
                              typeof entry.priceUsd === "number"
                                  ? entry.priceUsd
                                  : null
                          ),
                          priceRobux: normalizeMoney(
                              typeof entry.priceRobux === "number"
                                  ? entry.priceRobux
                                  : null
                          ),
                          showcaseUrl: normalizeUrl(
                              typeof entry.showcaseUrl === "string"
                                  ? entry.showcaseUrl
                                  : null
                          ),
                          thumbnailUrl: normalizeUrl(
                              typeof entry.thumbnailUrl === "string"
                                  ? entry.thumbnailUrl
                                  : null
                          ),
                      } satisfies ParsedForumProduct;
                  })
                  .filter(Boolean) as ParsedForumProduct[]
            : [];
        if (!products.length) return null;

        const summary =
            typeof parsed.summary === "string" && parsed.summary.trim().length
                ? sanitizeUserText(parsed.summary).slice(0, 220)
                : buildSummary(input.title, input.body);
        const thumbnails = dedupe(
            products
                .map((product) => product.thumbnailUrl)
                .concat(input.thumbnails)
                .filter((value): value is string => Boolean(value))
        );
        const showcases = dedupe(
            products
                .map((product) => product.showcaseUrl)
                .filter((value): value is string => Boolean(value))
        );

        return {
            summary,
            products,
            thumbnails,
            showcases,
            parser: "gemini" as const,
        };
    } catch {
        return null;
    }
};

const parseForumListing = async (input: {
    title: string;
    body: string;
    thumbnails: string[];
}) => {
    const geminiParsed = await parseGeminiListing(input);
    if (geminiParsed) return geminiParsed;
    return parseForumFallback(input);
};

const readPromptCache = async (): Promise<{
    licensePrompted: Set<string>;
    submissionPrompted: Set<string>;
}> => {
    try {
        const raw = await fs.readFile(FORUM_PROMPT_CACHE_PATH, "utf-8");
        const parsed = JSON.parse(raw) as ForumPromptCache;
        const licensePrompted = new Set(
            Array.isArray(parsed.licensePromptedThreadIds)
                ? parsed.licensePromptedThreadIds.filter(
                      (value) => typeof value === "string"
                  )
                : []
        );
        const submissionPrompted = new Set(
            Array.isArray(parsed.submissionPromptedThreadIds)
                ? parsed.submissionPromptedThreadIds.filter(
                      (value) => typeof value === "string"
                  )
                : []
        );
        return {
            licensePrompted,
            submissionPrompted,
        };
    } catch {
        return {
            licensePrompted: new Set(),
            submissionPrompted: new Set(),
        };
    }
};

const writePromptCache = async (cache: {
    licensePrompted: Set<string>;
    submissionPrompted: Set<string>;
}) => {
    await fs.mkdir(path.dirname(FORUM_PROMPT_CACHE_PATH), {
        recursive: true,
    });
    const payload: ForumPromptCache = {
        licensePromptedThreadIds: Array.from(cache.licensePrompted),
        submissionPromptedThreadIds: Array.from(cache.submissionPrompted),
    };
    await writeJsonFileAtomic(FORUM_PROMPT_CACHE_PATH, payload);
};

const readForumDraftCache = async (): Promise<Map<string, ForumDraftRecord>> => {
    try {
        const raw = await fs.readFile(FORUM_DRAFT_CACHE_PATH, "utf-8");
        const parsed = JSON.parse(raw) as ForumDraftCache;
        const entries = parsed?.drafts && typeof parsed.drafts === "object" ? parsed.drafts : {};
        const next = new Map<string, ForumDraftRecord>();
        Object.entries(entries).forEach(([threadId, entry]) => {
            if (!entry || typeof entry !== "object") return;
            if (typeof entry.threadId !== "string") return;
            if (typeof entry.sellerId !== "string") return;
            next.set(threadId, {
                threadId: entry.threadId,
                guildId: String(entry.guildId ?? ""),
                guildName: String(entry.guildName ?? ""),
                threadTitle: String(entry.threadTitle ?? ""),
                threadUrl: String(entry.threadUrl ?? ""),
                sellerId: entry.sellerId,
                parser: entry.parser === "gemini" ? "gemini" : "fallback",
                summary: String(entry.summary ?? ""),
                products: Array.isArray(entry.products)
                    ? entry.products
                          .map((product) => ({
                              name: sanitizeUserText(String(product?.name ?? "")).slice(0, 80),
                              priceUsd: normalizeMoney(
                                  typeof product?.priceUsd === "number"
                                      ? product.priceUsd
                                      : null
                              ),
                              priceRobux: normalizeMoney(
                                  typeof product?.priceRobux === "number"
                                      ? product.priceRobux
                                      : null
                              ),
                              showcaseUrl: normalizeUrl(
                                  typeof product?.showcaseUrl === "string"
                                      ? product.showcaseUrl
                                      : null
                              ),
                              thumbnailUrl: normalizeUrl(
                                  typeof product?.thumbnailUrl === "string"
                                      ? product.thumbnailUrl
                                      : null
                              ),
                          }))
                          .filter((product) => Boolean(product.name))
                    : [],
                thumbnails: Array.isArray(entry.thumbnails)
                    ? entry.thumbnails
                          .map((value) =>
                              normalizeUrl(typeof value === "string" ? value : null)
                          )
                          .filter((value): value is string => Boolean(value))
                    : [],
                showcases: Array.isArray(entry.showcases)
                    ? entry.showcases
                          .map((value) =>
                              normalizeUrl(typeof value === "string" ? value : null)
                          )
                          .filter((value): value is string => Boolean(value))
                    : [],
                status:
                    entry.status === "SUBMITTED" ||
                    entry.status === "DECLINED" ||
                    entry.status === "AWAITING_CONFIRMATION" ||
                    entry.status === "PENDING_LICENSE"
                        ? entry.status
                        : "PENDING_LICENSE",
                submittedListingIds: Array.isArray(entry.submittedListingIds)
                    ? entry.submittedListingIds.filter(
                          (value) => typeof value === "string"
                      )
                    : [],
                submittedAt:
                    typeof entry.submittedAt === "string" ? entry.submittedAt : null,
                licensePromptSentAt:
                    typeof entry.licensePromptSentAt === "string"
                        ? entry.licensePromptSentAt
                        : null,
                submissionPromptSentAt:
                    typeof entry.submissionPromptSentAt === "string"
                        ? entry.submissionPromptSentAt
                        : null,
                sourceFingerprint:
                    typeof entry.sourceFingerprint === "string"
                        ? entry.sourceFingerprint
                        : null,
                updatedAt:
                    typeof entry.updatedAt === "string"
                        ? entry.updatedAt
                        : new Date().toISOString(),
            });
        });
        return next;
    } catch {
        return new Map();
    }
};

const writeForumDraftCache = async (drafts: Map<string, ForumDraftRecord>) => {
    await fs.mkdir(path.dirname(FORUM_DRAFT_CACHE_PATH), {
        recursive: true,
    });
    const payload: ForumDraftCache = {
        drafts: Object.fromEntries(drafts),
    };
    await writeJsonFileAtomic(FORUM_DRAFT_CACHE_PATH, payload);
};

const fetchForumThreads = async (forum: ForumChannel) => {
    const active = await forum.threads.fetchActive().catch(() => null);
    const archived = await forum.threads
        .fetchArchived({ limit: MAX_THREADS_PER_FORUM })
        .catch(() => null);

    const threadMap = new Map<string, ThreadChannel>();
    for (const thread of active?.threads?.values() ?? []) {
        threadMap.set(thread.id, thread);
    }
    for (const thread of archived?.threads?.values() ?? []) {
        threadMap.set(thread.id, thread);
    }

    const cutoff = Date.now() - THREAD_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
    return Array.from(threadMap.values())
        .filter((thread) => (thread.createdTimestamp ?? Date.now()) >= cutoff)
        .sort((a, b) => (b.createdTimestamp ?? 0) - (a.createdTimestamp ?? 0))
        .slice(0, MAX_THREADS_PER_FORUM);
};

const buildSkuKey = (threadId: string, name: string, ordinal: number) => {
    const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40);
    const safeSlug = slug || `item-${ordinal + 1}`;
    return `forum:${threadId}:${safeSlug}`;
};

const buildImportedDescription = (input: {
    summary: string;
    product: ParsedForumProduct;
    threadUrl: string;
}) => {
    const lines = [
        input.summary,
        "",
        `Source forum post: ${input.threadUrl}`,
        input.product.showcaseUrl
            ? `Showcase: ${input.product.showcaseUrl}`
            : "Showcase: Not provided",
        input.product.priceUsd !== null
            ? `Price (USD): $${input.product.priceUsd.toFixed(2)}`
            : input.product.priceRobux !== null
            ? `Price (Robux): R$${Math.round(input.product.priceRobux)}`
            : "Price: On request",
    ];
    return sanitizeUserText(lines.filter(Boolean).join("\n")).slice(0, 3000);
};

const removeListingDeliveries = async (listingId: string) => {
    const deliveries = await Prisma.assetDelivery.findMany({
        where: { listingId },
    });
    for (const delivery of deliveries) {
        try {
            const channel =
                container.client.channels.cache.get(delivery.channelId) ??
                (await container.client.channels.fetch(delivery.channelId));
            if (channel?.isThread()) {
                await channel.delete("Remove deactivated asset marketplace listing").catch(
                    () => null
                );
            } else if (channel?.isTextBased()) {
                const message = await channel.messages
                    .fetch(delivery.messageId)
                    .catch(() => null);
                if (message) {
                    await message.delete().catch(() => null);
                }
            }
        } catch {
            // Ignore stale delivery cleanup failures.
        }
    }
    await Prisma.assetDelivery.deleteMany({
        where: { listingId },
    });
};

const formatPriceLabel = (product: ParsedForumProduct) => {
    if (product.priceUsd !== null) {
        return `$${product.priceUsd.toFixed(2)} USD`;
    }
    if (product.priceRobux !== null) {
        return `R$${Math.round(product.priceRobux)} Robux`;
    }
    return "Price on request";
};

const createExampleSellingForm = (
    threadTitle: string,
    threadUrl: string,
    sellerId: string,
    parsed: ParsedForumListing
) => {
    const thumbnail = parsed.thumbnails[0] ?? "Add one thumbnail image URL";
    const pricingSummary = parsed.products
        .map((product) => `${product.name}: ${formatPriceLabel(product)}`)
        .join(" | ");
    const lines = [
        `Title: ${threadTitle}`,
        "Category: Assets for Sale",
        `Seller: <@${sellerId}>`,
        `Seller ID: ${sellerId}`,
        `Thumbnail: ${thumbnail}`,
        "",
        "Products:",
    ];
    parsed.products.forEach((product, index) => {
        lines.push(`${index + 1}. ${product.name}, ${formatPriceLabel(product)}`);
    });
    lines.push("");
    lines.push("Showcase Links:");
    parsed.products.forEach((product) => {
        if (product.showcaseUrl) {
            lines.push(`- ${product.name}: ${product.showcaseUrl}`);
        }
    });
    if (!parsed.products.some((product) => product.showcaseUrl)) {
        lines.push("- Add at least one YouTube showcase URL");
    }
    lines.push("");
    lines.push("Pricing Summary:");
    lines.push(pricingSummary || "Price on request");
    lines.push("");
    lines.push(
        "Buttons: [Buy Asset] [Report] [Rate Developer] (example preview buttons)"
    );
    lines.push("");
    lines.push(`Source Thread: ${threadUrl}`);
    return lines.join("\n").trim();
};

const createAiExampleSellingForm = async (input: {
    threadTitle: string;
    threadUrl: string;
    sellerId: string;
    parsed: ParsedForumListing;
}) => {
    const fallback = createExampleSellingForm(
        input.threadTitle,
        input.threadUrl,
        input.sellerId,
        input.parsed
    );
    if (!hasAiTextProvider()) return fallback;
    const prompt = [
        "Rewrite parsed selling data into one strong, clean sales listing draft.",
        "Return plain text only (no markdown code fences).",
        "The output must be readable and buyer-focused.",
        "Never use a URL as a product name. If name is unclear, use the thread title.",
        "Use this exact structure:",
        "Title: ...",
        "Category: Assets for Sale",
        "Seller: <@...>",
        "Seller ID: ...",
        "Thumbnail: <url or placeholder>",
        "Products:",
        "1. Name, Price",
        "2. Name, Price",
        "Showcase Links:",
        "- Name: URL",
        "Pricing Summary: <all products and prices gathered together in one line>",
        "Buttons: [Buy Asset] [Report] [Rate Developer] (example preview buttons)",
        "Source Thread: ...",
        "",
        `Original Thread Title: ${input.threadTitle}`,
        `Thread URL: ${input.threadUrl}`,
        `Seller ID: ${input.sellerId}`,
        `Parsed data JSON: ${JSON.stringify({
            summary: input.parsed.summary,
            thumbnails: input.parsed.thumbnails,
            products: input.parsed.products.map((product) => ({
                name: product.name,
                priceUsd: product.priceUsd,
                priceRobux: product.priceRobux,
                showcaseUrl: product.showcaseUrl,
                thumbnailUrl: product.thumbnailUrl,
            })),
        })}`,
    ].join("\n");

    try {
        const generated = await callGemini({
            prompt,
            contextKey: `forum-draft:${input.threadTitle.slice(0, 40).toLowerCase()}`,
        });
        if (!generated) return fallback;
        return generated.slice(0, 1500);
    } catch {
        return fallback;
    }
};

const createSubmissionPromptLines = (input: {
    threadUrl: string;
    examplePost: string;
}) => {
    return [
        "This is the reconstructed listing preview from your forum post.",
        "Would you wish to post this for staff review?",
        "Submission requires at least one supported asset file attached in the source forum post. Empty placeholder files are rejected.",
        "",
        `Forum thread: ${input.threadUrl}`,
        "",
        "Reconstructed listing preview:",
        "```",
        input.examplePost.slice(0, 1200),
        "```",
    ];
};

const buildSourceMessagePreviewLines = (message: Message) => {
    const lines: string[] = [];
    const content = message.content?.trim() ?? "";
    if (content.length > 0) {
        lines.push("Source Message (raw):");
        lines.push("```");
        lines.push(content.slice(0, 1200));
        lines.push("```");
    } else {
        lines.push("Source Message (raw): No plain text content.");
    }

    const attachmentUrls = Array.from(message.attachments.values())
        .map((attachment) => normalizeUrl(attachment.url))
        .filter((value): value is string => Boolean(value));
    if (attachmentUrls.length) {
        lines.push("Source Attachments:");
        attachmentUrls.slice(0, 6).forEach((url) => {
            lines.push(`- ${url}`);
        });
    }

    return lines;
};

const buildForumExampleActionRows = (input: {
    threadId: string;
    threadUrl: string;
    includeSubmitActions?: boolean;
}) => {
    const rows: Array<Record<string, unknown>> = [];

    if (input.includeSubmitActions) {
        rows.push({
            type: 1,
            components: [
                {
                    type: 2,
                    style: 3,
                    custom_id: `${FORUM_SUBMIT_YES_PREFIX}${input.threadId}`,
                    label: "Yes, Submit for Review",
                },
                {
                    type: 2,
                    style: 2,
                    custom_id: `${FORUM_SUBMIT_NO_PREFIX}${input.threadId}`,
                    label: "Not now",
                },
            ],
        });
    }

    rows.push({
        type: 1,
        components: [
            {
                type: 2,
                style: 2,
                custom_id: `${FORUM_EXAMPLE_BUY_PREFIX}${input.threadId}`,
                label: "Buy Asset",
            },
            {
                type: 2,
                style: 2,
                custom_id: `${FORUM_EXAMPLE_REPORT_PREFIX}${input.threadId}`,
                label: "Report",
            },
            {
                type: 2,
                style: 2,
                custom_id: `${FORUM_EXAMPLE_RATE_PREFIX}${input.threadId}`,
                label: "Rate Developer",
            },
        ],
    });

    rows.push({
        type: 1,
        components: [
            {
                type: 2,
                style: 5,
                label: "Open Source Thread",
                url: input.threadUrl,
            },
        ],
    });

    return rows;
};

const upsertForumDraft = (
    drafts: Map<string, ForumDraftRecord>,
    input: {
        threadId: string;
        guildId: string;
        guildName: string;
        threadTitle: string;
        threadUrl: string;
        sellerId: string;
        parser: "gemini" | "fallback";
        summary: string;
        products: ParsedForumProduct[];
        thumbnails: string[];
        showcases: string[];
        status: ForumDraftStatus;
        sourceFingerprint: string | null;
    }
) => {
    const previous = drafts.get(input.threadId);
    const submittedListingIds = previous?.submittedListingIds ?? [];
    const submittedAt = previous?.submittedAt ?? null;
    const licensePromptSentAt = previous?.licensePromptSentAt ?? null;
    const submissionPromptSentAt = previous?.submissionPromptSentAt ?? null;
    const nextStatus: ForumDraftStatus =
        previous?.status === "SUBMITTED"
            ? "SUBMITTED"
            : input.status;
    const next: ForumDraftRecord = {
        threadId: input.threadId,
        guildId: input.guildId,
        guildName: input.guildName,
        threadTitle: input.threadTitle,
        threadUrl: input.threadUrl,
        sellerId: input.sellerId,
        parser: input.parser,
        summary: input.summary,
        products: input.products.slice(0, MAX_PRODUCTS_PER_THREAD),
        thumbnails: dedupe(input.thumbnails).slice(0, 6),
        showcases: dedupe(input.showcases).slice(0, 6),
        status: nextStatus,
        submittedListingIds,
        submittedAt,
        licensePromptSentAt,
        submissionPromptSentAt,
        sourceFingerprint: input.sourceFingerprint ?? previous?.sourceFingerprint ?? null,
        updatedAt: new Date().toISOString(),
    };
    drafts.set(input.threadId, next);
    return next;
};

export const getForumDraftRecord = async (threadId: string) => {
    const drafts = await readForumDraftCache();
    return drafts.get(threadId) ?? null;
};

export const setForumDraftStatus = async (input: {
    threadId: string;
    sellerId: string;
    status: ForumDraftStatus;
}) => {
    const drafts = await readForumDraftCache();
    const draft = drafts.get(input.threadId);
    if (!draft) {
        throw new Error("Forum draft not found.");
    }
    if (draft.sellerId !== input.sellerId) {
        throw new Error("You can only update your own forum draft.");
    }
    draft.status = input.status;
    draft.updatedAt = new Date().toISOString();
    drafts.set(input.threadId, draft);
    await writeForumDraftCache(drafts);
    return draft;
};

export const submitForumDraftToReview = async (input: {
    threadId: string;
    sellerId: string;
}) => {
    const drafts = await readForumDraftCache();
    const draft = drafts.get(input.threadId);
    if (!draft) {
        throw new Error("Forum draft not found.");
    }
    if (draft.sellerId !== input.sellerId) {
        throw new Error("You can only submit your own forum draft.");
    }

    const sourceGuild =
        container.client.guilds.cache.get(draft.guildId) ??
        (await container.client.guilds.fetch(draft.guildId).catch(() => null));
    const sourceChannel =
        sourceGuild?.channels.cache.get(draft.threadId) ??
        (await sourceGuild?.channels.fetch(draft.threadId).catch(() => null));
    const sourceStarter =
        sourceChannel && sourceChannel.isThread()
            ? await sourceChannel.fetchStarterMessage().catch(() => null)
            : null;
    if (!sourceStarter || !hasSupportedAssetAttachment(sourceStarter)) {
        throw new Error(
            "Submission requires at least one asset file attachment in the source forum post (.rbxm/.rbxl/.zip/.glb/.gltf/.fbx/.obj)."
        );
    }

    const listingIds: string[] = [];
    let created = 0;
    let updated = 0;

    for (const [index, product] of draft.products
        .slice(0, MAX_PRODUCTS_PER_THREAD)
        .entries()) {
        const sku = buildSkuKey(draft.threadId, product.name, index);
        const thumbnail = product.thumbnailUrl ?? draft.thumbnails[0] ?? null;
        const description = buildImportedDescription({
            summary: draft.summary,
            product,
            threadUrl: draft.threadUrl,
        });

        const existing = await Prisma.assetListing.findFirst({
            where: {
                sellerId: input.sellerId,
                sku,
            },
            select: { id: true },
        });

        if (existing) {
            const updatedListing = await Prisma.assetListing.update({
                where: { id: existing.id },
                data: {
                    title: product.name,
                    shortDescription: draft.summary.slice(0, 220),
                    description,
                    status: "PENDING_REVIEW",
                    requiredApprovals: 1,
                    approvedAt: null,
                    rejectedAt: null,
                    rejectionReason: null,
                    priceUsd: product.priceUsd,
                    category: "forum",
                    assetType: "listing",
                    tags: ["forum-import", "assets-for-sale", draft.parser],
                    includedItems:
                        "See source forum thread for included files and deliverables.",
                    importInstructions: draft.threadUrl,
                    licenseTerms:
                        "Submitted by seller from forum draft. Staff review required before publishing.",
                    thumbnailUrl: thumbnail,
                    previewModelUrl: product.showcaseUrl,
                    origin: "Forum Submission",
                    sourceGuildId: draft.guildId || null,
                },
            });
            listingIds.push(updatedListing.id);
            updated += 1;
            continue;
        }

        const createdListing = await Prisma.assetListing.create({
            data: {
                sellerId: input.sellerId,
                title: product.name,
                shortDescription: draft.summary.slice(0, 220),
                description,
                status: "PENDING_REVIEW",
                requiredApprovals: 1,
                priceUsd: product.priceUsd,
                sku,
                category: "forum",
                assetType: "listing",
                tags: ["forum-import", "assets-for-sale", draft.parser],
                includedItems:
                    "See source forum thread for included files and deliverables.",
                importInstructions: draft.threadUrl,
                licenseTerms:
                    "Submitted by seller from forum draft. Staff review required before publishing.",
                thumbnailUrl: thumbnail,
                previewModelUrl: product.showcaseUrl,
                origin: "Forum Submission",
                sourceGuildId: draft.guildId || null,
                media: thumbnail
                    ? {
                          create: [
                              {
                                  url: thumbnail,
                                  caption: "Forum thumbnail",
                                  order: 0,
                              },
                          ],
                      }
                    : undefined,
            },
        });
        listingIds.push(createdListing.id);
        created += 1;
    }

    if (!listingIds.length) {
        throw new Error("No products were found in this forum draft.");
    }

    draft.status = "SUBMITTED";
    draft.submittedListingIds = listingIds;
    draft.submittedAt = new Date().toISOString();
    draft.updatedAt = new Date().toISOString();
    drafts.set(draft.threadId, draft);
    await writeForumDraftCache(drafts);

    return {
        draft,
        listingIds,
        created,
        updated,
    };
};

export const getForumAssetSyncState = (): ForumAssetSyncState => ({
    running: forumSyncState.running,
    startedAt: forumSyncState.startedAt,
    finishedAt: forumSyncState.finishedAt,
    lastSummary: forumSyncState.lastSummary
        ? { ...forumSyncState.lastSummary }
        : null,
    lastError: forumSyncState.lastError,
});

export const syncForumAssetsForSale = async () => {
    if (forumSyncRunPromise) {
        return forumSyncRunPromise;
    }

    forumSyncState.running = true;
    forumSyncState.startedAt = new Date().toISOString();
    forumSyncState.finishedAt = null;
    forumSyncState.lastError = null;

    const run = async (): Promise<ForumAssetSyncSummary> => {
    const guilds = await getAllGuilds();
    const promptCache = await readPromptCache();
    const drafts = await readForumDraftCache();

    let scannedForums = 0;
    let scannedThreads = 0;
    let importedListings = 0;
    let promptedSellers = 0;
    let deactivatedListings = 0;
    for (const guild of guilds) {
        if (!guild.id) continue;
        try {
            const discordGuild =
                container.client.guilds.cache.get(guild.id) ??
                (await container.client.guilds.fetch(guild.id));
            const channels = await discordGuild.channels.fetch();
            const forums = Array.from(channels.values()).filter(
                (channel): channel is ForumChannel =>
                    Boolean(
                        channel &&
                            channel.type === ChannelType.GuildForum &&
                            FORUM_SELLING_CHANNEL_IDS.has(channel.id)
                    )
            );
            if (!forums.length) continue;

            for (const forum of forums) {
                scannedForums += 1;
                const threads = await fetchForumThreads(forum);
                for (const thread of threads) {
                    scannedThreads += 1;
                    const starter = await thread.fetchStarterMessage().catch(() => null);
                    if (!starter) continue;

                    const sellerId = thread.ownerId ?? starter.author?.id ?? null;
                    if (!sellerId || starter.author?.bot) continue;

                    const threadBody = extractStructuredBody(starter);
                    if (!threadBody.trim()) continue;
                    if (!looksLikeSalePost(threadBody)) continue;
                    const thumbnails = extractImageCandidates(starter);
                    const sourceFingerprint = buildThreadSourceFingerprint({
                        threadId: thread.id,
                        threadTitle: thread.name,
                        starter,
                        body: threadBody,
                        thumbnails,
                    });
                    const existingDraft = drafts.get(thread.id);
                    const submissionPrompted =
                        promptCache.submissionPrompted.has(thread.id) ||
                        Boolean(existingDraft?.submissionPromptSentAt);
                    const sourceUnchanged =
                        existingDraft?.sourceFingerprint === sourceFingerprint;
                    const hasPendingPrompt =
                        existingDraft?.status !== "SUBMITTED" && !submissionPrompted;
                    if (sourceUnchanged && !hasPendingPrompt) {
                        continue;
                    }

                    const parsed = await parseForumListing({
                        title: thread.name,
                        body: threadBody,
                        thumbnails,
                    });
                    if (!parsed.products.length) continue;

                    upsertForumDraft(drafts, {
                        threadId: thread.id,
                        guildId: guild.id,
                        guildName: guild.name,
                        threadTitle: thread.name,
                        threadUrl: thread.url,
                        sellerId,
                        parser: parsed.parser,
                        summary: parsed.summary,
                        products: parsed.products,
                        thumbnails: parsed.thumbnails,
                        showcases: parsed.showcases,
                        status: "AWAITING_CONFIRMATION",
                        sourceFingerprint,
                    });

                    const exampleForm = await createAiExampleSellingForm({
                        threadTitle: thread.name,
                        threadUrl: thread.url,
                        sellerId,
                        parsed,
                    });
                    const sourceMessagePreviewLines = buildSourceMessagePreviewLines(
                        starter
                    );

                    await sendAiOpsLog({
                        title: "AI Forum Draft Preview",
                        key: `forum-draft-preview:${thread.id}`,
                        autoUpdate: true,
                        lines: [
                            `Guild: ${guild.name} (${guild.id})`,
                            `Forum Channel: ${forum.name} (${forum.id})`,
                            `Thread: ${thread.name} (${thread.id})`,
                            `Thread URL: ${thread.url}`,
                            `Starter Message URL: ${starter.url}`,
                            `Seller: <@${sellerId}> (${sellerId})`,
                            `Parser: ${parsed.parser}`,
                            "",
                            ...sourceMessagePreviewLines,
                            "",
                            exampleForm,
                        ],
                    }).catch(() => null);

                    const currentDraft = drafts.get(thread.id);
                    if (currentDraft?.status === "SUBMITTED") {
                        continue;
                    }

                    const alreadyPromptedSubmission =
                        promptCache.submissionPrompted.has(thread.id) ||
                        Boolean(currentDraft?.submissionPromptSentAt);
                    if (!alreadyPromptedSubmission) {
                        const dmLines = createSubmissionPromptLines({
                            threadUrl: thread.url,
                            examplePost: exampleForm,
                        });
                        const dmSent = FORUM_SELLER_DMS_ENABLED
                            ? await sendUserDirectMessage({
                                  userId: sellerId,
                                  embed: buildStandardDmEmbed({
                                      title: "Asset listing preview ready to submit",
                                      lines: dmLines,
                                      footer: [
                                          "Forum asset scanner",
                                          "Choose Yes to submit for staff review",
                                      ],
                                  }),
                                  components: buildForumExampleActionRows({
                                      threadId: thread.id,
                                      threadUrl: thread.url,
                                      includeSubmitActions: true,
                                  }),
                              })
                            : false;
                        if (dmSent) {
                            promptCache.submissionPrompted.add(thread.id);
                            if (currentDraft) {
                                currentDraft.submissionPromptSentAt =
                                    new Date().toISOString();
                                currentDraft.updatedAt = new Date().toISOString();
                            }
                            promptedSellers += 1;
                            await writePromptCache(promptCache).catch(() => null);
                            await writeForumDraftCache(drafts).catch(() => null);
                            await sendAiOpsLog({
                                title: "Forum Seller DM Sent",
                                key: `forum-dm-submit:${thread.id}`,
                                autoUpdate: true,
                                lines: [
                                    `Seller: <@${sellerId}> (${sellerId})`,
                                    `Thread: ${thread.url}`,
                                    "",
                                    ...dmLines,
                                ],
                            }).catch(() => null);
                        }
                    }
                }
            }
        } catch (error) {
            console.error(
                `Failed to sync forum assets for guild ${guild.id}:`,
                error
            );
        }
    }

    await writePromptCache(promptCache).catch(() => null);
    await writeForumDraftCache(drafts).catch(() => null);

    return {
        scannedForums,
        scannedThreads,
        importedListings,
        promptedSellers,
        deactivatedListings,
    };
    };

    forumSyncRunPromise = run();
    try {
        const summary = await forumSyncRunPromise;
        forumSyncState.lastSummary = { ...summary };
        return summary;
    } catch (error) {
        forumSyncState.lastError =
            error instanceof Error ? error.message : String(error);
        throw error;
    } finally {
        forumSyncState.running = false;
        forumSyncState.finishedAt = new Date().toISOString();
        forumSyncRunPromise = null;
    }
};
