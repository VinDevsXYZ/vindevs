import {
    TextDisplayBuilder,
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
    ContainerBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
} from "discord.js";

import { Prisma } from "@utils/prisma";
import Configuration from "@/Configuration";
import { sanitizeUserText } from "@/utils/textFilter";

const SeparatorSpacingSize = { Large: 1 } as const;

// Brand mint accent for portfolio review cards (matches the positive/staff tone
// used elsewhere for portfolio activity).
const PORTFOLIO_REVIEW_ACCENT = 0x5fe3c5;

/** Custom-id prefixes shared between the review card and its interaction
 *  handlers. A ":" delimiter keeps the portfolio id (a cuid) intact, never
 *  split these on "_". */
export const PORTFOLIO_REVIEW_IDS = {
    approve: "PORTFOLIO_REVIEW_APPROVE:",
    revisions: "PORTFOLIO_REVIEW_REVISIONS:",
    reject: "PORTFOLIO_REVIEW_REJECT:",
    revisionsModal: "PORTFOLIO_REVIEW_REVISIONS_MODAL:",
    rejectModal: "PORTFOLIO_REVIEW_REJECT_MODAL:",
} as const;

const resolveBaseUrl = () => Configuration.webApp.baseUrl.replace(/\/+$/, "");

/** Turn a stored media reference into an absolute https URL Discord can load.
 *  External http(s) URLs pass through; internal "/api/media/..." paths (served
 *  publicly from R2) are prefixed with the web app base URL. Everything else
 *  (data:, blob:, bare relative) is rejected so the card never renders a broken
 *  "Image failed to load" tile. */
export const resolveAbsolutePortfolioImage = (
    raw: string | null | undefined,
): string | null => {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith("/")) return `${resolveBaseUrl()}${trimmed}`;
    return null;
};

export default async function GeneratePortfolioReviewPreview(
    portfolioId: string,
) {
    const portfolio = await Prisma.portfolio.findUnique({
        where: { id: portfolioId },
        include: {
            media: {
                orderBy: { order: "asc" },
            },
        },
    });
    if (!portfolio) return null;

    const baseUrl = resolveBaseUrl();
    const shareUrl = `${baseUrl}/portfolios/${portfolio.slug}`;
    const previewUrl = `${shareUrl}?preview=${portfolio.shareCode}`;

    const safeTitle = sanitizeUserText(
        portfolio.title?.trim() || "Untitled portfolio",
    );
    const tagline = portfolio.tagline?.trim()
        ? sanitizeUserText(portfolio.tagline.trim())
        : null;
    const bio = portfolio.bio?.trim()
        ? sanitizeUserText(portfolio.bio.trim()).slice(0, 320)
        : null;

    const header = new TextDisplayBuilder().setContent(
        [
            `# ${safeTitle}`,
            tagline ? `*${tagline}*` : null,
            bio ? bio : null,
        ]
            .filter(Boolean)
            .join("\n"),
    );

    const focus = portfolio.focusAreas?.length
        ? sanitizeUserText(portfolio.focusAreas.join(", "))
        : null;
    const tools = portfolio.primaryTools?.length
        ? sanitizeUserText(portfolio.primaryTools.join(", "))
        : null;
    const availability = portfolio.availability?.trim()
        ? sanitizeUserText(portfolio.availability.trim())
        : null;
    const rates = portfolio.rateCard?.trim()
        ? sanitizeUserText(portfolio.rateCard.trim())
        : null;

    const details = new TextDisplayBuilder().setContent(
        [
            focus ? `**Focus**: ${focus}` : null,
            availability ? `**Availability**: ${availability}` : null,
            rates ? `**Rates**: ${rates}` : null,
            tools ? `**Primary tools**: ${tools}` : null,
            `**Auto-attach**: ${portfolio.autoAttach ? "Enabled" : "Disabled"}`,
        ]
            .filter(Boolean)
            .join("\n"),
    );

    const footer = new TextDisplayBuilder().setContent(
        `-# **Author:** <@${portfolio.discordId}> - **Portfolio ID:** ${portfolio.id}`,
    );

    // Prefer the explicit thumbnail, then the first uploaded image.
    const firstImage = portfolio.media.find(
        (item) => item.mediaType === "IMAGE",
    );
    const imageUrl =
        resolveAbsolutePortfolioImage(portfolio.thumbnailUrl) ??
        resolveAbsolutePortfolioImage(firstImage?.url ?? null);

    // Link buttons open the live page / private preview; action buttons drive
    // the review decision from the staff server.
    const linkRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setLabel("Open Portfolio")
            .setStyle(ButtonStyle.Link)
            .setURL(shareUrl),
        new ButtonBuilder()
            .setLabel("Open Preview")
            .setStyle(ButtonStyle.Link)
            .setURL(previewUrl),
    );

    const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(`${PORTFOLIO_REVIEW_IDS.approve}${portfolio.id}`)
            .setLabel("Approve")
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId(`${PORTFOLIO_REVIEW_IDS.revisions}${portfolio.id}`)
            .setLabel("Request Revisions")
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`${PORTFOLIO_REVIEW_IDS.reject}${portfolio.id}`)
            .setLabel("Reject")
            .setStyle(ButtonStyle.Danger),
    );

    const container = new ContainerBuilder().setAccentColor(
        PORTFOLIO_REVIEW_ACCENT,
    );
    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent("## Portfolio submission - pending review"),
        header,
    );
    if (imageUrl) {
        container.addMediaGalleryComponents(
            new MediaGalleryBuilder().addItems(
                new MediaGalleryItemBuilder()
                    .setURL(imageUrl)
                    .setDescription("Portfolio preview image"),
            ),
        );
    }
    container
        .addSeparatorComponents((sep) =>
            sep.setSpacing(SeparatorSpacingSize.Large),
        )
        .addTextDisplayComponents(details, footer)
        .addActionRowComponents(linkRow)
        .addSeparatorComponents((sep) =>
            sep.setSpacing(SeparatorSpacingSize.Large),
        )
        .addActionRowComponents(actionRow);

    return container;
}
