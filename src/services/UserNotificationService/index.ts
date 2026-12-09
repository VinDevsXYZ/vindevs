import { container } from "@sapphire/framework";
import { randomUUID } from "node:crypto";
import { Prisma } from "@/utils/prisma";
import { isPremiumActive } from "@/services/PremiumService";
import { sanitizeUserText } from "@/utils/textFilter";
import { buildNotificationDmPayload } from "./dmCard";

const VIEW_DEDUPE_MS = 6 * 60 * 60 * 1000;

type NotificationKind =
    | "PROFILE_VIEW"
    | "MARKETPLACE_VIEW"
    | "HELP_WARN"
    | "HELP_MUTE"
    | "HELP_BAN"
    | "HELP_CLEAR"
    | "CASE_MESSAGE"
    | "CASE_SIGNATURE_REQUEST"
    | "CASE_CONTRACT_SIGNED"
    | "CASE_USER_ADDED"
    | "CASE_OFFER_RECEIVED"
    | "CASE_OFFER_ACCEPTED"
    | "CASE_OFFER_DECLINED"
    | "CASE_OFFER_CANCELLED"
    | "CASE_OFFER_EXPIRING"
    | "CASE_OFFER_EXPIRED"
    | "CASE_DEAL_COMPLETED"
    | "CASE_PAYMENT_REQUESTED"
    | "CASE_PAYMENT_UPDATED"
    | "CASE_ROBUX_APPROVED"
    | "CASE_ROBUX_REJECTED"
    | "CASE_DELIVERY_UPLOADED"
    | "CASE_REVISION_REQUESTED"
    | "CASE_DELIVERY_APPROVED"
    | "CASE_DISPUTE_OPENED"
    | "CASE_ADMIN_DECISION"
    | "MARKETPLACE_LISTING_UPDATED"
    | "MARKETPLACE_POST_REMOVED"
    | "CASE_INACTIVITY_WARNING"
    | "DOC_ACTIVITY"
    | "COMMUNITY_IMPROVEMENT_RECEIVED"
    | "COMMUNITY_IMPROVEMENT_REVIEW"
    | "COMMUNITY_IMPROVEMENT_ACCEPTED"
    | "COMMUNITY_IMPROVEMENT_REJECTED"
    | "COMMUNITY_IMPROVEMENT_IMPLEMENTED"
    | "FEED_POST_LIKED"
    | "FEED_MENTION"
    | "COMMUNITY_IMPROVEMENT_REWARDED"
    | "SECURITY_COMPROMISE_DETECTED"
    | "SECURITY_EMERGENCY_ENABLED"
    | "SECURITY_RECOVERY_COMPLETED"
    | "SECURITY_DEPLOYMENT_FAILED"
    // Community Events. Every kind here is fired by a timed trigger or a
    // confirmed result, never by browsing activity.
    | "CE_EVENT_STARTED"
    | "CE_SUBMISSIONS_OPEN"
    | "CE_SUBMISSIONS_CLOSED"
    | "CE_VOTING_OPEN"
    | "CE_WINNERS_ANNOUNCED"
    | "CE_SUBMISSION_MODERATED"
    | "CE_REQUEST_DECIDED"
    | "CE_GIVEAWAY_LAUNCHED"
    | "CE_GIVEAWAY_WON"
    | "CE_GIVEAWAY_REDRAWN"
    | "CE_PRIZE_DELIVERED"
    | "CE_PRIZE_PENDING";

const premiumRevealCopy =
    "Purchase Premium to see exactly who viewed it and turn visit alerts into leads.";

const safeBody = (value: string) => sanitizeUserText(value).slice(0, 500);

type StoredNotification = {
    id: string;
    userId: string;
    actorId?: string | null;
    kind: string;
    title: string;
    body: string;
    targetHref?: string | null;
    metadata?: Record<string, unknown> | null;
    readAt?: Date | string | null;
    dmSentAt?: Date | string | null;
    dmMessageId?: string | null;
    dmUpgradedAt?: Date | string | null;
    createdAt: Date | string;
};

