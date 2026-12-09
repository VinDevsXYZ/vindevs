import { unavailable } from "@/community/availability";
import crypto from "node:crypto";
import type { Request } from "express";
import { Prisma } from "@/utils/prisma";
import { getGuildById } from "@/services/GuildService";
import {
    decryptIdentifier,
    encryptIdentifier,
} from "@/community/privacy";
import {
    queryMarketplacePosts,
    type MarketplacePostView,
} from "@/services/MarketplaceService/web";
import { searchBehaviorSignals } from "@/community/safety";

export const EXTERNAL_BOT_SCOPES = {
    marketplaceRead: "marketplace:read",
    riskSummaryRead: "risk-summary:read",
    webhookDelivery: "webhook:delivery",
} as const;

const DEFAULT_SCOPES = Object.values(EXTERNAL_BOT_SCOPES);
const API_KEY_PREFIX = "vnd";
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 120;
const WEBHOOK_MAX_ATTEMPTS = 5;
const WEBHOOK_RETRY_DELAYS_MS = [30_000, 120_000, 300_000, 900_000, 1_800_000];

type ExternalIntegrationRecord = Awaited<
    ReturnType<typeof Prisma.externalBotIntegration.findFirst>
>;

type RateBucket = {
    resetAt: number;
    count: number;
};

const rateBuckets = new Map<string, RateBucket>();
let dispatcherStarted = false;

const normalizeName = (value: unknown) => {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text) return "External bot";
    return text.slice(0, 80);
};

const normalizeWebhookUrl = (value: unknown) => {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text) return null;
    try {
        const url = new URL(text);
        if (url.protocol !== "https:" && url.protocol !== "http:") return null;
        return url.toString();
    } catch {
        return null;
    }
};

const hashSecret = (value: string) =>
    crypto.createHash("sha256").update(value).digest("hex");

const randomToken = (bytes = 24) =>
    crypto.randomBytes(bytes).toString("base64url");

const buildApiKey = (prefix: string) =>
    `${API_KEY_PREFIX}_${prefix}_${randomToken(32)}`;

const buildWebhookSecret = () => `whsec_${randomToken(32)}`;

const extractKeyPrefix = (apiKey: string) => {
    const parts = apiKey.trim().split("_");
    if (parts.length < 3 || parts[0] !== API_KEY_PREFIX) return "";
    return parts[1] ?? "";
};

const hasScope = (integration: NonNullable<ExternalIntegrationRecord>, scope: string) =>
    (integration.scopes ?? []).includes(scope);

export const serializeExternalIntegration = (
    integration: NonNullable<ExternalIntegrationRecord>
) => ({
    id: integration.id,
    guildId: integration.guildId,
    name: integration.name,
    keyPrefix: integration.keyPrefix,
    scopes: integration.scopes ?? [],
    webhookUrl: integration.webhookUrl ?? null,
    webhookEnabled: integration.webhookEnabled,
    lastUsedAt: integration.lastUsedAt?.toISOString() ?? null,
    lastWebhookSentAt: integration.lastWebhookSentAt?.toISOString() ?? null,
    revokedAt: integration.revokedAt?.toISOString() ?? null,
    createdById: integration.createdById,
    revokedById: integration.revokedById ?? null,
    createdAt: integration.createdAt.toISOString(),
    updatedAt: integration.updatedAt.toISOString(),
});

export const listExternalIntegrationsForGuild = async (guildId: string) => {
    const integrations = await Prisma.externalBotIntegration.findMany({
        where: { guildId },
        orderBy: [{ revokedAt: "asc" }, { createdAt: "desc" }],
    });
    return integrations.map(serializeExternalIntegration);
};

