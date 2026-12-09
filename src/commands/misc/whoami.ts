import {
    DREAMERS_SECRET_GUILD_ID,
    buildWhoAmIPageContainer,
    fetchWhoAmIData,
    getDreamersCompanionConfig,
    isDreamersCompanionRuntimeEnabled,
} from "@/services/DreamersCompanionService";
import { markInteractionStatus } from "@/services/InteractionLogService";
import { withUnknownInteractionGuard } from "@/utils/interactionResponses";
import { registerGuildChatInputCommand } from "@/utils/registerGuildCommand";
import { ButtonPrompt } from "@/utils/ButtonPrompt";
import { Command } from "@sapphire/framework";
import {
    SlashCommandBuilder,
    type Message,
} from "discord.js";

export default class WhoAmICommand extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, { ...options });
    }

    public override async registerApplicationCommands(
        registry: Command.Registry
    ) {
        await registerGuildChatInputCommand(
            registry,
            (builder) =>
                (builder
                    .setName("whoami")
                    .setDescription(
                        "View your Dreamer's Companion journey pages."
                    ) as SlashCommandBuilder),
            {
                includeWebsiteGuilds: false,
                additionalGuildIds: [DREAMERS_SECRET_GUILD_ID],
            }
        );
    }

    public async chatInputRun(
        interaction: Command.ChatInputCommandInteraction
    ) {
        if (!interaction.guildId) {
            await interaction.reply({
                content: "This command can only be used inside a server.",
                flags: ["Ephemeral"],
            });
            return;
        }
        if (interaction.guildId !== DREAMERS_SECRET_GUILD_ID) return;

        if (!isDreamersCompanionRuntimeEnabled()) {
            await interaction.reply({
                content: "A Dreamer's Companion is offline right now.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const config = await getDreamersCompanionConfig(interaction.guildId);
        if (!config?.enabled) {
            await interaction.reply({
                content:
                    "A Dreamer's Companion is not enabled for this guild yet.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const deferred = await withUnknownInteractionGuard(
            () => interaction.deferReply({ flags: ["Ephemeral"] }),
            {
                interactionId: interaction.id,
                successStatus: "deferred",
                errorStatus: "expired",
            }
        );
        if (deferred === null) return;

        const pages = await fetchWhoAmIData(interaction.guildId, interaction.user.id);
        if (!pages.length) {
            await withUnknownInteractionGuard(
                () =>
                    interaction.editReply({
                        content: "No Dreamer's Companion activity found yet.",
                    }),
                {
                    interactionId: interaction.id,
                    successStatus: "responded",
                    errorStatus: "expired",
                }
            );
            return;
        }

        const prevId = `DREAMER_WHOAMI_PREV:${interaction.id}`;
        const nextId = `DREAMER_WHOAMI_NEXT:${interaction.id}`;

        let pageIndex = 0;
        const buildPage = (disableNav = false) => {
            const page = pages[pageIndex];
            return buildWhoAmIPageContainer({
                title: page.title,
                body: page.body,
                footer: `Page ${pageIndex + 1} of ${pages.length}`,
                prevId,
                nextId,
                disableNav,
                accentColor: page.accentColor,
                mediaItems: page.mediaItems,
            });
        };

        const initialReply = await withUnknownInteractionGuard(
            () =>
                interaction.editReply({
                    components: [buildPage()],
                    flags: ["IsComponentsV2"],
                }),
            {
                interactionId: interaction.id,
                successStatus: "responded",
                errorStatus: "expired",
            }
        );
        if (!initialReply) return;

        let pageMessage = initialReply as Message;

        while (true) {
            const response = await new ButtonPrompt({
                interactionMessage: pageMessage,
                expectedComponentIds: [prevId, nextId],
                expectedUserIds: [interaction.user.id],
                collectorTimeout: 120_000,
            }).AwaitPrompt();

            if (!response) break;
            await response.deferUpdate().catch(() => null);

            pageIndex =
                response.customId === nextId
                    ? (pageIndex + 1) % pages.length
                    : (pageIndex - 1 + pages.length) % pages.length;

            const updatedReply = await withUnknownInteractionGuard(
                () =>
                    interaction.editReply({
                        components: [buildPage()],
                        flags: ["IsComponentsV2"],
                    }),
                {
                    interactionId: interaction.id,
                    successStatus: "responded",
                    errorStatus: "expired",
                }
            );

            if (!updatedReply) break;
            pageMessage = updatedReply as Message;
        }

        await interaction
            .editReply({
                components: [buildPage(true)],
                flags: ["IsComponentsV2"],
            })
            .catch(() => null);

        await markInteractionStatus(interaction.id, "responded", {
            summary: "dreamers.whoami",
            guildId: interaction.guildId,
            userId: interaction.user.id,
            pages: pages.length,
        }).catch(() => null);
    }
}
