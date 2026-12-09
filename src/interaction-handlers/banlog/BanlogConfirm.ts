import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { ButtonInteraction, EmbedBuilder, GuildMember, MessageFlags } from "discord.js";
import {
    buildBanlogEmbed,
    createBanlogEntry,
    publishBanlogEntry,
    takePendingBanlog,
} from "@/services/BanlogService";
import { canManageBanlogs } from "@/services/BanlogService/access";

export class BanlogConfirmHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options,
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (
            !interaction.customId.startsWith("banlog_confirm:") &&
            !interaction.customId.startsWith("banlog_cancel:")
        )
            return this.none();
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        // Defense-in-depth: the actual publish action is limited to scam
        // investigators (+ admins/superusers), even if a confirm button reaches
        // someone else.
        const memberRoleIds =
            interaction.member instanceof GuildMember
                ? [...interaction.member.roles.cache.keys()]
                : Array.isArray((interaction.member as { roles?: unknown })?.roles)
                  ? ((interaction.member as { roles: string[] }).roles)
                  : [];
        if (
            !(await canManageBanlogs(interaction.user.id, {
                guildId: interaction.guildId,
                memberRoleIds,
            }))
        ) {
            return interaction.reply({
                content:
                    "You do not have permission to use the banlog system. This tool is for scam investigators.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const isCancel = interaction.customId.startsWith("banlog_cancel:");
        const pendingId = interaction.customId.split(":")[1] ?? "";
        const payload = takePendingBanlog(pendingId);

        if (!payload) {
            return interaction.update({
                content:
                    "This banlog draft expired or was already handled. Reopen the banlog form to create a fresh investigation.",
                embeds: [],
                components: [],
            });
        }

        if (isCancel) {
            return interaction.update({
                content: "Banlog cancelled.",
                embeds: [],
                components: [],
            });
        }

        const { entry, normalized } = await createBanlogEntry({
            ...payload,
            createdById: interaction.user.id,
        });
        const messageUrl = await publishBanlogEntry(
            entry,
            normalized.guildId,
        ).catch((error) => {
            console.error(
                "Failed to publish banlog to scamlog channel:",
                error,
            );
            return null;
        });

        const resultEmbed = new EmbedBuilder()
            .setTitle("Scam investigation created")
            .addFields(
                { name: "Case ID", value: entry.id },
                { name: "Suspect", value: normalized.targetId },
                { name: "Risk", value: `${normalized.riskScore}/100` },
                messageUrl
                    ? { name: "Scamlog", value: messageUrl }
                    : { name: "Scamlog", value: "Not configured" },
            )
            .setColor("#f97316");

        return interaction.update({
            content: "Banlog investigation created.",
            embeds: [
                buildBanlogEmbed({ ...normalized, id: entry.id }),
                resultEmbed,
            ],
            components: [],
        });
    }
}
