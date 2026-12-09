import {
    buildTomorrowPlanContent,
    buildTomorrowPreviewContainer,
    createTomorrowPlanDraft,
    DREAMER_TOMORROW_EDIT_MODAL_PREFIX,
    DREAMER_TOMORROW_MODAL_PREFIX,
    getTomorrowPlanDraft,
    getTomorrowPromptById,
    readTomorrowPlanFieldsFromModal,
    updateTomorrowPlanDraft,
} from "@/services/DreamersCompanionService";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type ModalSubmitInteraction } from "discord.js";

const parseModal = (customId: string) => {
    if (customId.startsWith(DREAMER_TOMORROW_MODAL_PREFIX)) {
        return {
            type: "create" as const,
            value: customId.slice(DREAMER_TOMORROW_MODAL_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_EDIT_MODAL_PREFIX)) {
        return {
            type: "edit" as const,
            value: customId.slice(DREAMER_TOMORROW_EDIT_MODAL_PREFIX.length),
        };
    }
    return null;
};

export class DreamersTomorrowModals extends InteractionHandler {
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
        if (!modal?.value) return;

        const planFields = readTomorrowPlanFieldsFromModal(interaction);
        if (
            !planFields.goal.length ||
            !planFields.firstStep.length ||
            !planFields.timeBlock.length ||
            !planFields.backup.length
        ) {
            await interaction.reply({
                content:
                    "Please fill in your focus, first move, time window, and backup move.",
                flags: ["Ephemeral"],
            });
            return;
        }
        const planContent = buildTomorrowPlanContent(planFields);

        if (modal.type === "create") {
            const prompt = await getTomorrowPromptById(modal.value);
            if (!prompt) {
                await interaction.reply({
                    content: "Tomorrow prompt is no longer available.",
                    flags: ["Ephemeral"],
                });
                return;
            }

            if (!interaction.guildId || interaction.guildId !== prompt.guildId) {
                await interaction.reply({
                    content: "This prompt belongs to a different guild.",
                    flags: ["Ephemeral"],
                });
                return;
            }

            const draft = createTomorrowPlanDraft({
                promptId: prompt.id,
                guildId: prompt.guildId,
                channelId: prompt.channelId,
                userId: interaction.user.id,
                content: planContent,
            });

            await interaction.reply({
                components: [buildTomorrowPreviewContainer(draft)],
                flags: ["Ephemeral", "IsComponentsV2"],
            });
            return;
        }

        const existing = getTomorrowPlanDraft(modal.value);
        if (!existing) {
            await interaction.reply({
                content: "This draft expired. Please submit again.",
                flags: ["Ephemeral"],
            });
            return;
        }

        if (existing.userId !== interaction.user.id) {
            await interaction.reply({
                content: "Only the draft owner can modify this plan.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const updated = updateTomorrowPlanDraft(existing.id, planContent);
        if (!updated) {
            await interaction.reply({
                content: "Unable to update this draft right now.",
                flags: ["Ephemeral"],
            });
            return;
        }

        await interaction.reply({
            components: [buildTomorrowPreviewContainer(updated)],
            flags: ["Ephemeral", "IsComponentsV2"],
        });
    }
}
