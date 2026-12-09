/* Configs */
import Configuration from "@/Configuration";

// Dependencies
import { Command } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ComponentType,
    ContainerBuilder,
    SeparatorBuilder,
    TextDisplayBuilder,
} from "discord.js";
import type { UserInfraction } from "@/../generated/prisma";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import { withUnknownInteractionGuard } from "@/utils/interactionResponses";

/* Functions */
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { type Infraction } from "@/services/InfractionService/Infractions/Manager";

/* Type Emojis */
const TypeEmojis: Record<Infraction, string> = {
    BAN: "🔨",
    SOFTBAN: "🔨",
    KICK: "🥾",
    MUTE: "🔇",
    WARN: "⚠️",
};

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
                builder
                    .setName("myinfractions")
                    .setDescription("Check your infractions."),
            {
                includeWebsiteGuilds: true,
                additionalGuildIds: [Configuration.discordApp.servers.main],
            }
        );
    }

    /* Chat Input Run */
    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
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

        // Variables
        const selectedUser = interaction.user;

        // Fetch Profile
        const userProfile = await fetchProfile(selectedUser.id, {
            infractions: true,
        });
        const infractionsArray = userProfile.infractionsReceived;

        // Length Check
        if (infractionsArray.length === 0) {
            await withUnknownInteractionGuard(
                () =>
                    interaction.editReply({
                        components: [
                            new ContainerBuilder()
                                .setAccentColor(0x35d2a8)
                                .addTextDisplayComponents(
                                    new TextDisplayBuilder().setContent(
                                        [
                                            "## My Infractions",
                                            "No active or historical infractions were found on your profile.",
                                        ].join("\n")
                                    )
                                ),
                        ],
                        flags: ["IsComponentsV2"],
                    }),
                {
                    interactionId: interaction.id,
                    successStatus: "responded",
                    errorStatus: "expired",
                }
            );
            return;
        }

        // Sort Infractions Date
        infractionsArray.sort((a, b) => {
            const timestampA = Number(a.issuedTimestamp);
            const timestampB = Number(b.issuedTimestamp);
            return timestampB - timestampA;
        });

        const paginationItems = 5;
        const pages: UserInfraction[][] = [];
        for (let index = 0; index < infractionsArray.length; index += paginationItems) {
            pages.push(infractionsArray.slice(index, index + paginationItems));
        }

        const previousId = `MY_INFRACTIONS_PREV:${interaction.id}`;
        const nextId = `MY_INFRACTIONS_NEXT:${interaction.id}`;
        const renderPage = (pageIndex: number, disabled = false) => {
            const currentPageInfractions = pages[pageIndex] ?? [];
            const container = new ContainerBuilder()
                .setAccentColor(0x5865f2)
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        [
                            "## My Infractions",
                            `${infractionsArray.length} total record${
                                infractionsArray.length === 1 ? "" : "s"
                            } • Page ${pageIndex + 1}/${pages.length}`,
                        ].join("\n")
                    )
                );

            currentPageInfractions.forEach((infraction: UserInfraction) => {
                const formattedStartTimestamp = Math.floor(
                    Number(infraction.issuedTimestamp) / 1000
                );
                const formattedEndTimestamp = infraction.endTimestamp
                    ? Math.floor(Number(infraction.endTimestamp) / 1000)
                    : null;
                const selectedEmoji =
                    TypeEmojis[infraction.infractionType as Infraction];
                const state = infraction.infractionReversed
                    ? "Reversed"
                    : infraction.endTimestamp &&
                      Date.now() > Number(infraction.endTimestamp)
                    ? "Expired"
                    : "Active";

                container.addSeparatorComponents(new SeparatorBuilder());
                container.addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        [
                            `### ${selectedEmoji} ${infraction.infractionType} • ${state}`,
                            `Reference: \`${infraction.infractionId}\``,
                            `Reason: ${
                                infraction.infractionReason ??
                                "`No reason provided`"
                            }`,
                            `Issued: <t:${formattedStartTimestamp}>`,
                            formattedEndTimestamp
                                ? `Ends: <t:${formattedEndTimestamp}> (<t:${formattedEndTimestamp}:R>)`
                                : null,
                        ]
                            .filter(Boolean)
                            .join("\n")
                    )
                );
            });

            const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(previousId)
                    .setLabel("Previous")
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(disabled || pageIndex === 0),
                new ButtonBuilder()
                    .setCustomId(nextId)
                    .setLabel("Next page")
                    .setStyle(ButtonStyle.Primary)
                    .setDisabled(disabled || pageIndex >= pages.length - 1)
            );

            return {
                components: [container, row],
                flags: ["IsComponentsV2"] as const,
            };
        };

        let currentPage = 0;
        const response = await withUnknownInteractionGuard(
            () => interaction.editReply(renderPage(currentPage)),
            {
                interactionId: interaction.id,
                successStatus: "responded",
                errorStatus: "expired",
            }
        );

        if (!response || pages.length <= 1) return;

        const collector = response.createMessageComponentCollector({
            componentType: ComponentType.Button,
            time: 10 * 60 * 1000,
        });

        collector.on("collect", async (component) => {
            if (component.user.id !== interaction.user.id) {
                await component.reply({
                    content: "Only the requester can use these controls.",
                    flags: ["Ephemeral"],
                });
                return;
            }

            if (component.customId === previousId) {
                currentPage = Math.max(0, currentPage - 1);
            } else if (component.customId === nextId) {
                currentPage = Math.min(pages.length - 1, currentPage + 1);
            }

            await component.update(renderPage(currentPage));
        });

        collector.on("end", () => {
            void interaction.editReply(renderPage(currentPage, true)).catch(() => null);
        });
    }
}
