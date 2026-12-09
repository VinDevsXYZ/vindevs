/* Configs */
import Colours from "@/utils/Colours";

/* Dependencies */
import {
    ButtonStyle,
    ChatInputCommandInteraction,
    ComponentType,
    EmbedBuilder,
} from "discord.js";
import { PaginatedMessage } from "@sapphire/discord.js-utilities";

/* Functions */
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { buildEvidenceLines } from "../../utils/evidence";
import { findPotentialAltAccounts } from "@/services/ProfileService/functions/AltsManager";
import { buildInfractionVisibility } from "@/utils/moderation/guildScope";

export const CheckInfractions = async (
    interaction: ChatInputCommandInteraction
) => {
    await interaction.deferReply({
        flags: ["Ephemeral"],
    });

    // Variables
    const selectedUser = interaction.options.getUser("user", true);

    // Fetch Profile
    const userProfile = await fetchProfile(selectedUser.id, {
        infractions: true,
    });
    // Unified cross-guild banner: show the user's infractions from the whole
    // network, honouring this guild's participation scope (a fully opted-out
    // "local" guild sees only its own; opted-out guilds' records stay private).
    const isVisible = await buildInfractionVisibility(interaction.guildId);
    const infractionsArray = userProfile.infractionsReceived.filter(
        (infraction) => isVisible(infraction.guildId)
    );

    const altResult = await findPotentialAltAccounts(
        selectedUser.id
    ).catch(() => null);
    const altSummary =
        altResult && altResult.matchDetails.length
            ? altResult.matchDetails
                  .slice(0, 4)
                  .map(
                      (match) =>
                          `- <@${match.suspectDiscordId}> (${match.riskLevel}, ${Math.round(match.confidenceScore)}%)`
                  )
                  .join("\n")
            : "No linked alts found.";

    // Length Check
    if (infractionsArray.length === 0) {
        return await interaction.editReply({
            content: "The selected user doesn't have any infractions.",
        });
    }

    // Sort Infractions Date
    infractionsArray.sort((a, b) => {
        const timestampA = Number(a.issuedTimestamp);
        const timestampB = Number(b.issuedTimestamp);
        return timestampB - timestampA;
    });

    // Pagination Config
    const paginationEmbed = new PaginatedMessage({
        template: new EmbedBuilder()
            .setAuthor({
                name: `${selectedUser.username}'s Infractions`,
                iconURL: selectedUser.displayAvatarURL(),
            })
            .setColor(Colours.Discord.Blurple)
            .setDescription(
                [
                    `User ID: ${selectedUser.id}`,
                    `Possible alts: ${altResult?.totalMatches ?? 0}`,
                    altSummary,
                ].join("\n")
            )
            .setFooter({
                text: `${infractionsArray.length} Infractions`,
            }),

        actions: [
            {
                customId: "PREVIOUS_PAGE",
                label: "Previous",
                style: ButtonStyle.Secondary,
                type: ComponentType.Button,
                run: ({ handler }) => {
                    if (handler.index > 0) {
                        handler.index--;
                    }
                },
            },
            {
                customId: "NEXT_PAGE",
                label: "Next",
                style: ButtonStyle.Secondary,
                type: ComponentType.Button,
                run: ({ handler }) => {
                    if (handler.index < handler.pages.length - 1) {
                        handler.index++;
                    }
                },
            },
        ],
    });
    const paginationItems = 5;

    // Create Pagination
    for (let i = 0; i < infractionsArray.length; i += paginationItems) {
        // Slice Infractions
        const currentPageInfractions = infractionsArray.slice(
            i,
            i + paginationItems
        );

        // Create Fields
        const embedFields = currentPageInfractions.map((infraction, index) => {
            // Timestamps
            const formattedStartTimestamp = Math.floor(
                Number(infraction.issuedTimestamp) / 1000
            );
            const formattedEndTimestamp = infraction.endTimestamp
                ? Math.floor(Number(infraction.endTimestamp) / 1000)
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

            const evidenceLines = buildEvidenceLines(infraction);
            const evidenceText =
                evidenceLines.length > 0
                    ? ["**Evidence**:", ...evidenceLines].join("\n")
                    : null;

            // Return Field
            return {
                name: [
                    `\`${infraction.infractionType}\``,
                    `\`${infraction.infractionId}\``,
                    infraction.infractionReversed
                        ? "**(REVERSED)**"
                        : infraction.endTimestamp &&
                          Date.now() > Number(infraction.endTimestamp)
                        ? "**(EXPIRED)**"
                        : null,
                ]
                    .filter(Boolean)
                    .join(" "),
                value: [
                    `**Reason**: ${
                        infraction.infractionReason ?? "`<No Reason Provided>`"
                    }`,
                    `**Moderator**: <@${infraction.infractionAuthorId}> (${infraction.infractionAuthorId})`,
                    formattedDates,
                    evidenceText,
                ]
                    .filter(Boolean)
                    .join("\n"),
                inline: false,
            };
        });

        paginationEmbed.addPageEmbed((embed) => embed.setFields(embedFields));
    }

    // Run Pagination
    paginationEmbed.run(interaction);
};