export const createExternalIntegration = async ({
    guildId,
    name,
    createdById,
    webhookUrl,
    webhookEnabled,
}: {
    guildId: string;
    name?: unknown;
    createdById: string;
    webhookUrl?: unknown;
    webhookEnabled?: boolean;
}) => {
    const guild = await getGuildById(guildId);
    if (!guild) {
        throw new Error("Guild is not registered in setup.");
    }

    const keyPrefix = crypto.randomBytes(5).toString("hex");
    const apiKey = buildApiKey(keyPrefix);
    const webhookSecret = buildWebhookSecret();
    const normalizedWebhookUrl = normalizeWebhookUrl(webhookUrl);

    const integration = await Prisma.externalBotIntegration.create({
        data: {
            guildId,
            name: normalizeName(name),
            keyPrefix,
            keyHash: hashSecret(apiKey),
            scopes: DEFAULT_SCOPES,
            webhookUrl: normalizedWebhookUrl,
            webhookSecretEncrypted: encryptIdentifier(webhookSecret),
            webhookEnabled: Boolean(webhookEnabled && normalizedWebhookUrl),
            createdById,
        },
    });

    return {
        integration: serializeExternalIntegration(integration),
        apiKey,
        webhookSecret,
    };
};

export const updateExternalIntegration = async ({
    integrationId,
    guildId,
    webhookUrl,
    webhookEnabled,
    name,
}: {
    integrationId: string;
    guildId: string;
    webhookUrl?: unknown;
    webhookEnabled?: boolean;
    name?: unknown;
}) => {
    const existing = await Prisma.externalBotIntegration.findFirst({
        where: { id: integrationId, guildId },
    });
    if (!existing) {
        throw new Error("API integration not found.");
    }

    const normalizedWebhookUrl =
        webhookUrl === undefined ? existing.webhookUrl : normalizeWebhookUrl(webhookUrl);

    const updated = await Prisma.externalBotIntegration.update({
        where: { id: integrationId },
        data: {
            ...(name !== undefined ? { name: normalizeName(name) } : {}),
            webhookUrl: normalizedWebhookUrl,
            webhookEnabled: Boolean(webhookEnabled && normalizedWebhookUrl),
        },
    });

    return serializeExternalIntegration(updated);
};

export const revokeExternalIntegration = async ({
    integrationId,
    guildId,
    revokedById,
}: {
    integrationId: string;
    guildId: string;
    revokedById: string;
}) => {
    const existing = await Prisma.externalBotIntegration.findFirst({
        where: { id: integrationId, guildId },
    });
    if (!existing) {
        throw new Error("API integration not found.");
    }

    const updated = await Prisma.externalBotIntegration.update({
        where: { id: integrationId },
        data: {
            revokedAt: existing.revokedAt ?? new Date(),
            revokedById,
            webhookEnabled: false,
        },
    });

    return serializeExternalIntegration(updated);
};

export const authenticateExternalRequest = async (req: Request) => {
    const header = req.headers.authorization;
    const bearer =
        typeof header === "string" && /^bearer\s+/i.test(header)
            ? header.replace(/^bearer\s+/i, "").trim()
            : "";
    const apiKey =
        bearer ||
        (typeof req.headers["x-vindevs-api-key"] === "string"
            ? req.headers["x-vindevs-api-key"].trim()
            : "");

    if (!apiKey) {
        return { ok: false as const, status: 401, error: "Missing API key." };
    }

    const keyPrefix = extractKeyPrefix(apiKey);
    if (!keyPrefix) {
        return { ok: false as const, status: 401, error: "Invalid API key." };
    }

    const integration = await Prisma.externalBotIntegration.findFirst({
        where: {
            keyPrefix,
            keyHash: hashSecret(apiKey),
            revokedAt: null,
        },
    });

    if (!integration) {
        return { ok: false as const, status: 401, error: "Invalid API key." };
    }

    const now = Date.now();
    const bucket = rateBuckets.get(integration.id);
    if (!bucket || bucket.resetAt <= now) {
        rateBuckets.set(integration.id, {
            count: 1,
            resetAt: now + RATE_LIMIT_WINDOW_MS,
        });
    } else {
        bucket.count += 1;
        if (bucket.count > RATE_LIMIT_MAX_REQUESTS) {
            return {
                ok: false as const,
                status: 429,
                error: "Rate limit exceeded.",
            };
        }
    }

    void Prisma.externalBotIntegration
        .update({
            where: { id: integration.id },
            data: { lastUsedAt: new Date() },
        })
        .catch(() => undefined);

    return { ok: true as const, integration };
};

