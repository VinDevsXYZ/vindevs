import { Listener } from "@sapphire/framework";
import { Events, MessageFlags, type Message, type User } from "discord.js";
import { Prisma, VindbDatabase } from "@/utils/prisma";
import { logMessage } from "@/utils/logger";
import {
    LEGACY_DM_PREFIX,
    buildNotificationDmEdit,
    inferKindFromLegacyTitle,
    parseLegacyNotificationDm,
    type NotificationDmInput,
    type ParsedLegacyNotificationDm,
} from "@/services/UserNotificationService/dmCard";

const parsePositiveIntegerEnv = (
    value: string | undefined,
    fallback: number,
) => {
    const parsed = Number.parseInt(value?.trim() ?? "", 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const UPGRADE_DELAY_MS = parsePositiveIntegerEnv(
    process.env.NOTIFICATION_DM_UPGRADE_DELAY_MS,
    45_000,
);
const UPGRADE_USER_LIMIT = parsePositiveIntegerEnv(
    process.env.NOTIFICATION_DM_UPGRADE_USER_LIMIT,
    400,
);
const EDIT_DELAY_MS = parsePositiveIntegerEnv(
    process.env.NOTIFICATION_DM_UPGRADE_EDIT_DELAY_MS,
    750,
);
const DM_HISTORY_PAGES = 3;

const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

type PendingRow = {
    id: string;
    userId: string;
    kind: string;
    title: string;
    body: string;
    targetHref?: string | null;
    metadata?: Record<string, unknown> | null;
    dmMessageId?: string | null;
    createdAt: Date | string;
};

const notificationDelegate = () => (Prisma as any).userNotification;

/**
 * One-shot backfill: rewrites every notification DM that was sent in the old
 * plain-text format into the Components V2 card design. Rows are marked with
 * dmUpgradedAt after their owner's DM channel has been processed so a restart
 * never rescans the same conversations, even when messages were deleted or
 * the DM channel is closed.
 */
export default class extends Listener {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options,
    ) {
        super(context, {
            ...options,
            event: Events.ClientReady,
            once: true,
        });
    }

    public async run() {
        if (VindbDatabase.shouldDeferPrimaryBackedStartupWork()) {
            logMessage(
                "[notification-dm-upgrade] Skipping legacy DM upgrade while database maintenance is deferred.",
                "bot",
            );
            return;
        }

        setTimeout(() => {
            void this.upgradeLegacyDms().catch((error) => {
                console.error(
                    "[notification-dm-upgrade] Legacy DM upgrade crashed:",
                    error,
                );
            });
        }, UPGRADE_DELAY_MS);
    }

    private async upgradeLegacyDms() {
        const pending: PendingRow[] = await notificationDelegate()
            .findMany({
                where: { dmSentAt: { not: null }, dmUpgradedAt: null },
                orderBy: { createdAt: "asc" },
                take: 5000,
            })
            .catch(() => []);

        if (!pending.length) {
            logMessage(
                "[notification-dm-upgrade] No legacy notification DMs left to upgrade.",
                "bot",
            );
            return;
        }

        const byUser = new Map<string, PendingRow[]>();
        for (const row of pending) {
            const rows = byUser.get(row.userId) ?? [];
            rows.push(row);
            byUser.set(row.userId, rows);
        }

        logMessage(
            `[notification-dm-upgrade] Upgrading legacy notification DMs for ${byUser.size} user(s) (${pending.length} rows, limit=${UPGRADE_USER_LIMIT}).`,
            "bot",
        );

        let processedUsers = 0;
        let editedMessages = 0;

        for (const [userId, rows] of byUser) {
            if (processedUsers >= UPGRADE_USER_LIMIT) {
                logMessage(
                    `[notification-dm-upgrade] User budget exhausted at ${UPGRADE_USER_LIMIT}; remaining users will be picked up on the next boot.`,
                    "bot",
                );
                break;
            }
            processedUsers++;

            try {
                const user = await this.container.client.users
                    .fetch(userId)
                    .catch(() => null);
                if (user) {
                    editedMessages += await this.upgradeUserDms(user, rows);
                }
            } catch (error) {
                console.error(
                    "[notification-dm-upgrade] Failed to upgrade DMs for user:",
                    userId,
                    error,
                );
            }

            // Mark the whole batch processed regardless of edit outcome:
            // deleted messages and closed DM channels would otherwise be
            // rescanned on every restart forever.
            await notificationDelegate()
                .updateMany({
                    where: {
                        userId,
                        dmSentAt: { not: null },
                        dmUpgradedAt: null,
                    },
                    data: { dmUpgradedAt: new Date() },
                })
                .catch(() => null);
        }

        logMessage(
            `[notification-dm-upgrade] Finished: ${editedMessages} DM(s) redesigned across ${processedUsers} user(s).`,
            "bot",
        );
    }

    private async upgradeUserDms(user: User, rows: PendingRow[]) {
        const channel = await user.createDM().catch(() => null);
        if (!channel) return 0;

        const clientId = this.container.client.user?.id;
        const oldestPendingAt = new Date(rows[0]!.createdAt).getTime();
        const historyFloor = oldestPendingAt - 24 * 60 * 60 * 1000;

        const legacyMessages: Message[] = [];
        let before: string | undefined;
        for (let page = 0; page < DM_HISTORY_PAGES; page++) {
            const batch = await channel.messages
                .fetch({ limit: 100, ...(before ? { before } : {}) })
                .catch(() => null);
            if (!batch?.size) break;

            for (const message of batch.values()) {
                if (message.author.id !== clientId) continue;
                if (message.flags.has(MessageFlags.IsComponentsV2)) continue;
                if (!message.content.startsWith(LEGACY_DM_PREFIX)) continue;
                legacyMessages.push(message);
            }

            const last = batch.last();
            before = last?.id;
            if (!last || last.createdTimestamp < historyFloor) break;
        }

        let edited = 0;
        const usedRowIds = new Set<string>();
        for (const message of legacyMessages.reverse()) {
            const parsed = parseLegacyNotificationDm(message.content);
            if (!parsed) continue;

            const row = this.matchRow(rows, usedRowIds, parsed);
            const card: NotificationDmInput = row
                ? {
                      kind: row.kind,
                      title: row.title,
                      body: row.body,
                      targetHref: row.targetHref ?? parsed.targetHref,
                      locked: row.metadata?.locked === true,
                  }
                : {
                      kind: inferKindFromLegacyTitle(parsed.title),
                      title: parsed.title,
                      body: parsed.body,
                      targetHref: parsed.targetHref,
                      locked: parsed.locked,
                  };

            try {
                await message.edit(buildNotificationDmEdit(card));
                edited++;
                if (row) {
                    usedRowIds.add(row.id);
                    await notificationDelegate()
                        .update({
                            where: { id: row.id },
                            data: { dmMessageId: message.id },
                        })
                        .catch(() => null);
                }
            } catch (error) {
                console.error(
                    "[notification-dm-upgrade] Failed to edit legacy DM:",
                    message.id,
                    error,
                );
            }

            await sleep(EDIT_DELAY_MS);
        }

        return edited;
    }

    private matchRow(
        rows: PendingRow[],
        usedRowIds: Set<string>,
        parsed: ParsedLegacyNotificationDm,
    ) {
        const available = rows.filter((row) => !usedRowIds.has(row.id));
        return (
            available.find(
                (row) =>
                    row.title === parsed.title &&
                    (row.targetHref ?? null) === parsed.targetHref,
            ) ??
            available.find((row) => row.title === parsed.title) ??
            available.find(
                (row) =>
                    Boolean(parsed.targetHref) &&
                    (row.targetHref ?? null) === parsed.targetHref,
            ) ??
            null
        );
    }
}
