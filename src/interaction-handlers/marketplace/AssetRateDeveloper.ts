import {
    InteractionHandler,
    InteractionHandlerTypes,
    container,
} from "@sapphire/framework";
import {
    ActionRowBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    type ButtonInteraction,
    type ModalSubmitInteraction,
} from "discord.js";
import { Prisma } from "@/utils/prisma";
import { getAllGuilds, getMainServer } from "@/services/GuildService";
import { resolveReviewChannelId } from "@/services/MarketplaceService/config";

const RATE_PREFIX = "ASSET_RATE_DEV:";
const RATE_MODAL_PREFIX = "ASSET_RATE_DEV_MODAL:";

const toMoonScore = (value: string) => {
    const parsed = Number(value.trim());
    if (!Number.isFinite(parsed)) return null;
    const score = Math.trunc(parsed);
    return score >= 1 && score <= 5 ? score : null;
};

const normalizeOptionalHttpUrl = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed.length) return null;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return null;
        }
        return parsed.toString().slice(0, 500);
    } catch {
        return null;
    }
};

const resolveReviewTarget = async (preferredGuildId: string | null) => {
    const candidateGuildIds: string[] = [];
    if (preferredGuildId) candidateGuildIds.push(preferredGuildId);

    const mainServer = await getMainServer().catch(() => null);
    if (mainServer?.id && !candidateGuildIds.includes(mainServer.id)) {
        candidateGuildIds.push(mainServer.id);
    }

    const allGuilds = await getAllGuilds().catch(() => []);
    allGuilds.forEach((guild) => {
        if (!guild?.id) return;
        if (!candidateGuildIds.includes(guild.id)) {
            candidateGuildIds.push(guild.id);
        }
    });

    for (const guildId of candidateGuildIds) {
        const channelId = await resolveReviewChannelId(guildId).catch(() => null);
        if (!channelId) continue;
        const channel =
            container.client.channels.cache.get(channelId) ??
            (await container.client.channels.fetch(channelId).catch(() => null));
        if (!channel || !(channel as any).isTextBased?.()) continue;
        return { guildId, channelId, channel: channel as any };
    }

    return null;
};

const parseRateButtonPayload = (customId: string) => {
    const payload = customId.slice(RATE_PREFIX.length);
    const [listingId, sellerId] = payload.split(":");
    return {
        listingId: listingId?.trim() ?? "",
        sellerId: sellerId?.trim() ?? "",
    };
};

const parseRateModalPayload = (customId: string) => {
    const payload = customId.slice(RATE_MODAL_PREFIX.length);
    const [listingId, sellerId, purchaseId] = payload.split(":");
    return {
        listingId: listingId?.trim() ?? "",
        sellerId: sellerId?.trim() ?? "",
        purchaseId: purchaseId?.trim() ?? "",
    };
};

export class AssetRateDeveloperButtonHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            // Both handlers live in this file; without explicit names Sapphire
            // derives the same file-based name for each and the second insert
            // evicts the first, leaving the button without a handler.
            name: "assetRateDeveloperButton",
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (!interaction.customId.startsWith(RATE_PREFIX)) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        const { listingId, sellerId } = parseRateButtonPayload(interaction.customId);
        if (!listingId || !sellerId) {
            await interaction.reply({
                content: "Invalid rating request payload.",
                flags: ["Ephemeral"],
            });
            return;
        }

        if (interaction.user.id === sellerId) {
            await interaction.reply({
                content: "You cannot rate your own asset listing.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const purchase = await Prisma.assetPurchase.findFirst({
            where: {
                listingId,
                buyerId: interaction.user.id,
                sellerId,
                status: { in: ["HELD", "RELEASED"] },
            },
            orderBy: { createdAt: "desc" },
            select: {
                id: true,
            },
        });
        if (!purchase) {
            await interaction.reply({
                content:
                    "Only verified buyers can rate this developer. A verified payment is required first.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const modal = new ModalBuilder()
            .setCustomId(
                `${RATE_MODAL_PREFIX}${listingId}:${sellerId}:${purchase.id}`
            )
            .setTitle("Rate Developer");

        modal.addComponents(
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                    .setCustomId("score")
                    .setLabel("Moon rating (1-5)")
                    .setRequired(true)
                    .setStyle(TextInputStyle.Short)
                    .setPlaceholder("1, 2, 3, 4, or 5")
            ),
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                    .setCustomId("feedback")
                    .setLabel("Feedback")
                    .setRequired(true)
                    .setStyle(TextInputStyle.Paragraph)
                    .setMaxLength(1024)
            ),
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                    .setCustomId("interactions")
                    .setLabel("Interactions")
                    .setRequired(false)
                    .setStyle(TextInputStyle.Paragraph)
                    .setMaxLength(600)
            ),
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                    .setCustomId("reasons")
                    .setLabel("Reasons")
                    .setRequired(false)
                    .setStyle(TextInputStyle.Paragraph)
                    .setMaxLength(900)
            ),
            new ActionRowBuilder<TextInputBuilder>().addComponents(
                new TextInputBuilder()
                    .setCustomId("evidence")
                    .setLabel("Evidence URL (optional)")
                    .setRequired(false)
                    .setStyle(TextInputStyle.Short)
                    .setMaxLength(500)
            )
        );

        await interaction.showModal(modal);
    }
}

export class AssetRateDeveloperModalHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            name: "assetRateDeveloperModal",
            interactionHandlerType: InteractionHandlerTypes.ModalSubmit,
        });
    }

    public override parse(interaction: ModalSubmitInteraction) {
        if (!interaction.customId.startsWith(RATE_MODAL_PREFIX)) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ModalSubmitInteraction) {
        const { listingId, sellerId, purchaseId } = parseRateModalPayload(
            interaction.customId
        );
        if (!listingId || !sellerId || !purchaseId) {
            await interaction.reply({
                content: "Invalid rating payload.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const purchase = await Prisma.assetPurchase.findFirst({
            where: {
                id: purchaseId,
                listingId,
                buyerId: interaction.user.id,
                sellerId,
                status: { in: ["HELD", "RELEASED"] },
            },
            select: {
                id: true,
                listingId: true,
                sellerId: true,
            },
        });
        if (!purchase) {
            await interaction.reply({
                content:
                    "Verified payment was not found for this asset. Rating was blocked.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const scoreRaw = interaction.fields.getTextInputValue("score");
        const feedback = interaction.fields.getTextInputValue("feedback").trim().slice(0, 1024);
        const interactionsText = interaction.fields
            .getTextInputValue("interactions")
            .trim()
            .slice(0, 600);
        const reasons = interaction.fields.getTextInputValue("reasons").trim().slice(0, 900);
        const evidenceUrl = normalizeOptionalHttpUrl(
            interaction.fields.getTextInputValue("evidence")
        );

        const score = toMoonScore(scoreRaw);
        if (score === null) {
            await interaction.reply({
                content: "Moon rating must be an integer from 1 to 5.",
                flags: ["Ephemeral"],
            });
            return;
        }
        if (feedback.length < 6) {
            await interaction.reply({
                content: "Feedback must contain at least 6 characters.",
                flags: ["Ephemeral"],
            });
            return;
        }

        const syntheticCaseId = `asset-purchase:${purchase.id}`;
        const review = await Prisma.moonRatingReview.upsert({
            where: {
                caseId_raterId_targetId: {
                    caseId: syntheticCaseId,
                    raterId: interaction.user.id,
                    targetId: sellerId,
                },
            },
            update: {
                score,
                feedback,
                interactions: interactionsText || null,
                reasons: reasons || null,
                evidenceUrl,
                status: "PENDING",
                reviewerId: null,
                reviewerNote: null,
                reviewSelections: null,
                reviewedAt: null,
                reviewGuildId: null,
                reviewChannelId: null,
                reviewMessageId: null,
            },
            create: {
                caseId: syntheticCaseId,
                raterId: interaction.user.id,
                targetId: sellerId,
                score,
                feedback,
                interactions: interactionsText || null,
                reasons: reasons || null,
                evidenceUrl,
                status: "PENDING",
            },
        });

        let reviewGuildId: string | null = null;
        let reviewChannelId: string | null = null;
        let reviewMessageId: string | null = null;

        const listing = await Prisma.assetListing.findUnique({
            where: { id: listingId },
            select: {
                id: true,
                title: true,
                sourceGuildId: true,
            },
        });

        const target = await resolveReviewTarget(listing?.sourceGuildId ?? null);
        if (target) {
            reviewGuildId = target.guildId;
            reviewChannelId = target.channelId;
            const unix = Math.floor(Date.now() / 1000);
            const message = await target.channel
                .send({
                    content: [
                        "## 🌙 Moon Rating Pending Review",
                        `**Moon rating:** ${score}/5`,
                        `**User:** <@${interaction.user.id}>`,
                        `**Developer:** <@${sellerId}>`,
                        `**Time:** <t:${unix}:F>`,
                        `**Evidence:** ${evidenceUrl || "Not provided"}`,
                        `**Interactions:** ${interactionsText || "Not provided"}`,
                        `**Reasons:** ${reasons || feedback}`,
                        `**Asset:** ${listing?.title || listingId} (${listingId})`,
                        `**Case:** ${syntheticCaseId}`,
                        `**Review ID:** \`${review.id}\``,
                        "-# Review with Ehsavin Protocol plus vouch mute/ban controls.",
                    ].join("\n"),
                })
                .catch(() => null);
            reviewMessageId = message?.id ?? null;
        }

        await Prisma.moonRatingReview.update({
            where: { id: review.id },
            data: {
                reviewGuildId,
                reviewChannelId,
                reviewMessageId,
            },
        });

        await interaction.reply({
            content:
                "Moon review submitted. Marketplace staff will review it before public scoring is updated.",
            flags: ["Ephemeral"],
        });
    }
}