const summarizeRisk = async (authorId: string) => {
    unavailable("Private risk assessment");
    const result = await searchBehaviorSignals(authorId, undefined, {
        includeSensitive: false,
    }).catch(() => ({
        query: authorId,
        score: 0,
        severity: "low" as const,
        keywordHits: [],
        signals: [],
    }));

    const signalCounts = result.signals.reduce<Record<string, number>>(
        (acc, signal) => {
            acc[signal.type] = (acc[signal.type] ?? 0) + 1;
            return acc;
        },
        {}
    );

    const latestSignalAt = result.signals
        .map((signal) =>
            signal.timestamp instanceof Date
                ? signal.timestamp.getTime()
                : signal.timestamp
                  ? Date.parse(String(signal.timestamp))
                  : 0
        )
        .filter((value) => Number.isFinite(value) && value > 0)
        .sort((a, b) => b - a)[0];

    return {
        severity: result.severity,
        score: result.score,
        signalCounts,
        signalCount: result.signals.length,
        latestSignalAt: latestSignalAt ? new Date(latestSignalAt).toISOString() : null,
        topKeywords: result.keywordHits
            .sort((a, b) => b.count * b.rating - a.count * a.rating)
            .slice(0, 8)
            .map((entry) => ({
                term: entry.term,
                rating: entry.rating,
                count: entry.count,
            })),
    };
};

const serializePostForExternalApi = (
    post: MarketplacePostView,
    riskSummary: Awaited<ReturnType<typeof summarizeRisk>> | null
) => ({
    id: post.id,
    title: post.title,
    description: post.description,
    shortDescription: post.shortDescription,
    category: post.category,
    categoryLabel: post.categoryLabel,
    role: post.role,
    roleLabel: post.roleLabel,
    origin: post.origin,
    sourceGuildName: post.sourceGuildName,
    author: {
        id: post.author.id,
        tag: post.author.tag,
        avatarUrl: post.author.avatarUrl,
    },
    flagged: post.flagged,
    payment: post.payment,
    paymentSummary: post.paymentSummary,
    deliveries: post.deliveries,
    messageUrl: post.messageUrl,
    thumbnailUrl: post.thumbnailUrl,
    guildId: post.guildId,
    sourceGuildId: post.sourceGuildId,
    portfolio: post.portfolio,
    createdAt: post.createdAt?.toISOString() ?? null,
    signals: post.signals,
    boost: post.boost,
    verification: post.verification,
    riskSummary,
});

export const fetchExternalPostInformation = async ({
    integration,
    query,
}: {
    integration: NonNullable<ExternalIntegrationRecord>;
    query: Record<string, unknown>;
}) => {
    if (!hasScope(integration, EXTERNAL_BOT_SCOPES.marketplaceRead)) {
        throw Object.assign(new Error("Marketplace read scope is not enabled."), {
            status: 403,
        });
    }

    const requestedGuildId =
        typeof query.guildId === "string" && query.guildId.trim()
            ? query.guildId.trim()
            : integration.guildId;
    if (requestedGuildId !== integration.guildId) {
        throw Object.assign(new Error("This API key cannot access that guild."), {
            status: 403,
        });
    }

    const page = Number.parseInt(String(query.page ?? "1"), 10);
    const pageSize = Number.parseInt(String(query.pageSize ?? "25"), 10);
    const since =
        typeof query.since === "string" && query.since.trim().length
            ? new Date(query.since.trim())
            : null;
    const postId =
        typeof query.postId === "string" && query.postId.trim().length
            ? query.postId.trim()
            : undefined;

    const result = await queryMarketplacePosts({
        page: Number.isFinite(page) ? page : 1,
        pageSize: Number.isFinite(pageSize) ? Math.min(50, Math.max(1, pageSize)) : 25,
        destination: integration.guildId,
        category:
            typeof query.category === "string" && query.category.trim()
                ? query.category.trim()
                : undefined,
        role:
            typeof query.role === "string" && query.role.trim()
                ? query.role.trim()
                : undefined,
        postId,
    });

    const posts =
        since && Number.isFinite(since.getTime())
            ? result.posts.filter((post) => {
                  const time = post.createdAt?.getTime() ?? 0;
                  const activity = post.signals.lastActivityAt
                      ? new Date(post.signals.lastActivityAt).getTime()
                      : 0;
                  return Math.max(time, activity) >= since.getTime();
              })
            : result.posts;

    const authorIds = Array.from(new Set(posts.map((post) => post.author.id)));
    const riskByAuthor = new Map<string, Awaited<ReturnType<typeof summarizeRisk>>>();
    if (hasScope(integration, EXTERNAL_BOT_SCOPES.riskSummaryRead)) {
        await Promise.all(
            authorIds.map(async (authorId) => {
                riskByAuthor.set(authorId, await summarizeRisk(authorId));
            })
        );
    }

    return {
        success: true,
        guildId: integration.guildId,
        integrationId: integration.id,
        page: result.page,
        pageSize: result.pageSize,
        total: postId || since ? posts.length : result.total,
        pageCount: postId || since ? 1 : result.pageCount,
        hasNext: postId || since ? false : result.hasNext,
        hasPrevious: postId || since ? false : result.hasPrevious,
        posts: posts.map((post) =>
            serializePostForExternalApi(post, riskByAuthor.get(post.author.id) ?? null)
        ),
    };
};

