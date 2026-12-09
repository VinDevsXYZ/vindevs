import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import {
    type ModalSubmitInteraction,
    DiscordAPIError,
    RESTJSONErrorCodes,
} from "discord.js";

import { PORTFOLIO_REVIEW_IDS } from "@/services/MarketplaceService/functions/Posts/GeneratePortfolioReviewPreview";
import {
    canReviewPortfolio,
    reviewPortfolio,
} from "@/services/PortfolioReviewService";

const collectMemberRoleIds = (
    interaction: ModalSubmitInteraction,
): string[] =>
    interaction.member && "roles" in interaction.member
        ? Array.isArray(interaction.member.roles)
            ? interaction.member.roles
            : interaction.member.roles.cache.map((role) => role.id)
        : [];

export class ModalHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options,
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    public override parse(interaction: ModalSubmitInteraction) {
        const { customId } = interaction;
        if (
            customId.startsWith(PORTFOLIO_REVIEW_IDS.rejectModal) ||
            customId.startsWith(PORTFOLIO_REVIEW_IDS.revisionsModal)
        ) {
            return this.some();
        }
        return this.none();
    }

    public async run(interaction: ModalSubmitInteraction) {
        const { customId } = interaction;
        const isReject = customId.startsWith(PORTFOLIO_REVIEW_IDS.rejectModal);
        const portfolioId = isReject
            ? customId.slice(PORTFOLIO_REVIEW_IDS.rejectModal.length)
            : customId.slice(PORTFOLIO_REVIEW_IDS.revisionsModal.length);
        if (!portfolioId) return;

        const note = interaction.fields.getTextInputValue("reason")?.trim();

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

        const allowed = await canReviewPortfolio(interaction.user.id, {
            interactionGuildId:
                interaction.guildId ?? interaction.guild?.id ?? null,
            memberRoleIds: collectMemberRoleIds(interaction),
        });
        if (!allowed) {
            await interaction
                .followUp({
                    content:
                        "Marketplace + Admissions access is required to review portfolios.",
                    flags: ["Ephemeral"],
                })
                .catch(() => null);
            return;
        }

        const result = await reviewPortfolio({
            portfolioId,
            action: isReject ? "reject" : "request_revisions",
            note,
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
                content: isReject
                    ? `Rejected **${result.portfolio.title ?? "Untitled"}**.`
                    : `Requested revisions on **${
                          result.portfolio.title ?? "Untitled"
                      }**.`,
                flags: ["Ephemeral"],
            })
            .catch(() => null);
    }
}
