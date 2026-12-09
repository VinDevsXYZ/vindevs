import { Command } from "@sapphire/framework";
import type { ApplicationCommandRegistry } from "@sapphire/framework";
import {
    ActionRowBuilder,
    ApplicationCommandType,
    ButtonBuilder,
    ButtonStyle,
    PermissionFlagsBits,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    UserContextMenuCommandInteraction,
} from "discord.js";
import { Prisma } from "@utils/prisma";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { getSkillRoleLabel } from "@/services/SkillRoleService";

const buildStatusLine = (label: string, value: string) =>
    `• ${label}: ${value}`;

export default class extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, {
            ...options,
            name: "Revoke Access",
        });
    }

    public override registerApplicationCommands(
        registry: ApplicationCommandRegistry
    ) {
        registry.registerContextMenuCommand((builder) =>
            builder
                .setName("Revoke Access")
                .setType(ApplicationCommandType.User)
                .setDMPermission(false)
                .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        );
    }

    public override async contextMenuRun(
        interaction: UserContextMenuCommandInteraction
    ) {
        if (!interaction.inGuild()) {
            return interaction.reply({
                content: "This command can only be used inside a guild.",
                ephemeral: true,
            });
        }

        if (!canManageVinDevsStaff(interaction.user.id)) {
            return interaction.reply({
                content: "Only superusers can revoke access.",
                ephemeral: true,
            });
        }

        const targetUser = interaction.targetUser;
        if (!targetUser) {
            return interaction.reply({
                content: "Unable to resolve the selected user.",
                ephemeral: true,
            });
        }

        if (canManageVinDevsStaff(targetUser.id)) {
            return interaction.reply({
                content: "Superuser roles cannot be revoked.",
                ephemeral: true,
            });
        }

        const [sellerLicense, skillApps] = await Promise.all([
            Prisma.assetSellerLicense
                .findUnique({
                    where: { sellerId: targetUser.id },
                    select: {
                        status: true,
                        tier: true,
                        updatedAt: true,
                    },
                })
                .catch(() => null),
            Prisma.skillApplication
                .findMany({
                    where: {
                        applicantId: targetUser.id,
                        status: "Approved",
                    },
                    orderBy: { updatedAt: "desc" },
                    take: 25,
                    select: {
                        id: true,
                        skillKey: true,
                        updatedAt: true,
                    },
                })
                .catch(() => []),
        ]);

        const approvedSkills = Array.isArray(skillApps)
            ? skillApps.filter((app) => app.skillKey)
            : [];
        const uniqueSkills = Array.from(
            new Map(
                approvedSkills.map((app) => [app.skillKey, app])
            ).values()
        );

        const statusLines = [
            buildStatusLine(
                "Verified Seller badge",
                sellerLicense?.status
                    ? `${sellerLicense.status}${
                          sellerLicense.tier ? ` (${sellerLicense.tier})` : ""
                      }`
                    : "None"
            ),
            buildStatusLine(
                "Approved skill roles",
                uniqueSkills.length ? String(uniqueSkills.length) : "None"
            ),
        ];

        const components = [];

        if (sellerLicense?.status === "APPROVED") {
            const revokeLicenseRow =
                new ActionRowBuilder<ButtonBuilder>().addComponents(
                    new ButtonBuilder()
                        .setCustomId(
                            `SUPERUSER_REVOKE_LICENSE:${targetUser.id}`
                        )
                        .setLabel("Revoke Seller Badge")
                        .setStyle(ButtonStyle.Danger)
                );
            components.push(revokeLicenseRow);
        }

        if (uniqueSkills.length) {
            const skillSelect = new StringSelectMenuBuilder()
                .setCustomId(`SUPERUSER_REVOKE_SKILL:${targetUser.id}`)
                .setPlaceholder("Revoke skill role")
                .setMinValues(1)
                .setMaxValues(1)
                .addOptions(
                    uniqueSkills.map((app) =>
                        new StringSelectMenuOptionBuilder()
                            .setLabel(
                                getSkillRoleLabel(app.skillKey).slice(0, 100)
                            )
                            .setValue(app.skillKey)
                    )
                );
            components.push(
                new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
                    skillSelect
                )
            );
        }

        const summary =
            "Revoke access for: <@" +
            targetUser.id +
            ">\n" +
            statusLines.join("\n") +
            "\n\nSelect an action below.";

        return interaction.reply({
            content: summary,
            components,
            ephemeral: true,
        });
    }
}