const buildWebhookSignature = ({
    secret,
    timestamp,
    body,
}: {
    secret: string;
    timestamp: string;
    body: string;
}) =>
    crypto
        .createHmac("sha256", secret)
        .update(`${timestamp}.${body}`)
        .digest("hex");

const attemptWebhookDelivery = async (deliveryId: string) => {
    const delivery = await Prisma.externalBotWebhookDelivery.findUnique({
        where: { id: deliveryId },
        include: { integration: true },
    });
    if (!delivery || delivery.status === "DELIVERED") return;

    const integration = delivery.integration;
    const webhookSecret = decryptIdentifier(integration.webhookSecretEncrypted ?? "");
    if (
        integration.revokedAt ||
        !integration.webhookEnabled ||
        !integration.webhookUrl ||
        !webhookSecret ||
        !hasScope(integration, EXTERNAL_BOT_SCOPES.webhookDelivery)
    ) {
        await Prisma.externalBotWebhookDelivery.update({
            where: { id: delivery.id },
            data: {
                status: "CANCELLED",
                lastError: "Webhook integration is disabled or missing a secret.",
            },
        });
        return;
    }

    const attempt = delivery.attempts + 1;
    const timestamp = new Date().toISOString();
    const payload = {
        eventId: delivery.eventId,
        eventType: delivery.eventType,
        guildId: delivery.guildId,
        postId: delivery.postId,
        createdAt: delivery.createdAt.toISOString(),
        attempt,
        data: delivery.payload ?? {},
    };
    const body = JSON.stringify(payload);
    const signature = buildWebhookSignature({
        secret: webhookSecret,
        timestamp,
        body,
    });

    try {
        const response = await fetch(integration.webhookUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "User-Agent": "VinDevs-ExternalBotWebhook/1.0",
                "X-VinDevs-Event": delivery.eventType,
                "X-VinDevs-Event-Id": delivery.eventId,
                "X-VinDevs-Timestamp": timestamp,
                "X-VinDevs-Signature": `sha256=${signature}`,
                "X-VinDevs-Retry": String(Math.max(0, attempt - 1)),
            },
            body,
        });

        if (response.ok) {
            await Promise.all([
                Prisma.externalBotWebhookDelivery.update({
                    where: { id: delivery.id },
                    data: {
                        status: "DELIVERED",
                        attempts: attempt,
                        lastAttemptAt: new Date(),
                        lastStatusCode: response.status,
                        lastError: null,
                    },
                }),
                Prisma.externalBotIntegration.update({
                    where: { id: integration.id },
                    data: { lastWebhookSentAt: new Date() },
                }),
            ]);
            return;
        }

        const retryable = response.status >= 500 || response.status === 429;
        const nextDelay = WEBHOOK_RETRY_DELAYS_MS[Math.min(attempt - 1, WEBHOOK_RETRY_DELAYS_MS.length - 1)];
        await Prisma.externalBotWebhookDelivery.update({
            where: { id: delivery.id },
            data: {
                status:
                    retryable && attempt < WEBHOOK_MAX_ATTEMPTS
                        ? "PENDING"
                        : "FAILED",
                attempts: attempt,
                lastAttemptAt: new Date(),
                lastStatusCode: response.status,
                lastError: `Webhook responded with HTTP ${response.status}.`,
                nextAttemptAt:
                    retryable && attempt < WEBHOOK_MAX_ATTEMPTS
                        ? new Date(Date.now() + nextDelay)
                        : null,
            },
        });
    } catch (error) {
        const nextDelay = WEBHOOK_RETRY_DELAYS_MS[Math.min(attempt - 1, WEBHOOK_RETRY_DELAYS_MS.length - 1)];
        await Prisma.externalBotWebhookDelivery.update({
            where: { id: delivery.id },
            data: {
                status: attempt < WEBHOOK_MAX_ATTEMPTS ? "PENDING" : "FAILED",
                attempts: attempt,
                lastAttemptAt: new Date(),
                lastError:
                    error instanceof Error ? error.message : "Webhook request failed.",
                nextAttemptAt:
                    attempt < WEBHOOK_MAX_ATTEMPTS
                        ? new Date(Date.now() + nextDelay)
                        : null,
            },
        });
    }
};

