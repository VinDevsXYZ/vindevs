import { Prisma } from "@utils/prisma";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ButtonInteraction,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";

import { FetchPost } from "@services/MarketplaceService/functions/PostManager";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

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
        if (!interaction.customId.startsWith("MARKETPLACE_POST_IGNORE")) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        try {
            await interaction.deferUpdate();
        } catch (error) {
            if (
                error instanceof DiscordAPIError &&
                error.code === RESTJSONErrorCodes.UnknownInteraction
            ) {
                return;
            }
            throw error;
        }

        const safeFollowUp = async (
            payload: Parameters<ButtonInteraction["followUp"]>[0]
        ) => {
            try {
                await interaction.followUp(payload);
                return true;
            } catch (error) {
                if (
                    error instanceof DiscordAPIError &&
                    (error.code === RESTJSONErrorCodes.UnknownInteraction ||
                        error.code ===
                            RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged)
                ) {
                    return false;
                }
                throw error;
            }
        };

        const postId = interaction.customId.split("_")[3];
        if (!postId) return;

        const fetchPost = await FetchPost(postId);
        if (!fetchPost) return;

        const permissionGuildId =
            interaction.guildId ?? interaction.guild?.id ?? fetchPost.guildId ?? null;
        if (!permissionGuildId) {
            await safeFollowUp({
                content: "Unable to resolve guild context for this report.",
                flags: ["Ephemeral"],
            });
            return;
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
        if (!hasDepartment(access, "marketplace", { guildId: permissionGuildId })) {
            await safeFollowUp({
                content: "Only Marketplace staff can mark reports as handled.",
                flags: ["Ephemeral"],
            });
            return;
        }

        await Prisma.marketplacePost.update({
            where: { post_id: postId },
            data: {
                reported_reason: null,
                reviewer_id: interaction.user.id,
            },
        });

        await recordMarketplaceHistory(fetchPost.author_id, postId, "report_handled", {
            reviewerId: interaction.user.id,
        });

        if (interaction.message) {
            try {
                await interaction.message.delete();
            } catch (error) {
                if (
                    !(
                        error instanceof DiscordAPIError &&
                        error.code === RESTJSONErrorCodes.UnknownMessage
                    )
                ) {
                    console.warn("Failed to delete report message:", error);
                }
            }
        }

        await safeFollowUp({
            content: "Report marked as handled.",
            flags: ["Ephemeral"],
        });
    }
}