// Persistence goes through the UserNotification model delegate (NOT
// $runCommandRaw): in VinDB local-only mode raw Mongo commands are silently
// skipped, which used to drop every website notification.
const notificationDelegate = () => (Prisma as any).userNotification;

const insertNotification = async (record: StoredNotification) => {
    await notificationDelegate().create({
        data: {
            ...record,
            metadata: record.metadata ?? undefined,
        },
    });
    return record;
};

const canRevealActor = async (userId: string) => {
    const profile = await Prisma.userProfile
        .findUnique({
            where: { discordId: userId },
            select: {
                premiumAccess: true,
                premiumTier: true,
                premiumExpiresAt: true,
            },
        })
        .catch(() => null);
    return isPremiumActive(profile);
};

const sendNotificationDm = async (input: {
    userId: string;
    kind: string;
    title: string;
    body: string;
    targetHref?: string | null;
    locked?: boolean;
}) => {
    try {
        if (!container.client?.isReady?.()) return null;
        const user =
            container.client.users.cache.get(input.userId) ??
            (await container.client.users.fetch(input.userId).catch(() => null));
        if (!user) return null;
        const message = await user.send(
            buildNotificationDmPayload({
                kind: input.kind,
                title: input.title,
                body: input.body,
                targetHref: input.targetHref,
                locked: input.locked,
            }),
        );
        return { sentAt: new Date(), messageId: message.id };
    } catch {
        return null;
    }
};

export const createUserNotification = async (input: {
    userId: string;
    actorId?: string | null;
    kind: NotificationKind;
    title: string;
    body: string;
    targetHref?: string | null;
    metadata?: Record<string, unknown> | null;
    dm?: boolean;
    dedupe?: {
        actorId?: string | null;
        targetHref?: string | null;
        sinceMs?: number;
    };
}) => {
    if (!input.userId) return null;
    if (input.actorId && input.actorId === input.userId) return null;

    if (input.dedupe) {
        const createdAfter = new Date(Date.now() - (input.dedupe.sinceMs ?? VIEW_DEDUPE_MS));
        const existing = await notificationDelegate()
            .findFirst({
                where: {
                    userId: input.userId,
                    kind: input.kind,
                    actorId: input.dedupe.actorId || input.actorId || null,
                    targetHref: input.dedupe.targetHref || input.targetHref || null,
                    createdAt: { gte: createdAfter },
                },
            })
            .catch(() => null);
        if (existing) return existing as StoredNotification;
    }

    const dmReceipt = input.dm
        ? await sendNotificationDm({
              userId: input.userId,
              kind: input.kind,
              title: input.title,
              body: input.body,
              targetHref: input.targetHref,
              locked: input.metadata?.locked === true,
          })
        : null;

    return insertNotification({
        id: randomUUID(),
        userId: input.userId,
        actorId: input.actorId || null,
        kind: input.kind,
        title: safeBody(input.title).slice(0, 120),
        body: safeBody(input.body),
        targetHref: input.targetHref || null,
        metadata: input.metadata ?? null,
        readAt: null,
        dmSentAt: dmReceipt?.sentAt ?? null,
        dmMessageId: dmReceipt?.messageId ?? null,
        // New DMs already ship in the Components V2 design, so the on-ready
        // legacy upgrade pass must not rescan them.
        dmUpgradedAt: dmReceipt?.sentAt ?? null,
        createdAt: new Date(),
    });
};

