import { Command } from "@sapphire/framework";
import { ensureFamilyEnabled, requestParentChildLink } from "@/services/FamilyService/commandHelpers";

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
                .setName("son")
                .setDescription("Request to add someone as your biological son.")
                .addUserOption((option) =>
                    option
                        .setName("user")
                        .setDescription("User to add as your son.")
                        .setRequired(true)
                )
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        if (!(await ensureFamilyEnabled(interaction))) return;
        const target = interaction.options.getUser("user", true);
        return requestParentChildLink({
            interaction,
            target,
            relationType: "BIOLOGICAL",
            label: "SON",
        });
    }
}
