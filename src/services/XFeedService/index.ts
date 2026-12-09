import { Prisma, logPrismaError } from "@utils/prisma";
import { logMessage } from "@utils/logger";
import {
    canonicalXAccountUrl,
    parseXTimelinePayload,
    resolveXUsername,
} from "./parsing";

export {
    canonicalXAccountUrl,
    parseXTimelinePayload,
    resolveXUsername,
} from "./parsing";

export type XAccountRecord = {
    id: string;
    platform: string;
    label: string;
    accountUrl: string;
    username: string;
    userId: string | null;
    displayName: string | null;
    profileImageUrl: string | null;
    accent: string | null;
    position: number;
    enabled: boolean;
    lastSyncedAt: Date | null;
    lastError: string | null;
    lastPostCount: number;
    createdAt: Date;
    updatedAt: Date;
};

export type FeaturedXPostRecord = {
    id: string;
    platform: string;
    accountId: string;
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
    enabled: boolean;
    createdAt: Date;
    updatedAt: Date;
};

const FETCH_TIMEOUT_MS = 12_000;
const MAX_POSTS_PER_ACCOUNT = 10;
const X_API_BASE_URL = "https://api.x.com";

const readBearerToken = () => process.env.X_BEARER_TOKEN?.trim() ?? "";

const isRecord = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === "object" && !Array.isArray(value);

const stringValue = (value: unknown) =>
    typeof value === "string" ? value.trim() : "";

const fetchXJson = async (
    path: string,
    bearerToken: string,
): Promise<{ status: number; payload: unknown } | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(`${X_API_BASE_URL}${path}`, {
            signal: controller.signal,
            redirect: "follow",
            headers: {
                Authorization: `Bearer ${bearerToken}`,
                Accept: "application/json",
                "User-Agent": "VinDevs-Discovery/1.0",
            },
        });
        const payload = await response.json().catch(() => null);
        return { status: response.status, payload };
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
};

const getXApiDetail = (payload: unknown) => {
    if (!isRecord(payload)) return "";
    const direct = stringValue(payload.detail) || stringValue(payload.title);
    if (direct) return direct;
    const firstError = Array.isArray(payload.errors) ? payload.errors[0] : null;
    if (!isRecord(firstError)) return "";
    return (
        stringValue(firstError.detail) ||
        stringValue(firstError.title) ||
        stringValue(firstError.message)
    );
};

const describeXApiFailure = (
    status: number | undefined,
    payload: unknown,
    context: "account" | "timeline",
) => {
    if (!status) {
        return "Could not reach X (network/timeout). Try again.";
    }
    if (status === 401 || status === 403) {
        return "X API credentials were rejected. Check X_BEARER_TOKEN and app read access.";
    }
    if (status === 402) {
        return "The X API project needs sufficient read access or credits.";
    }
    if (status === 404 && context === "account") {
        return "X account not found. Double-check the @username.";
    }
    if (status === 429) {
        return "X is rate-limiting this project. Try Sync again later.";
    }
    const detail = getXApiDetail(payload).slice(0, 180);
    return detail
        ? `X API error (HTTP ${status}): ${detail}`
        : `Could not read the X ${context} (HTTP ${status}).`;
};

export const listXAccounts = async (): Promise<XAccountRecord[]> => {
    try {
        const rows = await Prisma.xAccount.findMany({
            where: { enabled: true },
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        });
        return rows as XAccountRecord[];
    } catch (error) {
        logPrismaError("list X accounts", error);
        return [];
    }
};

export const listAllXAccounts = async (): Promise<XAccountRecord[]> => {
    try {
        const rows = await Prisma.xAccount.findMany({
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        });
        return rows as XAccountRecord[];
    } catch (error) {
        logPrismaError("list all X accounts", error);
        return [];
    }
};

export const createXAccount = async (input: {
    label: string;
    account: string;
    accent: string | null;
    position: number;
}): Promise<{ account: XAccountRecord; synced: number }> => {
    const username = resolveXUsername(input.account);
    if (!username) {
        throw new Error(
            "Enter a valid X @username or an x.com/twitter.com profile URL.",
        );
    }
    const accountUrl = canonicalXAccountUrl(username);
    const existing = (await Prisma.xAccount
        .findFirst({
            where: {
                OR: [{ accountUrl }, { username }],
            },
        })
        .catch(() => null)) as XAccountRecord | null;
    const data = {
        platform: "X",
        label: input.label,
        accountUrl,
        username,
        accent: input.accent,
        position: input.position,
        enabled: true,
    };
    const account = (
        existing
            ? await Prisma.xAccount.update({
                  where: { id: existing.id },
                  data,
              })
            : await Prisma.xAccount.create({ data })
    ) as XAccountRecord;
    const synced = await syncXAccount(account).catch(() => 0);
    return { account, synced };
};

export const deleteXAccount = async (id: string) => {
    await Prisma.xAccount.delete({ where: { id } });
    await Prisma.featuredXPost
        .deleteMany({ where: { accountId: id } })
        .catch((error: unknown) =>
            logPrismaError("delete tracked X posts", error),
        );
};

export const listFeaturedXPosts = async (
    limit = 10,
): Promise<FeaturedXPostRecord[]> => {
    try {
        const rows = await Prisma.featuredXPost.findMany({
            where: { enabled: true },
            orderBy: { publishedAt: "desc" },
            take: Math.max(1, Math.min(limit, 50)),
        });
        return rows as FeaturedXPostRecord[];
    } catch (error) {
        logPrismaError("list featured X posts", error);
        return [];
    }
};

