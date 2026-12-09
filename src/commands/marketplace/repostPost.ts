import { Command } from "@sapphire/framework";
import type { ApplicationCommandRegistry } from "@sapphire/framework";
import {
    ApplicationCommandType,
    ContextMenuCommandInteraction,
    PermissionFlagsBits,
} from "discord.js";
import { Prisma } from "@utils/prisma";
import { container } from "@sapphire/framework";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import GeneratePostPreview from "@/services/MarketplaceService/functions/Posts/GeneratePublicPreview";

export default class extends Command {
    public constructor(
        context: Command.LoaderContext,
        options: Command.Options
    ) {
        super(context, {
            ...options,
            name: "Repost Post",
        });
    }

    public override registerApplicationCommands(
        registry: ApplicationCommandRegistry
    ) {
        registry.registerContextMenuCommand((builder) =>
            builder
                .setName("Repost Post")
                .setType(ApplicationCommandType.Message)
                .setDMPermission(false)
                .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        );
    }

    public override async contextMenuRun(
        interaction: ContextMenuCommandInteraction
    ) {
        if (!interaction.inGuild()) {
            return interaction.reply({
                content: "This command can only be used inside a guild.",
                ephemeral: true,
            });
        }

        const permissionGuildId = interaction.guildId ?? interaction.guild?.id ?? null;
        if (!permissionGuildId) {
            return interaction.reply({
                content: "Unable to resolve the guild context.",
                ephemeral: true,
            });
        }

        const memberRoles =
            interaction.member && "roles" in interaction.member
                ? Array.isArray(interaction.member.roles)
                    ? interaction.member.roles
                    : interaction.member.roles.cache.map((role) => role.id)
                : [];
        const access = await resolveStaffAccessSnapshot(interaction.user.id, {
            guildId: permissionGuildId,
            memberRoleIds: memberRoles,
        });

        const isSuperuser = canManageVinDevsStaff(interaction.user.id);
        const canManageMarketplace =
            isSuperuser || hasDepartment(access, "marketplace", { guildId: permissionGuildId });

        if (!canManageMarketplace) {
            return interaction.reply({
                content: "Marketplace staff access required.",
                ephemeral: true,
            });
        }

        const delivery = await Prisma.marketplacePostDelivery.findFirst({
            where: { messageId: interaction.targetId },
        });

        if (!delivery) {
            return interaction.reply({
                content: "This message is not a marketplace listing.",
                ephemeral: true,
            });
        }

        const post = await Prisma.marketplacePost.findUnique({
            where: { post_id: delivery.postId },
        });
        if (!post) {
            return interaction.reply({
                content: "Marketplace post not found.",
                ephemeral: true,
            });
        }
        if (post.post_status !== "Approved") {
            return interaction.reply({
                content: "Only approved marketplace posts can be refreshed.",
                ephemeral: true,
            });
        }

        const preview = await GeneratePostPreview(post.post_id, {
            hasButtons: true,
        });
        if (!preview) {
            return interaction.reply({
                content: "Unable to rebuild the marketplace preview.",
                ephemeral: true,
            });
        }

        const deliveries = await Prisma.marketplacePostDelivery.findMany({
            where: { postId: post.post_id },
        });

        let updated = 0;
        let failed = 0;
        for (const record of deliveries) {
            try {
                const channel =
                    container.client.channels.cache.get(record.channelId) ??
                    (await container.client.channels.fetch(record.channelId));
                if (!channel || !channel.isTextBased()) {
                    failed += 1;
                    continue;
                }
                const message = await channel.messages
                    .fetch(record.messageId)
                    .catch(() => null);
                if (!message) {
                    failed += 1;
                    continue;
                }
                await message.edit({
                    components: [preview],
                });
                updated += 1;
            } catch (error) {
                failed += 1;
            }
        }

        const summary =
            `Marketplace post refreshed in ${updated} channel${updated === 1 ? "" : "s"}.` +
            (failed ? ` ${failed} update${failed === 1 ? "" : "s"} failed.` : "");

        return interaction.reply({
            content: summary,
            ephemeral: true,
        });
    }
}
