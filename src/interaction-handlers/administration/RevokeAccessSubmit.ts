import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { type ModalSubmitInteraction } from "discord.js";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { reviewSellerLicense } from "@/services/AssetMarketplaceService";
import { removeSkillRoleAcrossGuilds } from "@/services/SkillRoleService";
import { Prisma } from "@/utils/prisma";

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
        if (
            interaction.customId.startsWith("SUPERUSER_REVOKE_LICENSE_MODAL:") ||
            interaction.customId.startsWith("SUPERUSER_REVOKE_SKILL_MODAL:")
        ) {
            return this.some();
        }
        return this.none();
    }

    public async run(interaction: ModalSubmitInteraction) {
        if (!canManageVinDevsStaff(interaction.user.id)) {
            return interaction.reply({
                content: "Only superusers can revoke access.",
                ephemeral: true,
            });
        }

        const reasonRaw = interaction.fields.getTextInputValue("reason") || "";
        const reason = reasonRaw.trim();
        if (!reason.length) {
            return interaction.reply({
                content: "A reason is required.",
                ephemeral: true,
            });
        }

        if (interaction.customId.startsWith("SUPERUSER_REVOKE_LICENSE_MODAL:")) {
            const [, targetId] = interaction.customId.split(":");
            if (!targetId) {
                return interaction.reply({
                    content: "Missing target user.",
                    ephemeral: true,
                });
            }
            if (canManageVinDevsStaff(targetId)) {
                return interaction.reply({
                    content: "Superuser roles cannot be revoked.",
                    ephemeral: true,
                });
            }

            try {
                await reviewSellerLicense({
                    sellerId: targetId,
                    reviewerId: interaction.user.id,
                    status: "REVOKED",
                    notes: reason,
                });
                return interaction.reply({
                    content: "Verified Seller badge revoked.",
                    ephemeral: true,
                });
            } catch (error) {
                console.error("Failed to revoke verified seller badge:", error);
                return interaction.reply({
                    content: "Failed to revoke seller badge.",
                    ephemeral: true,
                });
            }
        }

        const [, targetId, skillKey] = interaction.customId.split(":");
        if (!targetId || !skillKey) {
            return interaction.reply({
                content: "Missing target or skill role.",
                ephemeral: true,
            });
        }
        if (canManageVinDevsStaff(targetId)) {
            return interaction.reply({
                content: "Superuser roles cannot be revoked.",
                ephemeral: true,
            });
        }

        try {
            await removeSkillRoleAcrossGuilds(targetId, skillKey);

            const latest = await Prisma.skillApplication.findFirst({
                where: {
                    applicantId: targetId,
                    skillKey,
                    status: "Approved",
                },
                orderBy: { updatedAt: "desc" },
            });

            if (latest) {
                const currentData =
                    latest.applicationData &&
                    typeof latest.applicationData === "object"
                        ? (latest.applicationData as Record<string, unknown>)
                        : {};
                await Prisma.skillApplication.update({
                    where: { id: latest.id },
                    data: {
                        applicationData: {
                            ...currentData,
                            revokedAt: new Date().toISOString(),
                            revokedBy: interaction.user.id,
                            revokedReason: reason,
                        },
                        assignedRoleId: null,
                    },
                });
            }

            return interaction.reply({
                content: "Skill role revoked.",
                ephemeral: true,
            });
        } catch (error) {
            console.error("Failed to revoke skill role:", error);
            return interaction.reply({
                content: "Failed to revoke skill role.",
                ephemeral: true,
            });
        }
    }
}
