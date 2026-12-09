import { Command } from "@sapphire/framework";
import { AttachmentBuilder, EmbedBuilder } from "discord.js";
import Colours from "@utils/Colours";
import { ensureFamilyEnabled } from "@/services/FamilyService/commandHelpers";
import { renderFamilyTreeImage } from "@/services/FamilyService/treeImage";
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
                .setName("tree")
                .setDescription("Show immediate family links.")
                .addUserOption((option) =>
                    option
                        .setName("user")
                        .setDescription("User to inspect (defaults to you).")
                        .setRequired(false)
                )
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        if (!(await ensureFamilyEnabled(interaction))) return;
        const target = interaction.options.getUser("user", false) ?? interaction.user;
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;
        const image = await renderFamilyTreeImage({
            userId: target.id,
            mode: "summary",
            titleOverride: `Family Tree - ${target.username}`,
        });
        if (!image) {
            return respondToInteraction(interaction, {
                content: `${target.username} has no family links recorded yet.`,
            });
        }

        const attachmentName = `family-tree-${target.id}.png`;
        const attachment = new AttachmentBuilder(image.buffer, {
            name: attachmentName,
        });
        const embed = new EmbedBuilder()
            .setColor(Colours.Violet.Electric_Indigo)
            .setTitle(`Family Tree - ${target.username}`)
            .setImage(`attachment://${attachmentName}`);

        return respondToInteraction(interaction, {
            embeds: [embed],
            files: [attachment],
            allowedMentions: { users: [] },
        });
    }
}
