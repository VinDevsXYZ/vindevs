// Configs
import Colours from "@utils/Colours";
import Configuration from "@/Configuration";

// Dependencies
import { Command } from "@sapphire/framework";
import {
    GuildMember,
    PermissionFlagsBits,
    SlashCommandBuilder,
} from "discord.js";

// Functions
import formatNumber from "format-number";
import {
    fetchProfile,
    fetchRobloxUser,
} from "@/services/ProfileService/Profiles/Manager";
import {
    buildProfileCards,
    field,
} from "@/services/MessageService/Cards/buildProfileCards";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import { withUnknownInteractionGuard } from "@/utils/interactionResponses";
import { markInteractionStatus } from "@/services/InteractionLogService";

export default class extends Command {
    /* Constructor */
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, { ...options });
    }

    /* Register Command */
    public override async registerApplicationCommands(
        registry: Command.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                (builder
                    .setName("userinfo")
                    .setDescription("Check a Discord user's information.")
                    .addUserOption((opt) =>
                        opt
                            .setName("user")
                            .setDescription(
                                "The user to check information of."
                            )
                            .setRequired(false)
                    )
                    .addStringOption((opt) =>
                        opt
                            .setName("sensitive")
                            .setDescription(
                                "[ADMINS] Whether or not to show sensitive data."
                            )
                            .addChoices(
                                {
                                    name: "true",
                                    value: "true",
                                },
                                {
                                    name: "false",
                                    value: "false",
                                }
                            )
                            .setRequired(false)
                    ) as SlashCommandBuilder),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [
                    Configuration.discordApp.servers.main,
                ],
            }
        );
    }

    /* Chat Input Run */
    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        // Sensitive Check
        const isSensitive = interaction.options.getString("sensitive", false);
        if (!isSensitive || isSensitive === "false") {
            const deferred = await withUnknownInteractionGuard(
                () => interaction.deferReply(),
                {
                    interactionId: interaction.id,
                    successStatus: "deferred",
                    errorStatus: "expired",
                }
            );
            if (deferred === null) return;
        } else {
            const guildMember = interaction.member as GuildMember;
            const hasRole = guildMember.permissions.has(
                PermissionFlagsBits.Administrator
            );

            if (hasRole) {
                const deferred = await withUnknownInteractionGuard(
                    () =>
                        interaction.deferReply({
                            flags: ["Ephemeral"],
                        }),
                    {
                        interactionId: interaction.id,
                        successStatus: "deferred",
                        errorStatus: "expired",
                    }
                );
                if (deferred === null) return;
            } else {
                await withUnknownInteractionGuard(
                    () =>
                        interaction.reply({
                            content:
                                "You lack the required permissions to use sensitive mode.",
                            ephemeral: true,
                        }),
                    {
                        interactionId: interaction.id,
                        successStatus: "responded",
                        errorStatus: "expired",
                    }
                );
                return;
            }
        }

        // Variables
        const selectedUser =
            interaction.options.getUser("user", false) ?? interaction.user;
        const getProfile = await fetchProfile(selectedUser.id, {
            vouches: true,
        });
        const getRobloxProfile = getProfile.robloxId
            ? await fetchRobloxUser(getProfile.robloxId)
            : null;
        const numberFormatter = formatNumber();

        // Body Fields
        const vinTokens =
            (getProfile as { vinTokensBalance?: number }).vinTokensBalance ??
            getProfile.vinylsBalance ??
            0;
        const vinyls = getProfile.vinylsBalance ?? 0;

        const bodyFields = [
            field(
                "Roblox Account",
                getRobloxProfile
                    ? `[${getRobloxProfile.name} (${getRobloxProfile.id})](https://www.roblox.com/users/${getRobloxProfile.id}/profile)`
                    : "`<No Account Linked>`"
            ),
            field(
                "Discord Account",
                `[${selectedUser.username} (${selectedUser.id})](https://discord.com/users/${selectedUser.id})`
            ),
            field(
                "Currency",
                [
                    `${numberFormatter(vinTokens)} VinTokens`,
                    `${numberFormatter(vinyls)} Vinyls`,
                ].join("\n")
            ),
            field(
                "Reputation",
                `${getProfile.vouchesReceived.length} Vouches`
            ),
        ];

        // Sensitive Fields
        if (isSensitive === "true") {
            const formattedAccounts = await Promise.all(
                getProfile.previousRobloxIds.map(async (r) => {
                    const robloxProfile = await fetchRobloxUser(r);
                    if (!robloxProfile) return r;

                    return `~ [${robloxProfile.name} (${robloxProfile.id})](https://www.roblox.com/users/${robloxProfile.id}/profile)`;
                })
            );
            const formattedIPs = getProfile.previousIpAddresses.map(
                (i) => `~ [${i}](https://whatismyipaddress.com/ip/${i})`
            );

            bodyFields.push(
                field(
                    "IP Address",
                    getProfile.ipAddress
                        ? `~ [${getProfile.ipAddress}](https://whatismyipaddress.com/ip/${getProfile.ipAddress})`
                        : "`<No IP Address>`"
                ),
                field(
                    "Previous IPs",
                    formattedIPs.length > 0
                        ? formattedIPs.join("\n")
                        : "`<No Previous IPs>`"
                ),
                field(
                    "Previous Roblox Accounts",
                    formattedAccounts.length > 0
                        ? formattedAccounts.join("\n")
                        : "`<No Previous Accounts>`"
                )
            );
        }

        // Build Cards
        const cards = buildProfileCards({
            accentColor: Colours.Discord.Blurple,
            title: "User Information",
            thumbnailUrl: selectedUser.displayAvatarURL(),
            thumbnailDescription: "User Profile",
            body: bodyFields,
        });

        // Return Cards
        const replyResult = await withUnknownInteractionGuard(
            () =>
                interaction.editReply({
                    components: cards,
                    flags: ["IsComponentsV2"],
                }),
            {
                interactionId: interaction.id,
                successStatus: "responded",
                errorStatus: "expired",
            }
        );

        const snapshot = {
            summary: "userinfo.result",
            targetUser: {
                id: selectedUser.id,
                username: selectedUser.username,
                discriminator: selectedUser.discriminator,
            },
            profile: {
                robloxId: getProfile.robloxId ?? null,
                vinTokensBalance:
                    (getProfile as { vinTokensBalance?: number }).vinTokensBalance ??
                    null,
                vinylsBalance: getProfile.vinylsBalance,
                vouchesReceived: getProfile.vouchesReceived.length,
                previousRobloxIds: getProfile.previousRobloxIds,
                previousIpAddresses: getProfile.previousIpAddresses,
            },
            robloxProfile: getRobloxProfile
                ? {
                      id: getRobloxProfile.id,
                      name: getRobloxProfile.name,
                      avatarUrl: getRobloxProfile.id
                          ? `https://www.roblox.com/headshot-thumbnail/image?userId=${getRobloxProfile.id}&width=420&height=420&format=png`
                          : null,
                  }
                : null,
        };

        const derivedStatus = replyResult === null ? "expired" : "responded";
        await markInteractionStatus(interaction.id, derivedStatus, snapshot);
    }
}
