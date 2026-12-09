import { Prisma } from "@utils/prisma";
import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ModalSubmitInteraction,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";

import { FetchPost } from "@services/MarketplaceService/functions/PostManager";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { parseModerationDuration } from "@/utils/moderation/duration";

const PERMANENT_SUBMISSION_MUTE_MS = 100 * 365 * 24 * 60 * 60 * 1000;

export class ModalHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    public override parse(interaction: ModalSubmitInteraction) {
        if (!interaction.customId.startsWith("MARKETPLACE_POST_MUTE_SUBMIT")) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ModalSubmitInteraction) {
        try {
            await interaction.deferReply({ flags: ["Ephemeral"] });
        } catch (error) {
            if (
                error instanceof DiscordAPIError &&
                error.code === RESTJSONErrorCodes.UnknownInteraction
            ) {
                return;
            }
            throw error;
        }

        const postId = interaction.customId.split("_")[4];
        if (!postId) return;

        const fetchPost = await FetchPost(postId);
        if (!fetchPost) {
            await interaction.editReply({
                content: "Marketplace post not found.",
            });
            return;
        }

        const permissionGuildId =
            interaction.guildId ?? interaction.guild?.id ?? fetchPost.guildId ?? null;
        if (!permissionGuildId) {
            await interaction.editReply({
                content: "Unable to resolve guild context for this mute.",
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
            await interaction.editReply({
                content: "Only Marketplace staff can mute submissions.",
            });
            return;
        }

        const durationRaw = interaction.fields.getTextInputValue("duration");
        const reasonRaw = interaction.fields.getTextInputValue("reason");
        let duration;
        try {
            duration = parseModerationDuration(durationRaw, {
                allowPermanent: true,
                minMs: 5 * 60 * 1000,
            });
        } catch (error: any) {
            await interaction.editReply({
                content:
                    error?.message ??
                    "Provide a valid duration of at least 5 minutes (e.g. 2h, 3d, perm).",
            });
            return;
        }

        if (canManageVinDevsStaff(fetchPost.author_id)) {
            await interaction.editReply({
                content: "Superusers cannot be muted from marketplace submissions.",
            });
            return;
        }

        const until = new Date(
            Date.now() +
                (duration.permanent
                    ? PERMANENT_SUBMISSION_MUTE_MS
                    : duration.durationMs ?? 0)
        );
        const reason = reasonRaw?.trim().slice(0, 240) || null;

        await Prisma.userProfile.upsert({
            where: { discordId: fetchPost.author_id },
            update: {
                marketplaceMuteUntil: until,
                marketplaceMuteReason: reason,
                marketplaceMuteById: interaction.user.id,
            },
            create: {
                discordId: fetchPost.author_id,
                marketplaceMuteUntil: until,
                marketplaceMuteReason: reason,
                marketplaceMuteById: interaction.user.id,
            },
        });

        await interaction.editReply({
            content: `Marketplace submissions muted ${
                duration.permanent
                    ? "permanently"
                    : `until ${until.toLocaleString("en-US")}`
            }.`,
        });
    }
}