export const syncXAccount = async (
    account: XAccountRecord,
): Promise<number> => {
    const markError = async (message: string) => {
        await Prisma.xAccount
            .update({
                where: { id: account.id },
                data: { lastSyncedAt: new Date(), lastError: message },
            })
            .catch((error: unknown) =>
                logPrismaError("update X account sync error", error),
            );
    };

    const bearerToken = readBearerToken();
    if (!bearerToken) {
        await markError(
            "X_BEARER_TOKEN is not configured. Add a read-only X API bearer token, then sync again.",
        );
        return 0;
    }

    const username =
        resolveXUsername(account.username || account.accountUrl) ??
        account.username;
    const userParams = new URLSearchParams({
        "user.fields": "id,name,username,profile_image_url,protected",
    });
    const userResponse = await fetchXJson(
        `/2/users/by/username/${encodeURIComponent(username)}?${userParams}`,
        bearerToken,
    );
    if (!userResponse || userResponse.status !== 200) {
        await markError(
            describeXApiFailure(
                userResponse?.status,
                userResponse?.payload,
                "account",
            ),
        );
        return 0;
    }

    const userPayload = isRecord(userResponse.payload)
        ? userResponse.payload
        : {};
    const user = isRecord(userPayload.data) ? userPayload.data : null;
    const userId = stringValue(user?.id);
    const resolvedUsername = stringValue(user?.username) || username;
    const displayName =
        stringValue(user?.name) || account.label || resolvedUsername;
    const profileImageUrl = stringValue(user?.profile_image_url) || null;
    if (!userId) {
        await markError(
            getXApiDetail(userResponse.payload) ||
                "X account not found. Double-check the @username.",
        );
        return 0;
    }
    if (user?.protected === true) {
        await markError("This X account is protected and cannot be tracked.");
        return 0;
    }

    const timelineParams = new URLSearchParams({
        max_results: String(MAX_POSTS_PER_ACCOUNT),
        exclude: "replies,retweets",
        "tweet.fields":
            "id,text,created_at,public_metrics,attachments,entities,author_id",
        expansions: "attachments.media_keys",
        "media.fields":
            "media_key,type,url,preview_image_url,width,height,alt_text",
    });
    const timelineResponse = await fetchXJson(
        `/2/users/${encodeURIComponent(userId)}/tweets?${timelineParams}`,
        bearerToken,
    );
    if (!timelineResponse || timelineResponse.status !== 200) {
        await markError(
            describeXApiFailure(
                timelineResponse?.status,
                timelineResponse?.payload,
                "timeline",
            ),
        );
        return 0;
    }

    const parsed = parseXTimelinePayload(timelineResponse.payload, {
        accountId: account.id,
        username: resolvedUsername,
        authorName: displayName,
        profileImageUrl,
        accent: account.accent,
    }).slice(0, MAX_POSTS_PER_ACCOUNT);

    if (!parsed.length) {
        await Prisma.xAccount
            .update({
                where: { id: account.id },
                data: {
                    accountUrl: canonicalXAccountUrl(resolvedUsername),
                    username: resolvedUsername,
                    userId,
                    displayName,
                    profileImageUrl,
                    lastSyncedAt: new Date(),
                    lastError: null,
                    lastPostCount: 0,
                },
            })
            .catch((error: unknown) =>
                logPrismaError("update empty X account sync", error),
            );
        return 0;
    }

    for (const post of parsed) {
        try {
            const existing = (await Prisma.featuredXPost.findFirst({
                where: { platform: "X", postId: post.postId },
            })) as FeaturedXPostRecord | null;
            if (existing) {
                await Prisma.featuredXPost.update({
                    where: { id: existing.id },
                    data: post,
                });
            } else {
                await Prisma.featuredXPost.create({ data: post });
            }
        } catch (error) {
            logPrismaError("upsert featured X post", error);
        }
    }

    try {
        const keepIds = new Set(parsed.map((post) => post.postId));
        const accountPosts = (await Prisma.featuredXPost.findMany({
            where: { accountId: account.id },
            orderBy: { publishedAt: "desc" },
        })) as FeaturedXPostRecord[];
        const stale = accountPosts.filter((post) => !keepIds.has(post.postId));
        for (const post of stale) {
            await Prisma.featuredXPost.delete({ where: { id: post.id } });
        }
    } catch (error) {
        logPrismaError("prune featured X posts", error);
    }

    await Prisma.xAccount
        .update({
            where: { id: account.id },
            data: {
                accountUrl: canonicalXAccountUrl(resolvedUsername),
                username: resolvedUsername,
                userId,
                displayName,
                profileImageUrl,
                lastSyncedAt: new Date(),
                lastError: null,
                lastPostCount: parsed.length,
            },
        })
        .catch((error: unknown) =>
            logPrismaError("update X account sync ok", error),
        );

    return parsed.length;
};

export const syncXAccountById = async (id: string): Promise<number> => {
    const account = (await Prisma.xAccount
        .findUnique({ where: { id } })
        .catch(() => null)) as XAccountRecord | null;
    if (!account) return 0;
    return syncXAccount(account);
};

export type XSyncSummary = {
    accounts: number;
    posts: number;
    failures: number;
};

export const syncAllXAccounts = async (): Promise<XSyncSummary> => {
    const accounts = await listXAccounts();
    let posts = 0;
    let failures = 0;
    for (const account of accounts) {
        try {
            posts += await syncXAccount(account);
        } catch (error) {
            failures += 1;
            logMessage(
                `Failed to sync X account ${account.label}: ${String(error)}`,
                "error",
            );
        }
    }
    return { accounts: accounts.length, posts, failures };
};
