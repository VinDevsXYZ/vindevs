import Colours from "@utils/Colours";
import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { container } from "@sapphire/framework";
import { EmbedBuilder } from "discord.js";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";

const STORE_PATH = path.join(
    process.cwd(),
    "data",
    "engagement-giveaways.json",
);
const SESSION_TTL_MS = 30 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;

export type EngagementGiveawaySource = "BOT" | "WEBSITE";
export type BotGiveawayTriggerKey =
    | "upon_execution"
    | "upon_success"
    | "upon_error";
export type WebsiteGiveawayTriggerKey =
    | "submitted"
    | "approved"
    | "created"
    | "completed";
export type EngagementGiveawayTriggerKey =
    | BotGiveawayTriggerKey
    | WebsiteGiveawayTriggerKey;

export type EngagementTriggerDefinition = {
    key: EngagementGiveawayTriggerKey;
    label: string;
    description: string;
};

export type EngagementTargetDefinition = {
    key: string;
    label: string;
    description: string;
};

export type WebsiteEngagementTargetDefinition = EngagementTargetDefinition & {
    triggers: EngagementTriggerDefinition[];
};

export type PendingEngagementGiveawaySession = {
    id: string;
    ownerId: string;
    createdAt: string;
    updatedAt: string;
    source?: EngagementGiveawaySource;
    page: number;
    targetKey?: string;
    targetLabel?: string;
    triggerKey?: EngagementGiveawayTriggerKey;
    dmWinners?: boolean;
};

type EngagementGiveawayEntry = {
    id: string;
    userId: string;
    createdAt: string;
    guildId: string | null;
    channelId: string | null;
    metadata: Record<string, unknown> | null;
};

export type EngagementGiveawayRecord = {
    id: string;
    title: string;
    source: EngagementGiveawaySource;
    targetKey: string;
    targetLabel: string;
    triggerKey: EngagementGiveawayTriggerKey;
    triggerLabel: string;
    createdBy: string;
    createdAt: string;
    expiresAt: string;
    winnersCount: number;
    winnerMessage: string;
    dmWinners: boolean;
    announceChannelId: string | null;
    active: boolean;
    completedAt: string | null;
    entries: EngagementGiveawayEntry[];
    winners: string[];
};

type EngagementGiveawayStore = {
    giveaways: EngagementGiveawayRecord[];
};

const BOT_TRIGGER_DEFINITIONS: EngagementTriggerDefinition[] = [
    {
        key: "upon_execution",
        label: "Upon execution",
        description: "Adds an entry when the slash command starts running.",
    },
    {
        key: "upon_success",
        label: "Upon success",
        description:
            "Adds an entry only when the slash command completes successfully.",
    },
    {
        key: "upon_error",
        label: "Upon error",
        description:
            "Adds an entry when the slash command throws an execution error.",
    },
];

const WEBSITE_TARGET_DEFINITIONS: WebsiteEngagementTargetDefinition[] = [
    {
        key: "skills_application",
        label: "Skill role applications",
        description:
            "Reward users for applying to or getting approved for skill roles.",
        triggers: [
            {
                key: "submitted",
                label: "Upon submission",
                description:
                    "Adds an entry when a skill application is submitted.",
            },
            {
                key: "approved",
                label: "Upon approval",
                description:
                    "Adds an entry when a skill application is approved.",
            },
        ],
    },
    {
        key: "staff_application",
        label: "Staff applications",
        description:
            "Reward users for applying to or being approved for staff departments.",
        triggers: [
            {
                key: "submitted",
                label: "Upon submission",
                description:
                    "Adds an entry when a staff application is submitted.",
            },
            {
                key: "approved",
                label: "Upon approval",
                description:
                    "Adds an entry when a staff application is approved.",
            },
        ],
    },
    {
        key: "tickets",
        label: "Support tickets",
        description: "Reward users for opening support tickets.",
        triggers: [
            {
                key: "created",
                label: "Upon creation",
                description: "Adds an entry when a ticket is created.",
            },
        ],
    },
    {
        key: "marketplace_application",
        label: "Marketplace applications",
        description:
            "Reward users for sending marketplace hiring or link requests.",
        triggers: [
            {
                key: "submitted",
                label: "Upon submission",
                description:
                    "Adds an entry when the marketplace application request is created.",
            },
        ],
    },
    {
        key: "seller_license",
        label: "Verified Seller badge reviews",
        description:
            "Reward users when their optional seller badge is approved.",
        triggers: [
            {
                key: "approved",
                label: "Upon approval",
                description:
                    "Adds an entry when a Verified Seller badge is approved.",
            },
        ],
    },
];