export const dispatchPendingExternalWebhooks = async () => {
    const due = await Prisma.externalBotWebhookDelivery.findMany({
        where: {
            status: "PENDING",
            OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }],
        },
        orderBy: { createdAt: "asc" },
        take: 25,
    });

    for (const delivery of due) {
        await attemptWebhookDelivery(delivery.id);
    }
};

export const startExternalWebhookDispatcher = () => {
    if (dispatcherStarted) return;
    dispatcherStarted = true;
    setInterval(() => {
        void dispatchPendingExternalWebhooks().catch((error) => {
            console.error("External webhook dispatcher failed:", error);
        });
    }, 30_000).unref?.();
};

export const enqueueMarketplaceWebhookEvent = async ({
    eventType,
    postId,
}: {
    eventType: "marketplace.post.upsert" | "marketplace.post.removed" | "marketplace.risk.updated";
    postId: string;
}) => {
    const post = await Prisma.marketplacePost
        .findUnique({
            where: { post_id: postId },
            include: { deliveries: true },
        })
        .catch(() => null);
    if (!post) return;

    const guildIds = Array.from(
        new Set(
            [
                post.guildId,
                post.sourceGuildId,
                ...(post.deliveries ?? []).map((delivery) => delivery.guildId),
            ].filter((value): value is string => Boolean(value))
        )
    );
    if (!guildIds.length) return;

    const integrations = await Prisma.externalBotIntegration.findMany({
        where: {
            guildId: { in: guildIds },
            revokedAt: null,
            webhookEnabled: true,
            webhookUrl: { not: null },
            scopes: { has: EXTERNAL_BOT_SCOPES.webhookDelivery },
        },
    });
    if (!integrations.length) return;

    for (const integration of integrations) {
        const postInformation = await fetchExternalPostInformation({
            integration,
            query: { postId },
        }).catch(() => null);
        const payload = {
            post:
                postInformation?.posts?.[0] ??
                {
                    id: post.post_id,
                    status: post.post_status,
                },
        };
        const eventId = `${eventType}:${integration.id}:${postId}:${Date.now()}`;
        const delivery = await Prisma.externalBotWebhookDelivery
            .create({
                data: {
                    integrationId: integration.id,
                    guildId: integration.guildId,
                    eventType,
                    eventId,
                    postId,
                    payload: payload as any,
                    status: "PENDING",
                    nextAttemptAt: new Date(),
                },
            })
            .catch(() => null);
        if (delivery) {
            void attemptWebhookDelivery(delivery.id).catch((error) => {
                console.error("External webhook delivery failed:", error);
            });
        }
    }
};
