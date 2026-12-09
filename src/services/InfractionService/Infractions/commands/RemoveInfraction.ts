/* Configs */
import Colours from "@/utils/Colours";

/* Dependencies */
import { Prisma } from "@/utils/prisma";
import {
    ChatInputCommandInteraction,
    EmbedBuilder,
    GuildMember,
    PermissionFlagsBits,
} from "discord.js";

/* Functions */
import { FetchInfraction } from "../modules/FetchInfraction";
import { SendModlog } from "../modules/SendModlog";
import { type Infraction } from "../types";
import { Modlog } from "../../Generators/containers/ModerationLog";
import { UnbanUser } from "../../Bans/Manager";
import { ClearScheduledMute } from "../../Mutes/Manager";
import { buildInfractionVisibility } from "@/utils/moderation/guildScope";

/* Type Emojis */
const TypeEmojis: Record<Infraction, string> = {
    BAN: "🔨",
    SOFTBAN: "🔨",
    KICK: "🥾",
    MUTE: "🔇",
    WARN: "⚠️",
};

export const RemoveInfraction = async (
    interaction: ChatInputCommandInteraction
) => {
    await interaction.deferReply({ flags: ["Ephemeral"] });

    // Variables
    const selectedInfraction = interaction.options.getString("id", true);
    const selectedReason = interaction.options.getString("reason", false);
    const getInfraction = await FetchInfraction(selectedInfraction);

    // Existence + unified-scope visibility. A moderator can act on any infraction
    // visible in their guild's banner; a fully opted-out ("local") guild is limited
    // to its own, and opted-out guilds' records stay private elsewhere.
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

    // Permission check, mirror the command's own default gate rather than a
    // hardcoded role name (customer guilds do not have a role literally named
    // "Moderator", which previously locked their staff out entirely).
    const guildMember = interaction.member as GuildMember;
    if (!guildMember?.permissions.has(PermissionFlagsBits.ManageMessages)) {
        return await interaction.editReply(
            "You need the **Manage Messages** permission to remove infractions."
        );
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

    // Type Emoji
    const selectedEmoji =
        TypeEmojis[getInfraction.infractionType as Infraction];

    // Create Embed
    const viewEmbed = new EmbedBuilder()
        .setAuthor({
            name: infractionUser.username,
            iconURL: infractionUser.displayAvatarURL(),
        })
        .setColor(Colours.Discord.Blurple)
        .addFields({
            name: [
                `\`${selectedEmoji} ${getInfraction.infractionType}\``,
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
            ].join("\n"),
            inline: false,
        });

    const NewModlog = await new Modlog(getInfraction.infractionId, {
        infractionRemoved: {
            hasRemoved: true,
            removalReason: selectedReason ?? undefined,
        },
    }).Build();

    // Reverse any still-active enforcement tied to this infraction FIRST, so
    // removing the record never leaves the user banned/muted with an orphaned
    // ActiveBan/ActiveMute row and a scheduled timer pointing at a deleted record.
    const infractionType = getInfraction.infractionType as Infraction;
    try {
        if (infractionType === "BAN" || infractionType === "SOFTBAN") {
            // Lifts the Discord ban in the owning guild, deletes the ActiveBan
            // row, and clears the scheduled unban timer.
            await UnbanUser(getInfraction.infractionRecipientId, {
                infractionId: getInfraction.infractionId,
                guildId: getInfraction.guildId,
            });
        } else if (infractionType === "MUTE") {
            const muteGuild =
                (getInfraction.guildId
                    ? interaction.client.guilds.cache.get(getInfraction.guildId)
                    : null) ??
                interaction.guild ??
                null;
            if (muteGuild) {
                const member = await muteGuild.members
                    .fetch(getInfraction.infractionRecipientId)
                    .catch(() => null);
                if (member?.isCommunicationDisabled()) {
                    await member
                        .timeout(null, "Infraction removed")
                        .catch(() => null);
                }
            }
            await Prisma.activeMute
                .deleteMany({
                    where: { infractionId: getInfraction.infractionId },
                })
                .catch(() => null);
            ClearScheduledMute(getInfraction.infractionId);
        }
    } catch (reversalError) {
        console.error(
            "Failed to reverse enforcement while removing infraction:",
            reversalError
        );
    }

    // Remove Infraction
    try {
        await Prisma.userInfraction.delete({
            where: {
                infractionId: getInfraction.infractionId,
            },
        });

        if (NewModlog) {
            await SendModlog(NewModlog, interaction.guildId ?? null);
        }
    } catch (e) {
        return await interaction.editReply("Failed to remove infraction.");
    }

    // Return Infraction
    return await interaction.editReply({
        content: [
            `**Successfully removed infraction**:`,
            selectedReason ?? "`<No Reason Provided>`",
        ].join("\n"),
        embeds: [viewEmbed],
    });
};
