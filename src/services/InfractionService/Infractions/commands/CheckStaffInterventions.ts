import Colours from "@/utils/Colours";
import {
    ButtonStyle,
    ChatInputCommandInteraction,
    ComponentType,
    EmbedBuilder,
} from "discord.js";
import { PaginatedMessage } from "@sapphire/discord.js-utilities";
import { Prisma } from "@/utils/prisma";
import { buildEvidenceLines } from "../../utils/evidence";

const ITEMS_PER_PAGE = 5;

export const CheckStaffInterventions = async (
    interaction: ChatInputCommandInteraction
) => {
    await interaction.deferReply({
        flags: ["Ephemeral"],
    });

    const selectedUser = interaction.options.getUser("user", true);

    const interventions = await Prisma.moderationIntervention.findMany({
        where: {
            subjectId: selectedUser.id,
            type: { in: ["COACHING", "COUNSELING"] },
        },
        orderBy: { createdAt: "desc" },
    });

    if (!interventions.length) {
        return interaction.editReply({
            content:
                "No counselings or coaching sessions are recorded for that user.",
        });
    }

    const pagination = new PaginatedMessage({
        template: new EmbedBuilder()
            .setColor(Colours.Discord.Blurple)
            .setTitle("Staff Interventions")
            .setDescription(
                [
                    `Subject: ${selectedUser.username} (${selectedUser.id})`,
                    "Only counseling and coaching entries are shown here.",
                ].join("\n")
            )
            .setFooter({
                text: `${interventions.length} entr${interventions.length === 1 ? "y" : "ies"}`,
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

    for (let i = 0; i < interventions.length; i += ITEMS_PER_PAGE) {
        const currentPage = interventions.slice(i, i + ITEMS_PER_PAGE);

        const fields = currentPage.map((record) => {
            const createdAt = Math.floor(record.createdAt.getTime() / 1000);
            const evidenceLines = buildEvidenceLines(record);
            const evidenceText =
                evidenceLines.length > 0
                    ? ["**Evidence**:", ...evidenceLines].join("\n")
                    : null;

            return {
                name: `\`${record.type}\`, ${record.id}`,
                value: [
                    `Filed By: <@${record.authorId}> (${record.authorId})`,
                    `Signed By: <@${record.managementSignerId}> (${record.managementSignerId})`,
                    `Created: <t:${createdAt}:F>`,
                    record.notifyUser
                        ? "User Notified: Yes (DM Sent)"
                        : "User Notified: No (Staff-only)",
                    `Reason: ${record.reason}`,
                    evidenceText,
                ]
                    .filter(Boolean)
                    .join("\n"),
                inline: false,
            };
        });

        pagination.addPageEmbed((embed) => embed.setFields(fields));
    }

    return pagination.run(interaction);
};
