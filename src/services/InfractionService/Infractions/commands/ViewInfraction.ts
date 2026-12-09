/* Configs */
import Colours from "@/utils/Colours";

/* Dependencies */
import { ChatInputCommandInteraction, EmbedBuilder } from "discord.js";

/* Functions */
import { FetchInfraction } from "../modules/FetchInfraction";
import { buildEvidenceLines } from "../../utils/evidence";
import { buildInfractionVisibility } from "@/utils/moderation/guildScope";

export const ViewInfraction = async (
    interaction: ChatInputCommandInteraction
) => {
    await interaction.deferReply({
        flags: ["Ephemeral"],
    });

    // Variables
    const selectedInfraction = interaction.options.getString("id", true);
    const getInfraction = await FetchInfraction(selectedInfraction);

    // Existence + unified-scope visibility. An opted-out ("local") guild only
    // sees its own; records from opted-out guilds stay private everywhere else.
    const isVisible = await buildInfractionVisibility(interaction.guildId);
    if (!getInfraction || !isVisible(getInfraction.guildId)) {
        return await interaction.editReply({
            content: "The specific infraction doesn't exist.",
        });
    }

    // Fetch User
    let infractionUser = interaction.client.users.cache.get(
        getInfraction.infractionRecipientId
    );
    if (!infractionUser) {
        const tempUser = await interaction.client.users.fetch(
            getInfraction.infractionRecipientId
        );
        if (tempUser) {
            infractionUser = tempUser;
        } else {
            return await interaction.editReply({
                content: "Failed to find the specific Discord user.",
            });
        }
    }

    // Format Timestamps
    const formattedStartTimestamp = Math.floor(
        Number(getInfraction.issuedTimestamp) / 1000
    );
    const formattedEndTimestamp = getInfraction.endTimestamp
        ? Math.floor(Number(getInfraction.endTimestamp) / 1000)
        : null;

    // Formatted Dates
    const formattedDates = [
        `**Date Issued**: <t:${formattedStartTimestamp}>`,
        formattedEndTimestamp
            ? `- <t:${formattedEndTimestamp}> (<t:${formattedEndTimestamp}:R>)`
            : null,
    ]
        .filter(Boolean)
        .join(" ");

    const evidenceLines = buildEvidenceLines(getInfraction);
    const evidenceText =
        evidenceLines.length > 0
            ? ["**Evidence**:", ...evidenceLines].join("\n")
            : null;

    // Create Embed
    const viewEmbed = new EmbedBuilder()
        .setAuthor({
            name: infractionUser.username,
            iconURL: infractionUser.displayAvatarURL(),
        })
        .setColor(Colours.Discord.Blurple)
        .addFields({
            name: [
                `\`${getInfraction.infractionType}\``,
                `\`${getInfraction.infractionId}\``,
                getInfraction.infractionReversed
                    ? "**(REVERSED)**"
                    : getInfraction.endTimestamp &&
                      Date.now() > Number(getInfraction.endTimestamp)
                    ? "**(EXPIRED)**"
                    : null,
            ]
                .filter(Boolean)
                .join(" "),
            value: [
                `**Reason**: ${
                    getInfraction.infractionReason ?? "`<No Reason Provided>`"
                }`,
                `**Moderator**: <@${getInfraction.infractionAuthorId}> (${getInfraction.infractionAuthorId})`,
                formattedDates,
                evidenceText,
            ]
                .filter(Boolean)
                .join("\n"),
            inline: false,
        });

    // Return Infraction
    return await interaction.editReply({
        embeds: [viewEmbed],
    });
};