const builderSessions = new Map<string, PendingEngagementGiveawaySession>();
let storeCache: EngagementGiveawayStore | null = null;
let persistQueue: Promise<void> = Promise.resolve();
let sweepTimer: NodeJS.Timeout | null = null;
let sweepInFlight = false;

const ensureStoreDirectory = async () => {
    await fs
        .mkdir(path.dirname(STORE_PATH), { recursive: true })
        .catch(() => undefined);
};

const loadStore = async (): Promise<EngagementGiveawayStore> => {
    if (storeCache) return storeCache;
    await ensureStoreDirectory();
    try {
        const raw = await fs.readFile(STORE_PATH, "utf-8");
        const parsed = JSON.parse(raw) as EngagementGiveawayStore;
        storeCache = {
            giveaways: Array.isArray(parsed?.giveaways) ? parsed.giveaways : [],
        };
    } catch {
        storeCache = { giveaways: [] };
    }
    return storeCache;
};

const persistStore = async () => {
    const snapshot = storeCache ?? { giveaways: [] };
    persistQueue = persistQueue
        .catch(() => undefined)
        .then(async () => {
            await ensureStoreDirectory();
            await fs.writeFile(
                STORE_PATH,
                JSON.stringify(snapshot, null, 2),
                "utf-8",
            );
        });
    return persistQueue;
};

const nowIso = () => new Date().toISOString();

const pruneBuilderSessions = () => {
    const now = Date.now();
    for (const [sessionId, session] of builderSessions.entries()) {
        const updatedAt = new Date(session.updatedAt).getTime();
        if (!Number.isFinite(updatedAt) || now - updatedAt > SESSION_TTL_MS) {
            builderSessions.delete(sessionId);
        }
    }
};

const touchSession = (session: PendingEngagementGiveawaySession) => {
    session.updatedAt = nowIso();
    builderSessions.set(session.id, session);
    return session;
};

const sanitizeCommandDescription = (value: unknown) => {
    if (typeof value !== "string") return "Bot command";
    const cleaned = value.trim().replace(/\s+/g, " ");
    return cleaned.length ? cleaned : "Bot command";
};

const pickWinnerIds = (
    entries: EngagementGiveawayEntry[],
    winnersCount: number,
) => {
    const weights = new Map<string, number>();
    for (const entry of entries) {
        weights.set(entry.userId, (weights.get(entry.userId) ?? 0) + 1);
    }

    const available = new Map(weights);
    const winners: string[] = [];

    while (available.size > 0 && winners.length < winnersCount) {
        const totalWeight = Array.from(available.values()).reduce(
            (sum, current) => sum + current,
            0,
        );
        let roll = Math.random() * totalWeight;
        let selected: string | null = null;

        for (const [userId, weight] of available.entries()) {
            roll -= weight;
            if (roll <= 0) {
                selected = userId;
                break;
            }
        }

        const winnerId = selected ?? available.keys().next().value ?? null;
        if (!winnerId) break;
        winners.push(winnerId);
        available.delete(winnerId);
    }

    return winners;
};

const formatWinnerMessage = (giveaway: EngagementGiveawayRecord) => {
    const uniqueParticipants = new Set(
        giveaway.entries.map((entry) => entry.userId),
    );
    return new EmbedBuilder()
        .setTitle(`Engagement giveaway ended: ${giveaway.title}`)
        .setColor(
            giveaway.winners.length ? Colours.Brand.Gold : Colours.Brand.Slate,
        )
        .setDescription(giveaway.winnerMessage)
        .addFields(
            {
                name: "Source",
                value:
                    giveaway.source === "BOT"
                        ? `Bot -> ${giveaway.targetLabel}`
                        : `Website -> ${giveaway.targetLabel}`,
                inline: false,
            },
            {
                name: "Trigger",
                value: giveaway.triggerLabel,
                inline: true,
            },
            {
                name: "Entries",
                value: `${giveaway.entries.length} total / ${uniqueParticipants.size} users`,
                inline: true,
            },
            {
                name: "Winners",
                value: giveaway.winners.length
                    ? giveaway.winners
                          .map((userId) => `<@${userId}>`)
                          .join("\n")
                    : "No eligible winners",
                inline: false,
            },
        )
        .setTimestamp(new Date(giveaway.completedAt ?? Date.now()));
};

