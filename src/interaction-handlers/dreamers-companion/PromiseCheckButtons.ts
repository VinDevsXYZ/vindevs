import {
    answerPromiseCheck,
    buildPromiseAnsweredContainer,
    buildPromiseReasonModal,
    buildPromiseSnoozeModal,
    buildPromiseSnoozedContainer,
    DREAMER_PROMISE_NO_PREFIX,
    DREAMER_PROMISE_SNOOZE_CUSTOM_PREFIX,
    DREAMER_PROMISE_SNOOZE_PREFIX,
    DREAMER_PROMISE_YES_PREFIX,
    fetchPromiseCheck,
    snoozePromiseCheck,
} from "@/services/DreamersCompanionService";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type ButtonInteraction } from "discord.js";

const privateFlags = (
    interaction: ButtonInteraction,
    includeComponentsV2 = false
) => {
    const flags: ("Ephemeral" | "IsComponentsV2")[] = [];
    if (interaction.guildId) flags.push("Ephemeral");
    if (includeComponentsV2) flags.push("IsComponentsV2");
    return flags.length ? { flags } : {};
};

const normalizeSnoozeMinutes = (value: number) => {
    if (!Number.isFinite(value)) return null;
    const floored = Math.floor(value);
    return floored >= 5 && floored <= 10_080 ? floored : null;
};

const parseCheckAction = (customId: string) => {
    if (customId.startsWith(DREAMER_PROMISE_YES_PREFIX)) {
        return {
            type: "yes" as const,
            checkId: customId.slice(DREAMER_PROMISE_YES_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_PROMISE_NO_PREFIX)) {
        return {
            type: "no" as const,
            checkId: customId.slice(DREAMER_PROMISE_NO_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_PROMISE_SNOOZE_CUSTOM_PREFIX)) {
        return {
            type: "snooze_custom" as const,
            checkId: customId.slice(DREAMER_PROMISE_SNOOZE_CUSTOM_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_PROMISE_SNOOZE_PREFIX)) {
        const payload = customId.slice(DREAMER_PROMISE_SNOOZE_PREFIX.length);
        const [checkId, rawMinutes] = payload.split(":");
        if (!checkId || !rawMinutes) return null;
        const minutes = normalizeSnoozeMinutes(Number(rawMinutes));
        if (!minutes) return null;
        return {
            type: "snooze" as const,
            checkId,
            minutes,
        };
    }
    return null;
};

export class DreamersPromiseCheckButtons extends InteractionHandler {
    public constructor(
        context: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(context, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        return parseCheckAction(interaction.customId) ? this.some() : this.none();
    }

    public async run(interaction: ButtonInteraction) {
        const action = parseCheckAction(interaction.customId);
        if (!action?.checkId) return;

        const check = await fetchPromiseCheck(action.checkId);
        if (!check) {
            await interaction.reply({
                content: "This reminder could not be found.",
                ...privateFlags(interaction),
            });
            return;
        }

        if (check.promise.userId !== interaction.user.id) {
            await interaction.reply({
                content: "Only the promise author can answer this reminder.",
                ...privateFlags(interaction),
            });
            return;
        }

        if (check.status !== "PENDING") {
            await interaction.reply({
                content: "This reminder was already answered.",
                ...privateFlags(interaction),
            });
            return;
        }

        if (action.type === "no") {
            await interaction.showModal(buildPromiseReasonModal(check.id));
            return;
        }
        if (action.type === "snooze_custom") {
            await interaction.showModal(buildPromiseSnoozeModal(check.id));
            return;
        }
        if (action.type === "snooze") {
            const result = await snoozePromiseCheck({
                checkId: check.id,
                snoozeMinutes: action.minutes,
                skipMessageId: interaction.message?.id ?? null,
            });
            await interaction.update({
                components: [
                    buildPromiseSnoozedContainer({
                        stageHours: result.updated.stageHours,
                        promiseText: result.updated.promise.promiseText,
                        snoozedUntil: result.snoozedUntil,
                        snoozeMinutes: result.snoozeMinutes,
                    }),
                ],
                flags: "IsComponentsV2",
            });
            return;
        }

        const updated = await answerPromiseCheck({
            checkId: check.id,
            status: "YES",
        });

        await interaction.update({
            components: [
                buildPromiseAnsweredContainer({
                    stageHours: updated.stageHours,
                    promiseText: updated.promise.promiseText,
                    status: "YES",
                }),
            ],
            flags: "IsComponentsV2",
        });
    }
}
