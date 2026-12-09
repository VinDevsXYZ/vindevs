import { Prisma, logPrismaError } from "@utils/prisma";
import { logMessage } from "@utils/logger";

// VideoFeedService turns a followed YouTube channel into a set of individual
// "featured" videos. Channels are synced by pulling YouTube's public RSS uploads
// feed (https://www.youtube.com/feeds/videos.xml?channel_id=UC...), which needs
// no API key. The home hub then renders those videos with an inline player
// instead of a link that navigates away to the channel.

export type VideoChannelRecord = {
    id: string;
    platform: string;
    label: string;
    channelUrl: string;
    channelRef: string;
    accent: string | null;
    position: number;
    enabled: boolean;
    lastSyncedAt: Date | null;
    lastError: string | null;
    lastVideoCount: number;
    createdAt: Date;
    updatedAt: Date;
};

export type FeaturedVideoRecord = {
    id: string;
    platform: string;
    videoId: string;
    title: string;
    url: string;
    thumbnailUrl: string | null;
    channelRef: string | null;
    channelLabel: string | null;
    authorName: string | null;
    publishedAt: Date;
    enabled: boolean;
    createdAt: Date;
    updatedAt: Date;
};

// YouTube channel ids are exactly 24 chars (UC + 22).
const CHANNEL_ID_RE = /^UC[0-9A-Za-z_-]{22}$/;
const FETCH_TIMEOUT_MS = 12_000;
// Keep at most this many videos per channel so the feed stays fresh and the
// FeaturedVideo collection cannot grow unbounded over time.
const MAX_VIDEOS_PER_CHANNEL = 24;

const decodeXmlEntities = (value: string) =>
    value
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&apos;/g, "'")
        .replace(/&#x?([0-9a-fA-F]+);/g, (_, code: string) => {
            const isHex = /[a-fA-F]/.test(code) || value.includes("&#x");
            const point = Number.parseInt(code, isHex ? 16 : 10);
            return Number.isFinite(point) ? String.fromCodePoint(point) : "";
        })
        .replace(/&amp;/g, "&")
        .trim();

const fetchText = async (url: string): Promise<string | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(url, {
            signal: controller.signal,
            redirect: "follow",
            headers: {
                // YouTube serves a stripped page to unknown clients; a browser
                // UA + language keeps the channel-id markup present.
                "User-Agent":
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
                "Accept-Language": "en-US,en;q=0.9",
            },
        });
        if (!response.ok) return null;
        return await response.text();
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
};

// Like fetchText but keeps the HTTP status so the feed sync can give an
// actionable message (404 = wrong/empty channel, 429 = rate-limited, etc.).
const fetchWithStatus = async (
    url: string
): Promise<{ status: number; body: string } | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(url, {
            signal: controller.signal,
            redirect: "follow",
            headers: {
                "User-Agent":
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
                "Accept-Language": "en-US,en;q=0.9",
            },
        });
        return { status: response.status, body: await response.text() };
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
};

// Resolve any YouTube channel reference (channel URL, /channel/UC..., @handle,
// /c/ or /user/ vanity URL, a raw UC id, or an RSS feed URL) to a canonical
// UC channel id. Returns null when it cannot be resolved.
export const resolveYouTubeChannelId = async (
    rawUrl: string
): Promise<string | null> => {
    const input = String(rawUrl ?? "").trim();
    if (!input) return null;
    if (CHANNEL_ID_RE.test(input)) return input;

    let url: URL | null = null;
    if (/^https?:\/\//i.test(input)) {
        try {
            url = new URL(input);
        } catch {
            url = null;
        }
    } else if (
        /^(?:www\.)?youtube\.com\//i.test(input) ||
        /^youtu\.be\//i.test(input)
    ) {
        try {
            url = new URL(`https://${input}`);
        } catch {
            url = null;
        }
    }

    if (url) {
        const channelIdParam = url.searchParams.get("channel_id");
        if (channelIdParam && CHANNEL_ID_RE.test(channelIdParam)) {
            return channelIdParam;
        }
        const pathMatch = url.pathname.match(
            /\/channel\/(UC[0-9A-Za-z_-]{22})(?![0-9A-Za-z_-])/
        );
        if (pathMatch) return pathMatch[1] ?? null;
    }

    // Handle / vanity URLs (@handle, /c/name, /user/name): fetch the channel
    // page and extract the page's OWN channel id. The canonical link and
    // og:url / externalId point to the page's own channel; a bare "channelId"
    // match can belong to a *recommended* channel elsewhere on the page (that
    // was the "Could not reach the YouTube feed" 404 bug), so try those last.
    const pageUrl = url
        ? url.toString()
        : `https://www.youtube.com/${input.replace(/^\/+/, "")}`;
    const html = await fetchText(pageUrl);
    if (!html) return null;
    const strictId = String.raw`(UC[0-9A-Za-z_-]{22})(?![0-9A-Za-z_-])`;
    const patterns = [
        new RegExp(
            String.raw`<link[^>]+rel="canonical"[^>]+href="https?://www\.youtube\.com/channel/${strictId}`
        ),
        new RegExp(
            String.raw`<meta[^>]+property="og:url"[^>]+content="https?://www\.youtube\.com/channel/${strictId}`
        ),
        new RegExp(String.raw`"externalId":"${strictId}`),
        new RegExp(
            String.raw`<meta itemprop="(?:identifier|channelId)" content="${strictId}`
        ),
        new RegExp(String.raw`"channelId":"${strictId}`),
        new RegExp(String.raw`/channel/${strictId}`),
    ];
    for (const pattern of patterns) {
        const match = html.match(pattern);
        if (match?.[1]) return match[1];
    }
    return null;
};

