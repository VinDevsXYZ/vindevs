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
                .setName("unadopt")
                .setDescription("Remove a child from your family tree.")
                .addUserOption((option) =>
                    option
                        .setName("child")
                        .setDescription("Child to remove.")
                        .setRequired(true)
                )
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        if (!(await ensureFamilyEnabled(interaction))) return;
        const child = interaction.options.getUser("child", true);
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const result = await removeParentChildLink({
            parentId: interaction.user.id,
            childId: child.id,
        });

        if (!result.count) {
            return respondToInteraction(interaction, {
                content: `${child.username} is not linked as your child.`,
            });
        }

        return respondToInteraction(interaction, {
            content: `${child.username} has been removed from your children list.`,
        });
    }
}
