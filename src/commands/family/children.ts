import { Command } from "@sapphire/framework";
import { ensureFamilyEnabled } from "@/services/FamilyService/commandHelpers";
import { getFamilySnapshot } from "@/services/FamilyService";
import { formatChildEntry } from "@/services/FamilyService/treeFormatters";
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
                .setName("children")
                .setDescription("Display a user's children.")
                .addUserOption((option) =>
                    option
                        .setName("user")
                        .setDescription("User to inspect (defaults to you).")
                        .setRequired(false)
                )
                .addStringOption((option) =>
                    option
                        .setName("type")
                        .setDescription("Filter by relationship type.")
                        .addChoices(
                            { name: "All", value: "all" },
                            { name: "Biological", value: "biological" },
                            { name: "Adopted", value: "adopted" }
                        )
                        .setRequired(false)
                )
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        if (!(await ensureFamilyEnabled(interaction))) return;
        const target = interaction.options.getUser("user", false) ?? interaction.user;
        const type = interaction.options.getString("type", false) ?? "all";

        const snapshot = await getFamilySnapshot(target.id);
        const filtered = snapshot.children.filter((child) => {
            if (type === "biological") return child.relationType === "BIOLOGICAL";
            if (type === "adopted") return child.relationType === "ADOPTED";
            return true;
        });

        const lines = filtered.map(formatChildEntry);
        const message = lines.length
            ? [`Children for ${target.username}:`, ...lines.map((line) => `- ${line}`)].join(
                  "\n"
              )
            : `${target.username} has no children recorded yet.`;

        await ensureEphemeralReply(interaction);
        return respondToInteraction(interaction, {
            content: message,
            allowedMentions: { users: [] },
        });
    }
}