type ParsedVideo = {
    videoId: string;
    title: string;
    url: string;
    thumbnailUrl: string;
    authorName: string | null;
    publishedAt: Date;
};

const parseYouTubeFeed = (xml: string): ParsedVideo[] => {
    const videos: ParsedVideo[] = [];
    const seen = new Set<string>();
    for (const entryMatch of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
        const block = entryMatch[1] ?? "";
        const videoId = block.match(
            /<yt:videoId>([^<]+)<\/yt:videoId>/
        )?.[1]?.trim();
        if (!videoId || !/^[A-Za-z0-9_-]{6,}$/.test(videoId)) continue;
        if (seen.has(videoId)) continue;
        seen.add(videoId);
        const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "";
        const rawAuthor =
            block.match(
                /<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/
            )?.[1] ?? "";
        const publishedRaw = block
            .match(/<published>([^<]+)<\/published>/)?.[1]
            ?.trim();
        const publishedAt = publishedRaw ? new Date(publishedRaw) : new Date(0);
        videos.push({
            videoId,
            title:
                decodeXmlEntities(rawTitle).slice(0, 200) || "Untitled video",
            url: `https://www.youtube.com/watch?v=${videoId}`,
            thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            authorName: decodeXmlEntities(rawAuthor).slice(0, 80) || null,
            publishedAt: Number.isNaN(publishedAt.getTime())
                ? new Date(0)
                : publishedAt,
        });
    }
    return videos;
};

// -------------------------------------------------------------------------
// Channel CRUD
// -------------------------------------------------------------------------

export const listVideoChannels = async (): Promise<VideoChannelRecord[]> => {
    try {
        const rows = await Prisma.videoChannel.findMany({
            where: { enabled: true },
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        });
        return rows as VideoChannelRecord[];
    } catch (error) {
        logPrismaError("list video channels", error);
        return [];
    }
};

export const listAllVideoChannels = async (): Promise<VideoChannelRecord[]> => {
    try {
        const rows = await Prisma.videoChannel.findMany({
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        });
        return rows as VideoChannelRecord[];
    } catch (error) {
        logPrismaError("list all video channels", error);
        return [];
    }
};

export const createVideoChannel = async (input: {
    label: string;
    channelUrl: string;
    accent: string | null;
    position: number;
}): Promise<{ channel: VideoChannelRecord; synced: number }> => {
    const channelRef = await resolveYouTubeChannelId(input.channelUrl);
    if (!channelRef) {
        throw new Error(
            "Could not find a YouTube channel from that link. Paste the channel URL, an @handle, or a /channel/UC... link."
        );
    }
    // Dedupe: adding the same channel (by URL or resolved id) updates the
    // existing row instead of creating a duplicate.
    const existing = (await Prisma.videoChannel
        .findFirst({
            where: {
                OR: [{ channelUrl: input.channelUrl }, { channelRef }],
            },
        })
        .catch(() => null)) as VideoChannelRecord | null;
    const data = {
        platform: "YOUTUBE",
        label: input.label,
        channelUrl: input.channelUrl,
        channelRef,
        accent: input.accent,
        position: input.position,
        enabled: true,
    };
    const channel = (existing
        ? await Prisma.videoChannel.update({
              where: { id: existing.id },
              data,
          })
        : await Prisma.videoChannel.create({ data })) as VideoChannelRecord;
    // Pull its videos immediately so the feed is populated on first save.
    const synced = await syncVideoChannel(channel).catch(() => 0);
    return { channel, synced };
};

export const deleteVideoChannel = async (id: string) => {
    const channel = (await Prisma.videoChannel
        .findUnique({ where: { id } })
        .catch(() => null)) as VideoChannelRecord | null;
    await Prisma.videoChannel.delete({ where: { id } });
    if (channel?.channelRef) {
        await Prisma.featuredVideo
            .deleteMany({ where: { channelRef: channel.channelRef } })
            .catch((error: unknown) =>
                logPrismaError("delete channel videos", error)
            );
    }
};

// -------------------------------------------------------------------------
// Featured video reads
// -------------------------------------------------------------------------

