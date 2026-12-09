import { Command } from "@sapphire/framework";
import { isSuperuser } from "@/services/ExperienceService";
import { ensureFamilyEnabled, requestMarriage } from "@/services/FamilyService/commandHelpers";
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
                .setName("forcemarry")
                .setDescription("Force a marriage link (superuser only).")
                .addUserOption((option) =>
                    option
                        .setName("user")
                        .setDescription("User to marry.")
                        .setRequired(true)
                )
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        if (!isSuperuser(interaction.user.id)) {
            await ensureEphemeralReply(interaction);
            return respondToInteraction(interaction, {
                content: "Only the superuser can force marriages.",
            });
        }

        if (!(await ensureFamilyEnabled(interaction))) return;
        const target = interaction.options.getUser("user", true);
        return requestMarriage({ interaction, target, forced: true });
    }
}
