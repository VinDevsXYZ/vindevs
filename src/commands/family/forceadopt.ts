import { Command } from "@sapphire/framework";
import { isSuperuser } from "@/services/ExperienceService";
import { ensureFamilyEnabled, requestParentChildLink } from "@/services/FamilyService/commandHelpers";
import { ensureEphemeralReply, respondToInteraction } from "@/utils/interactionResponses";
import type { FamilyChildLabel } from "@/../generated/prisma";

const resolveLabel = (value: string | null): FamilyChildLabel | null => {
    if (!value) return null;
    const normalized = value.toLowerCase();
    if (normalized === "son") return "SON";
    if (normalized === "daughter") return "DAUGHTER";
    return "CHILD";
};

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
                .setName("forceadopt")
                .setDescription("Force an adoption link (superuser only).")
                .addUserOption((option) =>
                    option
                        .setName("user")
                        .setDescription("User to adopt.")
                        .setRequired(true)
                )
                .addStringOption((option) =>
                    option
                        .setName("label")
                        .setDescription("How to label the child in your tree.")
                        .addChoices(
                            { name: "Child", value: "child" },
                            { name: "Son", value: "son" },
                            { name: "Daughter", value: "daughter" }
                        )
                        .setRequired(false)
                )
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        if (!isSuperuser(interaction.user.id)) {
            await ensureEphemeralReply(interaction);
            return respondToInteraction(interaction, {
                content: "Only the superuser can force adoptions.",
            });
        }

        if (!(await ensureFamilyEnabled(interaction))) return;
        const target = interaction.options.getUser("user", true);
        const label = resolveLabel(
            interaction.options.getString("label", false)
        );
        return requestParentChildLink({
            interaction,
            target,
            relationType: "ADOPTED",
            label,
            forced: true,
        });
    }
}
