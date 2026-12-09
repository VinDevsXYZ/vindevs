import {
    buildTomorrowCancelConfirmContainer,
    buildTomorrowCancelledContainer,
    buildTomorrowEditModalForDraft,
    buildTomorrowPlanModal,
    buildTomorrowPreviewContainer,
    buildTomorrowSavedContainer,
    deleteTomorrowPlanDraft,
    DREAMER_TOMORROW_BACK_PREFIX,
    DREAMER_TOMORROW_CANCEL_FINAL_PREFIX,
    DREAMER_TOMORROW_CANCEL_PREFIX,
    DREAMER_TOMORROW_CONFIRM_PREFIX,
    DREAMER_TOMORROW_EDIT_PREFIX,
    DREAMER_TOMORROW_MODAL_PREFIX,
    DREAMER_TOMORROW_OPEN_PREFIX,
    getTomorrowPlanDraft,
    getTomorrowPromptById,
    persistTomorrowDraft,
} from "@/services/DreamersCompanionService";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type ButtonInteraction } from "discord.js";

type ParsedAction =
    | { type: "open"; value: string }
    | { type: "confirm"; value: string }
    | { type: "edit"; value: string }
    | { type: "cancel"; value: string }
    | { type: "back"; value: string }
    | { type: "cancel_final"; value: string }
    | null;

const parseAction = (customId: string): ParsedAction => {
    if (customId.startsWith(DREAMER_TOMORROW_OPEN_PREFIX)) {
        return {
            type: "open",
            value: customId.slice(DREAMER_TOMORROW_OPEN_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_CONFIRM_PREFIX)) {
        return {
            type: "confirm",
            value: customId.slice(DREAMER_TOMORROW_CONFIRM_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_EDIT_PREFIX)) {
        return {
            type: "edit",
            value: customId.slice(DREAMER_TOMORROW_EDIT_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_CANCEL_PREFIX)) {
        return {
            type: "cancel",
            value: customId.slice(DREAMER_TOMORROW_CANCEL_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_BACK_PREFIX)) {
        return {
            type: "back",
            value: customId.slice(DREAMER_TOMORROW_BACK_PREFIX.length),
        };
    }
    if (customId.startsWith(DREAMER_TOMORROW_CANCEL_FINAL_PREFIX)) {
        return {
            type: "cancel_final",
            value: customId.slice(DREAMER_TOMORROW_CANCEL_FINAL_PREFIX.length),
        };
    }
    return null;
};

export class DreamersTomorrowButtons extends InteractionHandler {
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
        return parseAction(interaction.customId) ? this.some() : this.none();
    }

    public async run(interaction: ButtonInteraction) {
        const action = parseAction(interaction.customId);
        if (!action?.value) return;

        if (action.type === "open") {
            const prompt = await getTomorrowPromptById(action.value);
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

            await interaction.showModal(
                buildTomorrowPlanModal({
                    customId: `${DREAMER_TOMORROW_MODAL_PREFIX}${prompt.id}`,
                })
            );
            return;
        }

        const draft = getTomorrowPlanDraft(action.value);
        if (!draft) {
            await interaction.reply({
                content: "This draft expired. Please submit again.",
                flags: ["Ephemeral"],
            });
            return;
        }

        if (draft.userId !== interaction.user.id) {
            await interaction.reply({
                content: "Only the draft owner can modify this plan.",
                flags: ["Ephemeral"],
            });
            return;
        }

        if (action.type === "edit") {
            await interaction.showModal(buildTomorrowEditModalForDraft(interaction, draft));
            return;
        }

        if (action.type === "cancel") {
            await interaction.update({
                components: [buildTomorrowCancelConfirmContainer(draft)],
                flags: "IsComponentsV2",
            });
            return;
        }

        if (action.type === "back") {
            await interaction.update({
                components: [buildTomorrowPreviewContainer(draft)],
                flags: "IsComponentsV2",
            });
            return;
        }

        if (action.type === "cancel_final") {
            deleteTomorrowPlanDraft(draft.id);
            await interaction.update({
                components: [buildTomorrowCancelledContainer(draft)],
                flags: "IsComponentsV2",
            });
            return;
        }

        await interaction.deferUpdate();
        try {
            await persistTomorrowDraft(draft);
            await interaction.editReply({
                components: [buildTomorrowSavedContainer(draft)],
                flags: "IsComponentsV2",
            });
        } catch (error: any) {
            await interaction.followUp({
                content:
                    error?.message ??
                    "Unable to save this tomorrow plan. Please try again.",
                flags: ["Ephemeral"],
            });
        }
    }
}
