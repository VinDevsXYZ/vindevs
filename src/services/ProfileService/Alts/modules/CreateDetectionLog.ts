/* Configs */
import Colours from "@utils/Colours";
import Configuration from "@/Configuration";
import { resolveGuildChannelId } from "@/services/GuildService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";

/* Dependencies */
import { container } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ButtonBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    type MessageActionRowComponentBuilder,
} from "@discordjs/builders";
import { ButtonStyle } from "discord.js";

/* Functions */
import { FindAltAccounts, type AltMatch } from "./FindAltAccounts";
import { fetchProfile, fetchRobloxUser } from "../../Profiles/Manager";
import {
    buildHeaderCard,
    buildBodyCard,
    buildControlsCard,
    field,
} from "@/services/MessageService/Cards/buildProfileCards";
import { Prisma } from "@utils/prisma";

const chunkLines = (lines: string[], maxLength: number) => {
    const chunks: string[] = [];
    let buffer = "";
    lines.forEach((line) => {
        const next = buffer ? `${buffer}\n${line}` : line;
        if (next.length > maxLength) {
            if (buffer) {
                chunks.push(buffer);
            }
            buffer = line;
        } else {
            buffer = next;
        }
    });
    if (buffer) {
        chunks.push(buffer);
    }
    return chunks;
};

const buildAltLines = (
    matches: AltMatch[],
    userMap: Map<string, string>,
    infractionCounts: Map<string, number>,
    label: string,
    emptyFallback: string
) => {
    const lines: string[] = [`**${label}**`];
    if (!matches.length) {
        lines.push(`*${emptyFallback}*`);
        return lines;
    }

    matches.forEach((match) => {
        const username = userMap.get(match.discordId) ?? "Unknown";
        const infractions = infractionCounts.get(match.discordId) ?? 0;
        const infractionLabel = `${infractions} infraction${
            infractions === 1 ? "" : "s"
        }`;
        const robloxHint = match.robloxMatches.length
            ? ` - Roblox ID match: ${match.robloxMatches.join(", ")}`
            : "";
        const ipHint = match.ipMatches.length
            ? ` - IP match count: ${match.ipMatches.length}`
            : "";
        const line = `**${username}** (\`${match.discordId}\`), ${infractionLabel}${robloxHint}${ipHint}`;
        lines.push(line);
    });

    return lines;
};