export const notifyProfileView = async (input: {
    targetUserId: string;
    viewerId?: string | null;
    viewerName?: string | null;
    profileHref: string;
}) => {
    if (!input.viewerId || input.viewerId === input.targetUserId) return null;
    const reveal = await canRevealActor(input.targetUserId);
    const viewerLabel = sanitizeUserText(input.viewerName || "A VinDevs member").slice(0, 80);
    return createUserNotification({
        userId: input.targetUserId,
        actorId: input.viewerId,
        kind: "PROFILE_VIEW",
        title: "Someone viewed your profile",
        body: reveal
            ? `${viewerLabel} viewed your creator profile.`
            : `A user viewed your profile. ${premiumRevealCopy}`,
        targetHref: input.profileHref,
        metadata: {
            viewerName: viewerLabel,
            locked: !reveal,
            surface: "profile",
        },
        dm: true,
        dedupe: {
            actorId: input.viewerId,
            targetHref: input.profileHref,
        },
    });
};

export const notifyMarketplaceView = async (input: {
    sellerId: string;
    viewerId?: string | null;
    viewerName?: string | null;
    listingTitle: string;
    listingHref: string;
}) => {
    if (!input.viewerId || input.viewerId === input.sellerId) return null;
    const reveal = await canRevealActor(input.sellerId);
    const viewerLabel = sanitizeUserText(input.viewerName || "A VinDevs member").slice(0, 80);
    const listingTitle = sanitizeUserText(input.listingTitle || "marketplace post").slice(0, 120);
    return createUserNotification({
        userId: input.sellerId,
        actorId: input.viewerId,
        kind: "MARKETPLACE_VIEW",
        title: "Someone viewed your marketplace post",
        body: reveal
            ? `${viewerLabel} viewed ${listingTitle}.`
            : `A user viewed your marketplace post. ${premiumRevealCopy}`,
        targetHref: input.listingHref,
        metadata: {
            viewerName: viewerLabel,
            listingTitle,
            locked: !reveal,
            surface: "marketplace",
        },
        dm: true,
        dedupe: {
            actorId: input.viewerId,
            targetHref: input.listingHref,
        },
    });
};

export const listUserNotifications = async (userId: string, limit = 12) => {
    const reveal = await canRevealActor(userId);
    const take = Math.max(1, Math.min(50, limit));
    const [items, unreadResult] = await Promise.all([
        notificationDelegate()
            .findMany({
                where: { userId },
                orderBy: { createdAt: "desc" },
                take,
            })
            .catch(() => []) as Promise<StoredNotification[]>,
        notificationDelegate()
            .count({ where: { userId, readAt: null } })
            .catch(() => 0),
    ]);
    const unread = Number(unreadResult ?? 0);

    return {
        reveal,
        unread,
        items: items.map((item) => {
            const metadata =
                item.metadata && typeof item.metadata === "object"
                    ? (item.metadata as Record<string, unknown>)
                    : {};
            return {
                id: item.id,
                kind: item.kind,
                title: item.title,
                body: reveal
                    ? item.body
                    : item.kind === "PROFILE_VIEW"
                      ? `A user viewed your profile. ${premiumRevealCopy}`
                      : item.kind === "MARKETPLACE_VIEW"
                        ? `A user viewed your marketplace post. ${premiumRevealCopy}`
                        : item.body,
                targetHref: item.targetHref,
                relatedEntityType:
                    typeof metadata.relatedEntityType === "string"
                        ? metadata.relatedEntityType
                        : null,
                relatedEntityId:
                    typeof metadata.relatedEntityId === "string"
                        ? metadata.relatedEntityId
                        : null,
                actionUrl: item.targetHref,
                readAt: item.readAt,
                createdAt: item.createdAt,
                dmSentAt: item.dmSentAt,
                actorId: reveal ? item.actorId : null,
                actorName: reveal ? metadata.viewerName ?? null : null,
                locked: !reveal && (item.kind === "PROFILE_VIEW" || item.kind === "MARKETPLACE_VIEW"),
            };
        }),
    };
};

export const markUserNotificationsRead = async (userId: string, ids?: string[]) => {
    const where = ids?.length
        ? { userId, id: { in: ids }, readAt: null }
        : { userId, readAt: null };
    await notificationDelegate()
        .updateMany({ where, data: { readAt: new Date() } })
        .catch(() => null);
    return listUserNotifications(userId);
};