const announceCompletedGiveaway = async (
    giveaway: EngagementGiveawayRecord,
) => {
    const embed = formatWinnerMessage(giveaway);
    const winnerMentions = giveaway.winners.map((userId) => `<@${userId}>`);

    if (giveaway.dmWinners && giveaway.winners.length) {
        await Promise.allSettled(
            giveaway.winners.map((winnerId) =>
                sendUserDirectMessage({
                    userId: winnerId,
                    embed: buildStandardDmEmbed({
                        title: `You won: ${giveaway.title}`,
                        lines: [
                            giveaway.winnerMessage,
                            `Trigger: ${giveaway.triggerLabel}`,
                            `Campaign: ${giveaway.targetLabel}`,
                        ],
                    }),
                }),
            ),
        );
    }

    if (!giveaway.announceChannelId) return;

    try {
        const channel =
            container.client.channels.cache.get(giveaway.announceChannelId) ??
            (await container.client.channels.fetch(giveaway.announceChannelId));
        if (
            !channel ||
            !channel.isTextBased() ||
            !("send" in channel) ||
            typeof channel.send !== "function"
        ) {
            return;
        }
        await channel.send({
            content: winnerMentions.length
                ? `Congratulations ${winnerMentions.join(", ")}`
                : "This engagement giveaway ended with no eligible winners.",
            embeds: [embed],
        });
    } catch (error) {
        console.error("Failed to announce engagement giveaway:", error);
    }
};

export const listBotGiveawayTargets = () => {
    const store = container.stores.get("commands");
    return Array.from(store.values())
        .filter((command) => {
            if (
                !("supportsChatInputCommands" in command) ||
                typeof command.supportsChatInputCommands !== "function"
            ) {
                return false;
            }
            return command.supportsChatInputCommands();
        })
        .map((command) => ({
            key: command.name,
            label: `/${command.name}`,
            description: sanitizeCommandDescription(
                "description" in command ? command.description : undefined,
            ),
        }))
        .sort((left, right) => left.key.localeCompare(right.key));
};

export const listWebsiteGiveawayTargets = () =>
    WEBSITE_TARGET_DEFINITIONS.map((entry) => ({ ...entry }));

export const getBotTriggerDefinitions = () =>
    BOT_TRIGGER_DEFINITIONS.map((entry) => ({ ...entry }));

export const getTriggerDefinitionsForTarget = (
    source: EngagementGiveawaySource,
    targetKey: string,
) => {
    if (source === "BOT") return getBotTriggerDefinitions();
    const target = WEBSITE_TARGET_DEFINITIONS.find(
        (entry) => entry.key === targetKey,
    );
    return target ? target.triggers.map((entry) => ({ ...entry })) : [];
};

export const resolveTargetLabel = (
    source: EngagementGiveawaySource,
    targetKey: string,
) => {
    if (source === "BOT") {
        return (
            listBotGiveawayTargets().find((entry) => entry.key === targetKey)
                ?.label ?? null
        );
    }
    return (
        WEBSITE_TARGET_DEFINITIONS.find((entry) => entry.key === targetKey)
            ?.label ?? null
    );
};

export const resolveTriggerLabel = (
    source: EngagementGiveawaySource,
    targetKey: string,
    triggerKey: EngagementGiveawayTriggerKey,
) => {
    return (
        getTriggerDefinitionsForTarget(source, targetKey).find(
            (entry) => entry.key === triggerKey,
        )?.label ?? null
    );
};

export const createGiveawayPanelSession = (ownerId: string) => {
    pruneBuilderSessions();
    const session: PendingEngagementGiveawaySession = {
        id: randomUUID().slice(0, 8),
        ownerId,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        page: 0,
    };
    builderSessions.set(session.id, session);
    return session;
};

export const getGiveawayPanelSession = (sessionId: string) => {
    pruneBuilderSessions();
    return builderSessions.get(sessionId) ?? null;
};

export const updateGiveawayPanelSession = (
    sessionId: string,
    patch: Partial<PendingEngagementGiveawaySession>,
) => {
    const current = getGiveawayPanelSession(sessionId);
    if (!current) return null;
    const next = touchSession({ ...current, ...patch });
    return next;
};

export const clearGiveawayPanelSession = (sessionId: string) => {
    builderSessions.delete(sessionId);
};

export const parseEngagementGiveawayExpiryInput = (
    rawValue: string,
    now = new Date(),
) => {
    const raw = rawValue.trim();
    if (!raw.length) return null;

    const durationMatch = raw.match(/^(\d+)\s*([mhdw])$/i);
    if (durationMatch) {
        const amount = Number(durationMatch[1]);
        const unit = durationMatch[2].toLowerCase();
        const multipliers: Record<string, number> = {
            m: 60 * 1000,
            h: 60 * 60 * 1000,
            d: 24 * 60 * 60 * 1000,
            w: 7 * 24 * 60 * 60 * 1000,
        };
        const next = new Date(now.getTime() + amount * multipliers[unit]);
        return next > now ? next : null;
    }

    const absoluteMatch = raw.match(
        /^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?$/,
    );
    if (!absoluteMatch) return null;

    const [, yearRaw, monthRaw, dayRaw, hourRaw = "00", minuteRaw = "00"] =
        absoluteMatch;
    const year = Number(yearRaw);
    const month = Number(monthRaw);
    const day = Number(dayRaw);
    const hour = Number(hourRaw);
    const minute = Number(minuteRaw);
    const resolved = new Date(year, month - 1, day, hour, minute, 0, 0);

    if (
        resolved.getFullYear() !== year ||
        resolved.getMonth() !== month - 1 ||
        resolved.getDate() !== day ||
        resolved.getHours() !== hour ||
        resolved.getMinutes() !== minute
    ) {
        return null;
    }

    return resolved > now ? resolved : null;
};