export const listFeaturedVideos = async (
    limit = 12
): Promise<FeaturedVideoRecord[]> => {
    try {
        const rows = await Prisma.featuredVideo.findMany({
            where: { enabled: true },
            orderBy: { publishedAt: "desc" },
            take: Math.max(1, Math.min(limit, 60)),
        });
        return rows as FeaturedVideoRecord[];
    } catch (error) {
        logPrismaError("list featured videos", error);
        return [];
    }
};

// -------------------------------------------------------------------------
// Sync
// -------------------------------------------------------------------------

// Sync one channel's latest uploads into FeaturedVideo rows. Returns the number
// of videos seen in the feed. Records lastSyncedAt / lastError on the channel.
export const syncVideoChannel = async (
    channel: VideoChannelRecord
): Promise<number> => {
    // Always re-resolve from the channel URL so a stale/incorrect channelRef
    // self-heals on the next sync (e.g. an old row that captured a recommended
    // channel's id, or one saved before the resolver fix). This is a no-op for
    // /channel/ or bare-id URLs; it only hits the network for @handle/vanity
    // URLs, and we fall back to the stored id if resolution fails.
    const channelRef =
        (await resolveYouTubeChannelId(channel.channelUrl)) ??
        channel.channelRef;

    const markError = async (message: string) => {
        await Prisma.videoChannel
            .update({
                where: { id: channel.id },
                data: { lastSyncedAt: new Date(), lastError: message },
            })
            .catch((error: unknown) =>
                logPrismaError("update channel sync error", error)
            );
    };

    if (!CHANNEL_ID_RE.test(channelRef)) {
        await markError("Could not resolve the channel id.");
        return 0;
    }

    const feed = await fetchWithStatus(
        `https://www.youtube.com/feeds/videos.xml?channel_id=${channelRef}`
    );
    if (!feed || feed.status !== 200) {
        const status = feed?.status;
        await markError(
            status === 404
                ? "Channel not found, double-check the channel URL/@handle."
                : status === 429
                  ? "YouTube is rate-limiting requests right now. Try Sync again in a minute."
                  : status
                    ? `Could not reach the YouTube feed (HTTP ${status}).`
                    : "Could not reach the YouTube feed (network/timeout). Try again."
        );
        return 0;
    }

    const parsed = parseYouTubeFeed(feed.body).slice(0, MAX_VIDEOS_PER_CHANNEL);
    if (!parsed.length) {
        await markError("Connected, but this channel has no public videos yet.");
        return 0;
    }

    for (const video of parsed) {
        try {
            const existing = (await Prisma.featuredVideo.findFirst({
                where: { platform: "YOUTUBE", videoId: video.videoId },
            })) as FeaturedVideoRecord | null;
            const data = {
                platform: "YOUTUBE",
                videoId: video.videoId,
                title: video.title,
                url: video.url,
                thumbnailUrl: video.thumbnailUrl,
                channelRef,
                channelLabel: channel.label,
                authorName: video.authorName ?? channel.label,
                publishedAt: video.publishedAt,
                enabled: true,
            };
            if (existing) {
                await Prisma.featuredVideo.update({
                    where: { id: existing.id },
                    data,
                });
            } else {
                await Prisma.featuredVideo.create({ data });
            }
        } catch (error) {
            logPrismaError("upsert featured video", error);
        }
    }

    // Prune older videos for this channel beyond the retention cap.
    try {
        const keepIds = new Set(parsed.map((video) => video.videoId));
        const channelVideos = (await Prisma.featuredVideo.findMany({
            where: { channelRef },
            orderBy: { publishedAt: "desc" },
        })) as FeaturedVideoRecord[];
        const stale = channelVideos.filter(
            (video) => !keepIds.has(video.videoId)
        );
        for (const video of stale) {
            await Prisma.featuredVideo.delete({ where: { id: video.id } });
        }
    } catch (error) {
        logPrismaError("prune featured videos", error);
    }

    await Prisma.videoChannel
        .update({
            where: { id: channel.id },
            data: {
                channelRef,
                lastSyncedAt: new Date(),
                lastError: null,
                lastVideoCount: parsed.length,
            },
        })
        .catch((error: unknown) =>
            logPrismaError("update channel sync ok", error)
        );

    return parsed.length;
};

export const syncVideoChannelById = async (id: string): Promise<number> => {
    const channel = (await Prisma.videoChannel
        .findUnique({ where: { id } })
        .catch(() => null)) as VideoChannelRecord | null;
    if (!channel) return 0;
    return syncVideoChannel(channel);
};

export type VideoSyncSummary = {
    channels: number;
    videos: number;
    failures: number;
};

export const syncAllVideoChannels = async (): Promise<VideoSyncSummary> => {
    const channels = await listVideoChannels();
    let videos = 0;
    let failures = 0;
    for (const channel of channels) {
        try {
            videos += await syncVideoChannel(channel);
        } catch (error) {
            failures += 1;
            logMessage(
                `Failed to sync video channel ${channel.label}: ${String(error)}`,
                "error"
            );
        }
    }
    return { channels: channels.length, videos, failures };
};
