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
                .setName("daughter")
                .setDescription("Request to add someone as your biological daughter.")
                .addUserOption((option) =>
                    option
                        .setName("user")
                        .setDescription("User to add as your daughter.")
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
            label: "DAUGHTER",
        });
    }
}