export const createEngagementGiveaway = async (input: {
    title: string;
    source: EngagementGiveawaySource;
    targetKey: string;
    triggerKey: EngagementGiveawayTriggerKey;
    expiresAt: Date;
    winnersCount: number;
    winnerMessage: string;
    dmWinners: boolean;
    announceChannelId?: string | null;
    createdBy: string;
}) => {
    const targetLabel = resolveTargetLabel(input.source, input.targetKey);
    const triggerLabel = resolveTriggerLabel(
        input.source,
        input.targetKey,
        input.triggerKey,
    );
    if (!targetLabel || !triggerLabel) {
        throw new Error("Selected engagement target is invalid.");
    }

    const store = await loadStore();
    const giveaway: EngagementGiveawayRecord = {
        id: randomUUID(),
        title: input.title.trim(),
        source: input.source,
        targetKey: input.targetKey,
        targetLabel,
        triggerKey: input.triggerKey,
        triggerLabel,
        createdBy: input.createdBy,
        createdAt: nowIso(),
        expiresAt: input.expiresAt.toISOString(),
        winnersCount: input.winnersCount,
        winnerMessage: input.winnerMessage.trim(),
        dmWinners: input.dmWinners,
        announceChannelId: input.announceChannelId?.trim() || null,
        active: true,
        completedAt: null,
        entries: [],
        winners: [],
    };

    store.giveaways.unshift(giveaway);
    await persistStore();
    return giveaway;
};

export const recordEngagementEvent = async (input: {
    source: EngagementGiveawaySource;
    targetKey: string;
    triggerKey: EngagementGiveawayTriggerKey;
    userId: string;
    guildId?: string | null;
    channelId?: string | null;
    metadata?: Record<string, unknown>;
}) => {
    if (!input.userId) return [];

    const now = new Date();
    const store = await loadStore();
    const matched: string[] = [];

    for (const giveaway of store.giveaways) {
        if (!giveaway.active || giveaway.completedAt) continue;
        if (giveaway.source !== input.source) continue;
        if (giveaway.targetKey !== input.targetKey) continue;
        if (giveaway.triggerKey !== input.triggerKey) continue;
        if (new Date(giveaway.expiresAt).getTime() <= now.getTime()) continue;

        giveaway.entries.push({
            id: randomUUID(),
            userId: input.userId,
            createdAt: now.toISOString(),
            guildId: input.guildId ?? null,
            channelId: input.channelId ?? null,
            metadata: input.metadata ?? null,
        });
        matched.push(giveaway.id);
    }

    if (matched.length) {
        await persistStore();
    }

    return matched;
};

export const sweepEngagementGiveaways = async () => {
    const now = new Date();
    const store = await loadStore();
    const completed: EngagementGiveawayRecord[] = [];

    for (const giveaway of store.giveaways) {
        if (!giveaway.active || giveaway.completedAt) continue;
        if (new Date(giveaway.expiresAt).getTime() > now.getTime()) continue;

        giveaway.active = false;
        giveaway.completedAt = now.toISOString();
        giveaway.winners = pickWinnerIds(
            giveaway.entries,
            giveaway.winnersCount,
        );
        completed.push({ ...giveaway, entries: [...giveaway.entries] });
    }

    if (!completed.length) return 0;

    await persistStore();
    await Promise.allSettled(
        completed.map((giveaway) => announceCompletedGiveaway(giveaway)),
    );
    return completed.length;
};

export const startEngagementGiveawayScheduler = () => {
    if (sweepTimer) return;

    const runSweep = async () => {
        if (sweepInFlight) return;
        sweepInFlight = true;
        try {
            await sweepEngagementGiveaways();
        } catch (error) {
            console.error("Failed to sweep engagement giveaways:", error);
        } finally {
            sweepInFlight = false;
        }
    };

    void runSweep();
    sweepTimer = setInterval(() => {
        void runSweep();
    }, SWEEP_INTERVAL_MS);
};