const getInfractionCounts = async (userIds: string[]) => {
    const counts = new Map<string, number>();
    if (!userIds.length) return counts;

    const entries = await Prisma.userInfraction.findMany({
        where: {
            infractionRecipientId: { in: userIds },
            infractionReversed: false,
        },
        select: {
            infractionRecipientId: true,
        },
    });

    for (const entry of entries) {
        const key = entry.infractionRecipientId;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return counts;
};

/**
 * Will verify a user has alts and send a detection log.
 * @param {string} discord_id The ID of the Discord user.
 */
export const CreateDetectionLog = async (
    discord_id: string,
    guildId?: string
) => {
    try {
        const Client = container.client;

        const targetProfile = await fetchProfile(discord_id);
        if (targetProfile.altDetectionStatus) {
            return null;
        }

        const altAccounts = await FindAltAccounts(discord_id);
        if (altAccounts.totalMatches === 0) {
            return null;
        }

        const allAltIds = Array.from(
            new Set([
                ...altAccounts.definiteAlts.map((alt) => alt.discordId),
                ...altAccounts.possibleAlts.map((alt) => alt.discordId),
            ])
        );

        const userIds = Array.from(new Set([discord_id, ...allAltIds]));
        const infractionCounts = await getInfractionCounts(userIds);

        const userMap = new Map<string, string>();
        for (const id of userIds) {
            const cached = Client.users.cache.get(id);
            if (cached) {
                userMap.set(id, cached.username);
                continue;
            }
            try {
                const fetched = await Client.users.fetch(id);
                if (fetched) userMap.set(id, fetched.username);
            } catch (error) {
                userMap.set(id, "Unknown");
            }
        }

        let targetUser = Client.users.cache.get(discord_id) ?? null;
        if (!targetUser) {
            try {
                targetUser = await Client.users.fetch(discord_id);
            } catch {
                return null;
            }
        }

        const robloxProfile = await fetchRobloxUser(targetProfile.robloxId);

        const accountFields = [
            field(
                "Roblox Account",
                robloxProfile
                    ? `${robloxProfile.name} (${robloxProfile.id})`
                    : "`<No Account Linked>`"
            ),
            field(
                "Discord Account",
                `${targetUser.username} (${targetUser.id})`
            ),
        ];

        const definiteLines = buildAltLines(
            altAccounts.definiteAlts,
            userMap,
            infractionCounts,
            "Definite Alts (By Roblox ID matching)",
            "No Roblox ID matches detected."
        );
        const possibleLines = buildAltLines(
            altAccounts.possibleAlts,
            userMap,
            infractionCounts,
            "Possible Alts (By IP)",
            "No IP matches detected."
        );

        const combinedLines = [...definiteLines, "", ...possibleLines].filter(
            (line) => line !== ""
        );
        const chunks = chunkLines(combinedLines, 3500);

        const selectOptions = userIds.slice(0, 25).map((id) => {
            const username = userMap.get(id) ?? "Unknown";
            const infractions = infractionCounts.get(id) ?? 0;
            return new StringSelectMenuOptionBuilder()
                .setLabel(username)
                .setValue(id)
                .setDescription(
                    `${infractions} infraction${infractions === 1 ? "" : "s"}`
                );
        });

        const selectMenu = new StringSelectMenuBuilder()
            .setCustomId(`ALTLOG_INFRACTIONS:${discord_id}`)
            .setPlaceholder("Check infractions")
            .addOptions(selectOptions);

        const selectRow =
            new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
                selectMenu
            ) as ActionRowBuilder<MessageActionRowComponentBuilder>;

        const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(`ALTLOG_HANDLED:${discord_id}`)
                .setLabel("Marked as handled")
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(`ALTLOG_DISMISS:${discord_id}`)
                .setLabel("Unhandled")
                .setStyle(ButtonStyle.Secondary)
        ) as ActionRowBuilder<MessageActionRowComponentBuilder>;

        const accentColor = Colours.Red.Candy_Apple;

        const buildCards = (content: string, isFirst: boolean) => {
            const cards = [
                buildHeaderCard({
                    accentColor,
                    title: isFirst
                        ? "Alt Accounts Detected"
                        : "Alt Accounts Continued",
                    thumbnailUrl: isFirst
                        ? targetUser.displayAvatarURL()
                        : undefined,
                    thumbnailDescription: "User Profile",
                }),
                buildBodyCard({
                    accentColor,
                    body: isFirst ? [...accountFields, content] : [content],
                }),
            ];
            if (isFirst) {
                cards.push(
                    buildControlsCard({
                        accentColor,
                        rows: [selectRow, actionRow],
                    })
                );
            }
            return cards;
        };

        // Central-first: the ALTLOG_* controls resolve everything from the
        // customId and the database, so they keep working from the staff
        // server.
        const sourceGuildId =
            guildId ?? Configuration.discordApp.servers.main ?? null;
        let centralDelivered = false;
        for (let i = 0; i < chunks.length; i += 1) {
            const central = await sendStaffLog(
                "altDetection",
                {
                    components: buildCards(chunks[i], i === 0),
                    flags: ["IsComponentsV2"],
                },
                { sourceGuildId }
            );
            if (i === 0) {
                if (!central.delivered) break;
                centralDelivered = true;
            } else if (!central.delivered) {
                console.error(
                    "Failed to deliver alt detection continuation to the staff server:",
                    central.error ?? central.reason
                );
            }
        }
        if (centralDelivered) {
            return null;
        }

        const detectionChannelId = await resolveGuildChannelId(
            guildId ?? Configuration.discordApp.servers.main,
            "altDetection"
        );

        if (!detectionChannelId) {
            console.warn("Alt detection channel is not configured.");
            return null;
        }

        let detectionChannel = Client.channels.cache.get(detectionChannelId);
        if (!detectionChannel) {
            const fetched = await Client.channels.fetch(detectionChannelId);
            if (fetched) {
                detectionChannel = fetched;
            } else {
                return null;
            }
        }
        if (!detectionChannel.isSendable()) {
            return null;
        }
        const guild =
            "guild" in detectionChannel ? detectionChannel.guild ?? null : null;
        const botMember = guild?.members?.me ?? null;
        if (
            botMember &&
            "permissionsFor" in detectionChannel &&
            typeof detectionChannel.permissionsFor === "function" &&
            !detectionChannel
                .permissionsFor(botMember)
                ?.has(["ViewChannel", "SendMessages"])
        ) {
            return null;
        }

        for (let i = 0; i < chunks.length; i += 1) {
            await detectionChannel.send({
                components: buildCards(chunks[i], i === 0),
                flags: ["IsComponentsV2"],
            });
        }

        return null;
    } catch (e) {
        console.error("Failed to create detection log: ", e);
        return null;
    }
};
