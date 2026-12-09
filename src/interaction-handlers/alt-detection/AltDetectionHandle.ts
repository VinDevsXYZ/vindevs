import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { type ButtonInteraction } from "discord.js";
import { ContainerBuilder, TextDisplayBuilder } from "@discordjs/builders";
import Colours from "@utils/Colours";
import { Prisma } from "@utils/prisma";

const HANDLED_PREFIX = "ALTLOG_HANDLED:";
const DISMISS_PREFIX = "ALTLOG_DISMISS:";

type AltStatus = "handled" | "dismissed";

export class ButtonHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (
            interaction.customId.startsWith(HANDLED_PREFIX) ||
            interaction.customId.startsWith(DISMISS_PREFIX)
        ) {
            return this.some();
        }

        return this.none();
    }

    public async run(interaction: ButtonInteraction) {
        const isHandled = interaction.customId.startsWith(HANDLED_PREFIX);
        const targetId = interaction.customId.slice(
            isHandled ? HANDLED_PREFIX.length : DISMISS_PREFIX.length
        );
        if (!targetId) {
            await interaction.reply({
                content: "Missing target user for alt detection handling.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const status: AltStatus = isHandled ? "handled" : "dismissed";

        await Prisma.userProfile.upsert({
            where: { discordId: targetId },
            update: {
                altDetectionStatus: status,
                altDetectionHandledAt: new Date(),
                altDetectionHandledBy: interaction.user.id,
            },
            create: {
                discordId: targetId,
                altDetectionStatus: status,
                altDetectionHandledAt: new Date(),
                altDetectionHandledBy: interaction.user.id,
            },
        });

        const container = new ContainerBuilder()
            .setAccentColor(Colours.Green.Chartreuse)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        "### __Alt Detection Updated__",
                        `Target: \`${targetId}\``,
                        `Status: **${status === "handled" ? "Handled" : "Unhandled"}**`,
                    ].join("\n")
                )
            );

        await interaction.reply({
            components: [container],
            flags: ["IsComponentsV2", "Ephemeral"],
        });
    }
}
