const X_USERNAME_RE = /^[A-Za-z0-9_]{1,15}$/;
const RESERVED_X_PATHS = new Set([
    "compose",
    "explore",
    "home",
    "i",
    "intent",
    "messages",
    "notifications",
    "search",
    "settings",
    "share",
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === "object" && !Array.isArray(value);

const stringValue = (value: unknown) =>
    typeof value === "string" ? value.trim() : "";

const finiteCount = (value: unknown) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
};

export const resolveXUsername = (rawValue: string): string | null => {
    const input = String(rawValue ?? "").trim();
    if (!input) return null;

    const direct = input.replace(/^@/, "");
    if (
        X_USERNAME_RE.test(direct) &&
        !RESERVED_X_PATHS.has(direct.toLowerCase())
    ) {
        return direct;
    }

    let url: URL;
    try {
        url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    } catch {
        return null;
    }

    const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    if (
        hostname !== "x.com" &&
        hostname !== "twitter.com" &&
        hostname !== "mobile.twitter.com"
    ) {
        return null;
    }

    const username =
        url.pathname.split("/").filter(Boolean)[0]?.replace(/^@/, "") ?? "";
    if (
        !X_USERNAME_RE.test(username) ||
        RESERVED_X_PATHS.has(username.toLowerCase())
    ) {
        return null;
    }
    return username;
};

export const canonicalXAccountUrl = (username: string) =>
    `https://x.com/${username.toLowerCase()}`;

export type ParsedXPost = {
    accountId: string;
    platform: "X";
    postId: string;
    text: string;
    url: string;
    username: string;
    authorName: string;
    profileImageUrl: string | null;
    accent: string | null;
    mediaUrl: string | null;
    mediaType: string | null;
    publishedAt: Date;
    replyCount: number;
    repostCount: number;
    likeCount: number;
    quoteCount: number;
};

export type XPostIdentity = {
    accountId: string;
    username: string;
    authorName: string;
    profileImageUrl: string | null;
    accent: string | null;
};

const normalizePostText = (
    rawText: string,
    entities: Record<string, unknown> | null,
    hasMedia: boolean,
) => {
    let text = rawText;
    const urls = Array.isArray(entities?.urls) ? entities.urls : [];
    for (const entity of urls) {
        if (!isRecord(entity)) continue;
        const shortUrl = stringValue(entity.url);
        if (!shortUrl) continue;
        const replacement =
            hasMedia && stringValue(entity.media_key)
                ? ""
                : stringValue(entity.display_url) ||
                  stringValue(entity.expanded_url) ||
                  shortUrl;
        text = text.replaceAll(shortUrl, replacement);
    }
    return text
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
};

export const parseXTimelinePayload = (
    payload: unknown,
    identity: XPostIdentity,
): ParsedXPost[] => {
    if (!isRecord(payload) || !Array.isArray(payload.data)) return [];

    const includedMedia = new Map<string, Record<string, unknown>>();
    const mediaRows =
        isRecord(payload.includes) && Array.isArray(payload.includes.media)
            ? payload.includes.media
            : [];
    for (const media of mediaRows) {
        if (!isRecord(media)) continue;
        const mediaKey = stringValue(media.media_key);
        if (mediaKey) includedMedia.set(mediaKey, media);
    }

    const posts: ParsedXPost[] = [];
    const seen = new Set<string>();
    for (const rawPost of payload.data) {
        if (!isRecord(rawPost)) continue;
        const postId = stringValue(rawPost.id);
        if (!/^\d{5,25}$/.test(postId) || seen.has(postId)) continue;
        seen.add(postId);

        const mediaKeys =
            isRecord(rawPost.attachments) &&
            Array.isArray(rawPost.attachments.media_keys)
                ? rawPost.attachments.media_keys
                      .map(stringValue)
                      .filter(Boolean)
                : [];
        const media = mediaKeys
            .map((key) => includedMedia.get(key))
            .find(Boolean);
        const mediaUrl = media
            ? stringValue(media.url) ||
              stringValue(media.preview_image_url) ||
              null
            : null;
        const mediaType = media ? stringValue(media.type) || null : null;
        const entities = isRecord(rawPost.entities) ? rawPost.entities : null;
        const text =
            normalizePostText(
                stringValue(rawPost.text),
                entities,
                Boolean(mediaUrl),
            ) || "View this post on X.";
        const publishedAt = new Date(stringValue(rawPost.created_at));
        if (Number.isNaN(publishedAt.getTime())) continue;
        const metrics = isRecord(rawPost.public_metrics)
            ? rawPost.public_metrics
            : {};

        posts.push({
            accountId: identity.accountId,
            platform: "X",
            postId,
            text: text.slice(0, 5000),
            url: `https://x.com/${identity.username}/status/${postId}`,
            username: identity.username,
            authorName: identity.authorName,
            profileImageUrl: identity.profileImageUrl,
            accent: identity.accent,
            mediaUrl,
            mediaType,
            publishedAt,
            replyCount: finiteCount(metrics.reply_count),
            repostCount: finiteCount(metrics.retweet_count),
            likeCount: finiteCount(metrics.like_count),
            quoteCount: finiteCount(metrics.quote_count),
        });
    }

    return posts.sort(
        (left, right) =>
            right.publishedAt.getTime() - left.publishedAt.getTime(),
    );
};
