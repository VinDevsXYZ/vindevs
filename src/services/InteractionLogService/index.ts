import { Prisma, logPrismaError } from "@utils/prisma";
import {
    InteractionType,
    type Interaction,
    type CacheType,
    type CommandInteractionOption,
} from "discord.js";

const RETENTION_DAYS = 30;
const RETENTION_SWEEP_INTERVAL = 500;
let writesSinceSweep = 0;

// Every N recorded interactions, prune rows older than the retention window.
// Fire-and-forget so a sweep failure can never surface to the caller.
const maybeSweepOldInteractionLogs = () => {
    writesSinceSweep += 1;
    if (writesSinceSweep < RETENTION_SWEEP_INTERVAL) return;
    writesSinceSweep = 0;

    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
    void Prisma.interactionLog
        .deleteMany({
            where: { interactionTimestamp: { lt: cutoff } },
        })
        .catch((error) => {
            logPrismaError("Failed to prune old interaction logs", error);
        });
};

const dispatchInteractionLogWrite = (
    action: () => Promise<unknown>,
    context: string
) => {
    void action().catch((error) => {
        logPrismaError(context, error);
    });
};

const serializeCommandOptions = (
    options: readonly CommandInteractionOption[]
): Array<Record<string, unknown>> =>
    options.map((option) => ({
        name: option.name,
        type: option.type,
        value: option.value,
        focused: option.focused ?? false,
        options: option.options ? serializeCommandOptions(option.options) : undefined,
    }));

const buildInteractionPayload = (interaction: Interaction<CacheType>) => {
    if (interaction.isChatInputCommand()) {
        return {
            commandId: interaction.commandId,
            options: serializeCommandOptions(interaction.options.data),
        };
    }

    if (interaction.isContextMenuCommand()) {
        return {
            commandId: interaction.commandId,
            targetId: interaction.targetId,
            targetType: interaction.commandType,
        };
    }

    if (interaction.isAutocomplete()) {
        return {
            commandId: interaction.commandId,
            focusedOption: interaction.options.getFocused(true),
            options: serializeCommandOptions(interaction.options.data),
        };
    }

    if (interaction.isButton()) {
        return {
            messageId: interaction.message.id,
            componentType: interaction.componentType,
        };
    }

    if (interaction.isAnySelectMenu()) {
        return {
            messageId: interaction.message?.id,
            componentType: interaction.componentType,
            values: interaction.values,
        };
    }

    if (interaction.isModalSubmit()) {
        return {
            customId: interaction.customId,
            fields: Array.from(interaction.fields.fields.values()).map((field) => ({
                customId: field.customId,
                value: interaction.fields.getTextInputValue(field.customId),
            })),
        };
    }

    return null;
};

export const recordInteraction = async (interaction: Interaction<CacheType>) => {
    try {
        const interactionType = InteractionType[interaction.type] ?? "unknown";
        const commandName =
            "commandName" in interaction ? interaction.commandName ?? null : null;
        const customId =
            "customId" in interaction ? interaction.customId ?? null : null;
        const payload = buildInteractionPayload(interaction) as any;
        const interactionTimestamp = interaction.createdTimestamp
            ? new Date(interaction.createdTimestamp)
            : new Date();

        dispatchInteractionLogWrite(
            () =>
                Prisma.interactionLog.upsert({
                    where: { interactionId: interaction.id },
                    update: {
                        interactionType,
                        commandName,
                        customId,
                        userId: interaction.user?.id ?? null,
                        guildId: interaction.guildId ?? null,
                        channelId: interaction.channelId ?? null,
                        payload,
                        interactionTimestamp,
                    },
                    create: {
                        interactionId: interaction.id,
                        interactionType,
                        commandName,
                        customId,
                        userId: interaction.user?.id ?? null,
                        guildId: interaction.guildId ?? null,
                        channelId: interaction.channelId ?? null,
                        payload,
                        interactionTimestamp,
                    },
                }),
            "Failed to record interaction"
        );
        maybeSweepOldInteractionLogs();
    } catch (error) {
        logPrismaError("Failed to record interaction", error);
    }
};

export const markInteractionStatus = async (
    interactionId: string,
    status: string,
    details?: Record<string, unknown>
) => {
    try {
        dispatchInteractionLogWrite(
            () =>
                Prisma.interactionLog.upsert({
                    where: { interactionId },
                    update: {
                        status,
                        lastEvent: (details ?? null) as any,
                    },
                    create: {
                        interactionId,
                        interactionType: "unknown",
                        status,
                        payload: null,
                        lastEvent: (details ?? null) as any,
                        interactionTimestamp: new Date(),
                    },
                }),
            "Failed to mark interaction status"
        );
    } catch (error) {
        logPrismaError("Failed to mark interaction status", error);
    }
};

export const listInteractionLogs = async ({
    cursor,
    limit = 50,
}: {
    cursor?: string;
    limit?: number;
}) => {
    const take = Math.min(Math.max(limit, 1), 100);
    const entries = await Prisma.interactionLog.findMany({
        orderBy: {
            interactionTimestamp: "desc",
        },
        take: take + 1,
        ...(cursor
            ? {
                  skip: 1,
                  cursor: {
                      id: cursor,
                  },
              }
            : {}),
    });

    if (entries.length > take) {
        // The Prisma read cache can share this array between page and API requests.
        return { entries: entries.slice(0, -1), nextCursor: entries.at(-1)?.id };
    }

    return {
        entries,
        nextCursor: undefined,
    };
};
