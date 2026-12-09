import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ButtonInteraction,
    ActionRowBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";

import { PORTFOLIO_REVIEW_IDS } from "@/services/MarketplaceService/functions/Posts/GeneratePortfolioReviewPreview";
import {
    canReviewPortfolio,
    reviewPortfolio,
} from "@/services/PortfolioReviewService";

const collectMemberRoleIds = (interaction: ButtonInteraction): string[] =>
    interaction.member && "roles" in interaction.member
        ? Array.isArray(interaction.member.roles)
            ? interaction.member.roles
            : interaction.member.roles.cache.map((role) => role.id)
        : [];

export class ButtonHandler extends InteractionHandler {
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
        const { customId } = interaction;
        if (
            customId.startsWith(PORTFOLIO_REVIEW_IDS.approve) ||
            customId.startsWith(PORTFOLIO_REVIEW_IDS.revisions) ||
            customId.startsWith(PORTFOLIO_REVIEW_IDS.reject)
        ) {
            return this.some();
        }
        return this.none();
    }

    public async run(interaction: ButtonInteraction) {
        const { customId } = interaction;
        let portfolioId: string;
        let kind: "approve" | "revisions" | "reject";
        if (customId.startsWith(PORTFOLIO_REVIEW_IDS.approve)) {
            portfolioId = customId.slice(PORTFOLIO_REVIEW_IDS.approve.length);
            kind = "approve";
        } else if (customId.startsWith(PORTFOLIO_REVIEW_IDS.revisions)) {
            portfolioId = customId.slice(PORTFOLIO_REVIEW_IDS.revisions.length);
            kind = "revisions";
        } else {
            portfolioId = customId.slice(PORTFOLIO_REVIEW_IDS.reject.length);
            kind = "reject";
        }
        if (!portfolioId) return;

        // Authorize before acknowledging the interaction so we can still reply
        // (or show a modal) as the first response.
        const allowed = await canReviewPortfolio(interaction.user.id, {
            interactionGuildId:
                interaction.guildId ?? interaction.guild?.id ?? null,
            memberRoleIds: collectMemberRoleIds(interaction),
        });
        if (!allowed) {
            await interaction.reply({
                content:
                    "Marketplace + Admissions access is required to review portfolios.",
                flags: ["Ephemeral"],
            });
            return;
        }

        // Reject / revisions collect a required staff note via a modal.
        if (kind === "reject" || kind === "revisions") {
            const isReject = kind === "reject";
            const modal = new ModalBuilder()
                .setCustomId(
                    `${
                        isReject
                            ? PORTFOLIO_REVIEW_IDS.rejectModal
                            : PORTFOLIO_REVIEW_IDS.revisionsModal
                    }${portfolioId}`,
                )
                .setTitle(isReject ? "Reject Portfolio" : "Request Revisions");
            const reason = new TextInputBuilder()
                .setCustomId("reason")
                .setLabel(
                    isReject ? "Rejection reason" : "What needs changing?",
                )
                .setPlaceholder(
                    isReject
                        ? "Why is this portfolio being rejected?"
                        : "What should the creator improve before resubmitting?",
                )
                .setStyle(TextInputStyle.Paragraph)
                .setMinLength(4)
                .setMaxLength(750)
                .setRequired(true);
            modal.addComponents(
                new ActionRowBuilder<TextInputBuilder>().addComponents(reason),
            );
            await interaction.showModal(modal);
            return;
        }

        // Approve, no note required.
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

        const result = await reviewPortfolio({
            portfolioId,
            action: "approve",
            reviewerId: interaction.user.id,
        });

        if (!result.ok) {
            await interaction
                .followUp({ content: result.error, flags: ["Ephemeral"] })
                .catch(() => null);
            return;
        }

        if (interaction.message) {
            await interaction.message.delete().catch(() => null);
        }
        await interaction
            .followUp({
                content: result.duplicate
                    ? "This portfolio was already approved."
                    : `Approved **${result.portfolio.title ?? "Untitled"}**.`,
                flags: ["Ephemeral"],
            })
            .catch(() => null);
    }
}
