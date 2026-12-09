import { promises as fs } from "fs";
import path from "path";
import { container } from "@sapphire/framework";
import { ChannelType } from "discord.js";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";

const AI_OPS_CHANNEL_ID = process.env.AI_OPS_CHANNEL_ID?.trim() ?? "";
const AI_OPS_LOG_MAP_PATH = path.join(
    process.cwd(),
    "data",
    "ai-ops-log-map.json"
);
const MAX_MESSAGE_LENGTH = 1900;

type LogMapEntry = {
    messageId: string;
    updatedAt: string;
};

type LogMapFile = {
    entries: Record<string, LogMapEntry>;
};

type AiOpsLogInput = {
    title: string;
    lines: string[];
    key?: string;
    autoUpdate?: boolean;
};

let logMapLoaded = false;
const logMap = new Map<string, LogMapEntry>();
let logMapPersistQueue: Promise<void> = Promise.resolve();

const ensureLogMapLoaded = async () => {
    if (logMapLoaded) return;
    logMapLoaded = true;
    try {
        const raw = await fs.readFile(AI_OPS_LOG_MAP_PATH, "utf-8");
        const parsed = JSON.parse(raw) as LogMapFile;
        const entries =
            parsed?.entries && typeof parsed.entries === "object"
                ? parsed.entries
                : {};
        Object.entries(entries).forEach(([key, value]) => {
            if (
                typeof key === "string" &&
                value &&
                typeof value.messageId === "string"
            ) {
                logMap.set(key, {
                    messageId: value.messageId,
                    updatedAt:
                        typeof value.updatedAt === "string"
                            ? value.updatedAt
                            : new Date().toISOString(),
                });
            }
        });
    } catch {
        // ignore file-not-found or parse errors
    }
};

const persistLogMap = async () => {
    const payload: LogMapFile = {
        entries: Object.fromEntries(logMap),
    };
    logMapPersistQueue = logMapPersistQueue
        .catch(() => undefined)
        .then(async () => {
            await fs.mkdir(path.dirname(AI_OPS_LOG_MAP_PATH), {
                recursive: true,
            });
            await fs.writeFile(
                AI_OPS_LOG_MAP_PATH,
                JSON.stringify(payload, null, 2)
            );
        });
    await logMapPersistQueue;
};

const trimLine = (value: string) =>
    value.length > MAX_MESSAGE_LENGTH ? `${value.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : value;

const buildContent = (input: AiOpsLogInput) => {
    const content = [`**${input.title}**`, ...input.lines.filter(Boolean)].join("\n");
    if (content.length <= MAX_MESSAGE_LENGTH) return content;
    return `${content.slice(0, MAX_MESSAGE_LENGTH - 1)}…`;
};

const resolveAiOpsChannel = async () => {
    if (!AI_OPS_CHANNEL_ID) return null;
    try {
        const fetched =
            container.client.channels.cache.get(AI_OPS_CHANNEL_ID) ??
            (await container.client.channels.fetch(AI_OPS_CHANNEL_ID));
        if (!fetched || fetched.type !== ChannelType.GuildText) return null;
        return fetched;
    } catch {
        return null;
    }
};

export const sendAiOpsLog = async (input: AiOpsLogInput) => {
    const safeLines = input.lines.map((line) => trimLine(String(line)));
    const content = buildContent({
        ...input,
        lines: safeLines,
    });

    // Central-first: the staff server ops channel receives fresh messages
    // only. Edit-in-place via the JSON message map stays a legacy-channel
    // behaviour.
    const central = await sendStaffLog("ops", { content });
    if (central.delivered) return true;

    const channel = await resolveAiOpsChannel();
    if (!channel) return false;

    if (input.autoUpdate && input.key) {
        await ensureLogMapLoaded();
        const existing = logMap.get(input.key);
        if (existing?.messageId) {
            const existingMessage = await channel.messages
                .fetch(existing.messageId)
                .catch(() => null);
            if (existingMessage) {
                await existingMessage.edit({ content }).catch(() => null);
                logMap.set(input.key, {
                    messageId: existing.messageId,
                    updatedAt: new Date().toISOString(),
                });
                await persistLogMap().catch(() => undefined);
                return true;
            }
            logMap.delete(input.key);
            await persistLogMap().catch(() => undefined);
        }
    }

    const created = await channel.send({ content }).catch(() => null);
    if (!created) return false;

    if (input.autoUpdate && input.key) {
        await ensureLogMapLoaded();
        logMap.set(input.key, {
            messageId: created.id,
            updatedAt: new Date().toISOString(),
        });
        await persistLogMap().catch(() => undefined);
    }

    return true;
};

export const AI_OPS_LOG_CHANNEL_ID = AI_OPS_CHANNEL_ID;
