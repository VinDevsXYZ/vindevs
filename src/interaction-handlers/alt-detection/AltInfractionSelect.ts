import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { type StringSelectMenuInteraction } from "discord.js";
import { ContainerBuilder, TextDisplayBuilder } from "@discordjs/builders";
import Colours from "@utils/Colours";
import { Prisma } from "@utils/prisma";

export class SelectHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.SelectMenu,
        });
    }

    public override parse(interaction: StringSelectMenuInteraction) {
        if (!interaction.customId.startsWith("ALTLOG_INFRACTIONS:")) {
            return this.none();
        }

        if (!interaction.values?.length) return this.none();
        return this.some();
    }

    public async run(interaction: StringSelectMenuInteraction) {
        const selectedId = interaction.values[0];
        const user =
            interaction.client.users.cache.get(selectedId) ??
            (await interaction.client.users.fetch(selectedId).catch(() => null));
        const username = user?.username ?? "Unknown";

        const infractionCount = await Prisma.userInfraction.count({
            where: {
                infractionRecipientId: selectedId,
                infractionReversed: false,
            },
        });

        const accent =
            infractionCount === 0
                ? Colours.Green.Chartreuse
                : Colours.Orange.Gold;

        const container = new ContainerBuilder()
            .setAccentColor(accent)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        `### __Infractions for ${username}__`,
                        `\`${selectedId}\``,
                        `**${infractionCount} infraction${
                            infractionCount === 1 ? "" : "s"
                        }**`,
                    ].join("\n")
                )
            );

        await interaction.reply({
            components: [container],
            flags: ["IsComponentsV2", "Ephemeral"],
        });
    }
}
