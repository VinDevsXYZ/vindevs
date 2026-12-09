// Configs
import Colours from "@utils/Colours";
import { resolveGuildChannelId } from "@/services/GuildService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";

// Dependencies
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ModalSubmitInteraction,
    EmbedBuilder,
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
} from "discord.js";

// Functions
import formatNumber from "format-number";
import nodecache from "node-cache";

// Rate Limit
const rateLimit = new nodecache({ stdTTL: 7200 }); // 2 Hours

export class ModalHandler extends InteractionHandler {
    // Create Constructor
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    // Interaction ID Check
    public override parse(interaction: ModalSubmitInteraction) {
        if (interaction.customId !== "PARTNERSHIP_APPLY") {
            return this.none();
        }

        return this.some();
    }

    // Interaction Run
    public async run(interaction: ModalSubmitInteraction) {
        await interaction.deferReply({
            flags: "Ephemeral",
        });

        // Check Limit
        if (rateLimit.has(interaction.user.id)) {
            const ttl = Math.floor(
                rateLimit.getTtl(interaction.user.id)! / 1000
            );
            return await interaction.editReply({
                content: `You have submitted an application too recently. You can apply again at <t:${ttl}:t> (<t:${ttl}:R>).`,
            });
        }

        // Variables
        const discordInvite =
            interaction.fields.getTextInputValue("invite");
        const serverDescription =
            interaction.fields.getTextInputValue("description");
        const additionalInformationRaw =
            interaction.fields.getTextInputValue("information");
        const additionalInformation =
            additionalInformationRaw.length > 0
                ? additionalInformationRaw
                : null;

        // Valid URL Check
        const numberFormatter = formatNumber();
        let discordInviteObject;

        try {
            discordInviteObject = await interaction.client.fetchInvite(
                discordInvite
            );
        } catch (e) {
            discordInviteObject = null;
        }

        // Regex Check
        if (!discordInviteObject || !discordInviteObject.guild) {
            return await interaction.editReply(
                "Your provided Discord Invite is invalid."
            );
        }

        // Membercount Check
        const memberCount = discordInviteObject.memberCount ?? 0;
        if (memberCount < 1000) {
            return await interaction.editReply(
                "Your server does not meet the minimum requirement for a partnership."
            );
        }

        // Create Embeds
        const partnershipEmbed = new EmbedBuilder()
            .setTitle(null)
            .setColor(Colours.Blue.Azure)
            .setAuthor({
                name: discordInviteObject.guild.name,
                iconURL:
                    discordInviteObject.guild.iconURL() ??
                    "https://cdn.discordapp.com/embed/avatars/0.png",
            })
            .addFields(
                {
                    name: "Invite URL",
                    value: discordInviteObject.url,
                    inline: true,
                },
                {
                    name: "Server Name",
                    value: discordInviteObject.guild.name,
                    inline: true,
                },
                {
                    name: "Server ID",
                    value: discordInviteObject.guild.id,
                    inline: true,
                },
                {
                    name: "Member Count",
                    value: numberFormatter(memberCount),
                    inline: true,
                },
                {
                    name: "Is Partnered",
                    value: discordInviteObject.guild.partnered ? "Yes" : "No",
                    inline: true,
                },
                {
                    name: "Is Verified",
                    value: discordInviteObject.guild.verified ? "Yes" : "No",
                    inline: true,
                },
                {
                    name: "Server Description",
                    value: serverDescription,
                },
                {
                    name: "Additional Information",
                    value:
                        additionalInformation ??
                        `\`<No Information Provided>\``,
                },
                {
                    name: "Ticket Author",
                    value: `${interaction.user} (${interaction.user.id})`,
                }
            )
            .setFooter({
                text: `${interaction.user.username} (${interaction.user.id})`,
                iconURL: interaction.user.displayAvatarURL({
                    extension: "gif",
                }),
            });

        const splashUrl = discordInviteObject.guild.splashURL({
            size: 1024,
        });
        if (splashUrl) {
            partnershipEmbed.setImage(splashUrl);
        }

        // Create Components
        const deleteButton = new ButtonBuilder()
            .setCustomId("PARTNERSHIP_DELETE")
            .setLabel("Delete")
            .setEmoji("🗑️")
            .setStyle(ButtonStyle.Primary);
        const inviteButton = new ButtonBuilder()
            .setLabel("Server Invite")
            .setURL(discordInvite)
            .setStyle(ButtonStyle.Link);

        const componentsRowTop =
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                inviteButton,
                deleteButton
            );

        // Send Partnership Message (central staff server first)
        const central = await sendStaffLog(
            "partnerships",
            {
                embeds: [partnershipEmbed],
                components: [componentsRowTop],
            },
            {
                sourceGuildId: interaction.guildId,
                sourceChannelId: interaction.channelId,
            }
        );

        if (!central.delivered) {
            // Legacy per-guild partnership channel
            const partnershipChannelId = await resolveGuildChannelId(
                interaction.guildId,
                "partnershipApplications"
            );

            if (!partnershipChannelId) {
                return await interaction.editReply(
                    "The partnership application channel has not been configured."
                );
            }

            const partnershipChannel =
                interaction.client.channels.cache.get(partnershipChannelId) ??
                (await interaction.client.channels
                    .fetch(partnershipChannelId)
                    .catch(() => null));

            if (!partnershipChannel || !partnershipChannel.isSendable()) {
                return await interaction.editReply(
                    "Unable to send your application because the configured channel is unavailable."
                );
            }

            // Set Rate Limit
            rateLimit.set(interaction.user.id, true);

            await partnershipChannel.send({
                embeds: [partnershipEmbed],
                components: [componentsRowTop],
            });

            // Return Confirmation
            return await interaction.editReply(
                "Successfully sent your Partnership Application!"
            );
        }

        // Set Rate Limit
        rateLimit.set(interaction.user.id, true);

        // Return Confirmation
        return await interaction.editReply(
            "Successfully sent your Partnership Application!"
        );
    }
}
