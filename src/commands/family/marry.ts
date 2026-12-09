import { Command } from "@sapphire/framework";
import { ensureFamilyEnabled, requestMarriage } from "@/services/FamilyService/commandHelpers";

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
                .setName("marry")
                .setDescription("Send a marriage request.")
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
        if (!(await ensureFamilyEnabled(interaction))) return;
        const target = interaction.options.getUser("user", true);
        return requestMarriage({ interaction, target });
    }
}
