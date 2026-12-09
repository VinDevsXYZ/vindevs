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
                .setName("fulltree")
                .setDescription("Show the full family tree (blood + adoptive).")
                .addUserOption((option) =>
                    option
                        .setName("user")
                        .setDescription("User to inspect (defaults to you).")
                        .setRequired(false)
                )
                .addIntegerOption((option) =>
                    option
                        .setName("depth")
                        .setDescription("How many generations to show (1-6).")
                        .setMinValue(1)
                        .setMaxValue(6)
                        .setRequired(false)
                )
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        if (!(await ensureFamilyEnabled(interaction))) return;
        const target = interaction.options.getUser("user", false) ?? interaction.user;
        const depth = interaction.options.getInteger("depth", false) ?? 3;
        const acknowledged = await ensureEphemeralReply(interaction);
        if (!acknowledged) return;

        const image = await renderFamilyTreeImage({
            userId: target.id,
            mode: "full",
            depth,
            titleOverride: `Full Family Tree - ${target.username}`,
        });

        if (!image) {
            return respondToInteraction(interaction, {
                content: `${target.username} has no family links recorded.`,
            });
        }

        const attachmentName = `fulltree-${target.id}.png`;
        const attachment = new AttachmentBuilder(image.buffer, {
            name: attachmentName,
        });
        const embed = new EmbedBuilder()
            .setColor(Colours.Orange.Gold)
            .setTitle(`Full Family Tree - ${target.username}`)
            .setImage(`attachment://${attachmentName}`);

        return respondToInteraction(interaction, {
            embeds: [embed],
            files: [attachment],
            allowedMentions: { users: [] },
        });
    }
}
