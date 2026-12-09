import {
    answerPromiseCheck,
    buildPromiseReasonSavedContainer,
    buildPromiseSnoozedContainer,
    DREAMER_PROMISE_REASON_MODAL_PREFIX,
    DREAMER_PROMISE_SNOOZE_MODAL_PREFIX,
    fetchPromiseCheck,
    snoozePromiseCheck,
} from "@/services/DreamersCompanionService";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type ModalSubmitInteraction } from "discord.js";

const privateFlags = (
    interaction: ModalSubmitInteraction,
    includeComponentsV2 = false
) => {
    const flags: ("Ephemeral" | "IsComponentsV2")[] = [];
    if (interaction.guildId) flags.push("Ephemeral");
    if (includeComponentsV2) flags.push("IsComponentsV2");
    return flags.length ? { flags } : {};
};

const readModalInput = (interaction: ModalSubmitInteraction, fieldId: string) => {
    try {
        return interaction.fields.getTextInputValue(fieldId);
    } catch {
        return "";
    }
};

const parseSnoozeMinutes = (input: string) => {
    const normalized = input.trim().toLowerCase();
    if (!normalized.length) return null;

    const directMatch = normalized.match(/^(\d+)$/);
    if (directMatch) {
        const value = Number(directMatch[1]);
        return value >= 5 && value <= 10_080 ? value : null;
    }
    const unitMatch = normalized.match(
        /^(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/
    );
    if (!unitMatch) return null;
    const amount = Number(unitMatch[1]);
    const unit = unitMatch[2];
    const multiplier =
        unit.startsWith("h") ? 60 : unit.startsWith("d") ? 60 * 24 : 1;
    const total = amount * multiplier;
    return total >= 5 && total <= 10_080 ? total : null;
};

const parseModal = (customId: string) => {
    if (customId.startsWith(DREAMER_PROMISE_REASON_MODAL_PREFIX)) {
        return {
            type: "reason" as const,
            checkId: customId.slice(DREAMER_PROMISE_REASON_MODAL_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_PROMISE_SNOOZE_MODAL_PREFIX)) {
        return {
            type: "snooze" as const,
            checkId: customId.slice(DREAMER_PROMISE_SNOOZE_MODAL_PREFIX.length),
        };
    }
    return null;
};

export class DreamersPromiseCheckReasonModal extends InteractionHandler {
    public constructor(
        context: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(context, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    public override parse(interaction: ModalSubmitInteraction) {
        return parseModal(interaction.customId) ? this.some() : this.none();
    }

    public async run(interaction: ModalSubmitInteraction) {
        const modal = parseModal(interaction.customId);
        if (!modal?.checkId) return;

        const check = await fetchPromiseCheck(modal.checkId);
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

        if (modal.type === "snooze") {
            const durationInput = readModalInput(interaction, "duration");
            const snoozeMinutes = parseSnoozeMinutes(durationInput);
            if (!snoozeMinutes) {
                await interaction.reply({
                    content:
                        "Please enter a valid snooze duration like 30, 45m, or 2h.",
                    ...privateFlags(interaction),
                });
                return;
            }
            const result = await snoozePromiseCheck({
                checkId: check.id,
                snoozeMinutes,
            });
            await interaction.reply({
                components: [
                    buildPromiseSnoozedContainer({
                        stageHours: result.updated.stageHours,
                        promiseText: result.updated.promise.promiseText,
                        snoozedUntil: result.snoozedUntil,
                        snoozeMinutes: result.snoozeMinutes,
                    }),
                ],
                ...privateFlags(interaction, true),
            });
            return;
        }

        const reason = readModalInput(interaction, "reason").trim().slice(0, 260);
        const retry = readModalInput(interaction, "retry").trim().slice(0, 140);
        const fallback = readModalInput(interaction, "fallback").trim().slice(0, 220);
        if (!reason.length || !retry.length || !fallback.length) {
            await interaction.reply({
                content:
                    "Please fill in what happened, when you'll try again, and your smaller comeback step.",
                ...privateFlags(interaction),
            });
            return;
        }
        const recoveryDetails = [
            `Why it slipped: ${reason}`,
            `When I'll try again: ${retry}`,
            `My smaller comeback step: ${fallback}`,
        ].join("\n");

        await answerPromiseCheck({
            checkId: modal.checkId,
            status: "NO",
            reason: recoveryDetails,
        });

        await interaction.reply({
            components: [buildPromiseReasonSavedContainer(recoveryDetails)],
            ...privateFlags(interaction, true),
        });
    }
}
