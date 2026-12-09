import { Command } from "@sapphire/framework";
import { ensureFamilyEnabled } from "@/services/FamilyService/commandHelpers";
import { removeMarriage } from "@/services/FamilyService";
import { ensureEphemeralReply, respondToInteraction } from "@/utils/interactionResponses";

export default class extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, { ...options });
    }

    public override registerApplicationCommands(
        registry: Command.Registry
    ) {
        registry.registerChatInputCommand((builder) =>
            builder
                .setName("divorce")
                .setDescription("Remove a spouse link.")
                .addUserOption((option) =>
                    option
                        .setName("spouse")
                        .setDescription("Spouse to remove (optional).")
                        .setRequired(false)
                )
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        if (!(await ensureFamilyEnabled(interaction))) return;
        const spouse = interaction.options.getUser("spouse", false);
        if (spouse && spouse.id === interaction.user.id) {
            const acknowledged = await ensureEphemeralReply(interaction);
            if (!acknowledged) return;
            return respondToInteraction(interaction, {
                content: "You cannot divorce yourself.",
            });
        }

        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const result = await removeMarriage({
            userId: interaction.user.id,
            spouseId: spouse?.id,
        });

        if (!result.count) {
            return respondToInteraction(interaction, {
                content: spouse
                    ? `You are not linked to ${spouse.username} as spouses.`
                    : "You have no spouses recorded yet.",
            });
        }

        return respondToInteraction(interaction, {
            content: spouse
                ? `You are no longer linked to ${spouse.username} as spouses.`
                : "All spouse links removed from your profile.",
        });
    }
}
