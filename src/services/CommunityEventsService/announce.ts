/**
 * The bot bridge.
 *
 * CE staff never copy an announcement into Discord by hand: they write Markdown
 * on the website and the site hands it to the bot at the configured time. That
 * makes this module the only place where CE talks to Discord, and it is written
 * to fail softly, a Discord outage must not roll back a state change that
 * already happened on the website.
 */

import { container } from "@sapphire/framework";
import { createUserNotification } from "@/services/UserNotificationService";
import { Prisma } from "@/utils/prisma";

export type CeAnnounceResult = {
    delivered: boolean;
    channelId: string | null;
    messageId: string | null;
    error: string | null;
};

const SITE_ORIGIN =
    process.env.PUBLIC_SITE_ORIGIN?.replace(/\/$/, "") || "https://vindevs.xyz";

export const ceAbsoluteUrl = (path: string) =>
    `${SITE_ORIGIN}${path.startsWith("/") ? path : `/${path}`}`;

const clampDiscordContent = (value: string) =>
    value.length > 1900 ? `${value.slice(0, 1897)}...` : value;

/**
 * Posts Markdown to a channel exactly as staff wrote it. Discord renders the
 * same Markdown dialect the website editor accepts, so no translation step
 * exists, and none should be added, because a translation layer is where
 * "what staff previewed" and "what members saw" drift apart.
 */
export const postCeAnnouncement = async (input: {
    channelId: string | null | undefined;
    markdown: string;
    linkPath?: string | null;
}): Promise<CeAnnounceResult> => {
    const channelId = input.channelId?.trim() || null;
    if (!channelId) {
        return {
            delivered: false,
            channelId: null,
            messageId: null,
            error: "No Discord channel configured for this announcement.",
        };
    }

    const client = container.client;
    if (!client) {
        return {
            delivered: false,
            channelId,
            messageId: null,
            error: "Discord client is not running on this process.",
        };
    }

    try {
        const channel = await client.channels.fetch(channelId).catch(() => null);
        if (!channel || !("send" in channel) || typeof channel.send !== "function") {
            return {
                delivered: false,
                channelId,
                messageId: null,
                error: "Channel is missing or is not a text channel.",
            };
        }

        const body = input.linkPath
            ? `${input.markdown}\n\n${ceAbsoluteUrl(input.linkPath)}`
            : input.markdown;

        const message = await (channel as { send: (payload: unknown) => Promise<{ id: string }> }).send({
            content: clampDiscordContent(body),
            allowedMentions: { parse: ["roles", "everyone"] },
        });

        return {
            delivered: true,
            channelId,
            messageId: message?.id ?? null,
            error: null,
        };
    } catch (error) {
        return {
            delivered: false,
            channelId,
            messageId: null,
            error: error instanceof Error ? error.message : "Unknown Discord error.",
        };
    }
};

export type CeNotifyAudienceInput = {
    userIds: string[];
    kind: string;
    title: string;
    body: string;
    targetHref: string;
    /**
     * Only members who opted into the Discord ping receive a DM. The website
     * notification is the baseline; the DM is the extra the member asked for.
     */
    dmUserIds?: string[];
};

/**
 * Fans a website notification out to an audience. Failures are per-recipient:
 * one member with DMs closed must not stop the other four hundred from being
 * told the event started.
 */
export const notifyCeAudience = async (input: CeNotifyAudienceInput) => {
    const dmSet = new Set(input.dmUserIds ?? []);
    let delivered = 0;

    for (const userId of Array.from(new Set(input.userIds))) {
        try {
            await createUserNotification({
                userId,
                kind: input.kind as never,
                title: input.title,
                body: input.body,
                targetHref: input.targetHref,
                dm: dmSet.has(userId),
            });
            delivered += 1;
        } catch (error) {
            console.warn("[ce] notification failed", userId, error);
        }
    }

    return { delivered, attempted: input.userIds.length };
};

/**
 * Resolves the audience for a trigger. PRE_REGISTERED and PARTICIPANTS are
 * distinct on purpose: someone who registered interest has not necessarily
 * joined, and spraying both at every step is how notification fatigue starts.
 */
export const resolveEventAudience = async (
    eventId: string,
    audience: string,
): Promise<{ userIds: string[]; dmUserIds: string[] }> => {
    if (audience === "NONE") return { userIds: [], dmUserIds: [] };

    const where: Record<string, unknown> = { eventId, withdrawnAt: null };
    if (audience === "PRE_REGISTERED") where.kind = "PRE_REGISTERED";
    if (audience === "PARTICIPANTS") where.kind = "PARTICIPANT";

    const rows = await Prisma.ceEventParticipant.findMany({
        where,
        select: { userId: true, notifyDiscord: true },
    });

    if (audience === "ENTRANTS") {
        const submitters = await Prisma.ceSubmission.findMany({
            where: { eventId },
            select: { userId: true },
        });
        const ids = new Set([
            ...rows.map((row) => row.userId),
            ...submitters.map((row) => row.userId),
        ]);
        return {
            userIds: Array.from(ids),
            dmUserIds: rows.filter((row) => row.notifyDiscord).map((row) => row.userId),
        };
    }

    return {
        userIds: rows.map((row) => row.userId),
        dmUserIds: rows.filter((row) => row.notifyDiscord).map((row) => row.userId),
    };
};
