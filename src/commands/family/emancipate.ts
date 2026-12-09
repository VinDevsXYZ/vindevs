import { Command } from "@sapphire/framework";
import { ensureFamilyEnabled } from "@/services/FamilyService/commandHelpers";
import { removeParentChildLink } from "@/services/FamilyService";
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
                .setName("emancipate")
                .setDescription("Remove yourself from a parent link.")
                .addUserOption((option) =>
                    option
                        .setName("parent")
                        .setDescription("Parent to remove (optional).")
                        .setRequired(false)
                )
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        if (!(await ensureFamilyEnabled(interaction))) return;
        const parent = interaction.options.getUser("parent", false);
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const result = await removeParentChildLink({
            childId: interaction.user.id,
            parentId: parent?.id,
        });

        if (!result.count) {
            return respondToInteraction(interaction, {
                content: parent
                    ? `You are not linked to ${parent.username} as a parent.`
                    : "You have no parents recorded yet.",
            });
        }

        return respondToInteraction(interaction, {
            content: parent
                ? `You are no longer linked to ${parent.username} as a parent.`
                : "All parent links removed from your profile.",
        });
    }
}
