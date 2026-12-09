import Configuration from "@/Configuration";
import {
    TextDisplayBuilder,
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
    ContainerBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
} from "discord.js";
import { sanitizeUserText } from "@/utils/textFilter";
import { resolveAccentColor } from "@/services/MarketplaceService/utils/resolveAccentColor";

type AssetPreviewInput = {
    id: string;
    title: string;
    description: string;
    priceUsd?: number | null;
    category?: string | null;
    assetType?: string | null;
    sellerId: string;
    sellerTag?: string | null;
    sellerAvatarUrl?: string | null;
    sellerMoonAverage?: number | null;
    sellerMoonCount?: number;
    thumbnailUrl?: string | null;
    sourceLabel?: string | null;
    decoration?: {
        label?: string | null;
        accent?: string | null;
    } | null;
};

const formatPrice = (priceUsd?: number | null) => {
    if (typeof priceUsd === "number" && Number.isFinite(priceUsd)) {
        return `$${priceUsd.toFixed(2)}`;
    }
    return "Price on request";
};

const formatMoonRating = (average?: number | null, count?: number) => {
    if (typeof average === "number" && Number.isFinite(average) && (count ?? 0) > 0) {
        return `🌙 ${average.toFixed(2)}/5 (${count} rating${count === 1 ? "" : "s"})`;
    }
    return "🌙 No moon ratings yet";
};

// Discord rejects Link buttons and media items whose URL is not an absolute
// http(s) URL (error 50035 / URL_TYPE_INVALID_URL). WEB_BASEURL is sometimes
// configured without a scheme (or empty), which previously crashed the entire
// publish. Normalize the base and resolve URLs defensively instead.
const normalizeBaseUrl = (raw?: string | null): string | null => {
    const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
    if (!trimmed) return null;
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
        const url = new URL(withScheme);
        if (url.protocol !== "http:" && url.protocol !== "https:") return null;
        return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
    } catch {
        return null;
    }
};

const resolveAbsoluteUrl = (
    value?: string | null,
    base?: string | null
): string | null => {
    const trimmed = (value ?? "").trim();
    if (!trimmed) return null;
    try {
        const url = /^https?:\/\//i.test(trimmed)
            ? new URL(trimmed)
            : base
              ? new URL(trimmed, base)
              : null;
        if (!url) return null;
        if (url.protocol !== "http:" && url.protocol !== "https:") return null;
        return url.toString();
    } catch {
        return null;
    }
};

export const buildAssetListingPreview = (listing: AssetPreviewInput) => {
    const safeTitle = sanitizeUserText(listing.title ?? "Untitled Asset");
    const safeDescription = sanitizeUserText(listing.description ?? "");
    const priceLine = formatPrice(listing.priceUsd);
    const accentColor = resolveAccentColor(listing.decoration?.accent);
    const styleLine = listing.decoration?.label
        ? `-# Styled with ${sanitizeUserText(listing.decoration.label)}`
        : null;
    const categoryLine = [
        listing.category ? listing.category.toUpperCase() : null,
        listing.assetType ? listing.assetType : null,
    ]
        .filter(Boolean)
        .join(" - ");

    const baseUrl = normalizeBaseUrl(Configuration.webApp.baseUrl);
    const viewUrl = baseUrl
        ? resolveAbsoluteUrl(`${baseUrl}/marketplace/assets/${listing.id}`, baseUrl)
        : null;

    const details = new TextDisplayBuilder().setContent(
        [
            categoryLine ? `-# ${categoryLine}` : "-# Marketplace asset",
            `# ${safeTitle}`,
            `## ${priceLine}`,
            safeDescription ? `⭐ ${safeDescription}` : "_No description provided yet._",
            styleLine,
            `-# Seller: <@${listing.sellerId}>${
                listing.sellerTag ? ` (${sanitizeUserText(listing.sellerTag)})` : ""
            }`,
            `-# ${formatMoonRating(listing.sellerMoonAverage, listing.sellerMoonCount)}`,
        ]
            .filter(Boolean)
            .join("\n")
    );

    const meta = new TextDisplayBuilder().setContent(
        [
            categoryLine ? `-# ${categoryLine}` : null,
            listing.sourceLabel ? `-# Source: ${sanitizeUserText(listing.sourceLabel)}` : null,
            `-# Seller ID: ${listing.sellerId}`,
            `-# Asset ID: ${listing.id}`,
            "-# Payments are held for 7 days. Disputes are reviewed by marketplace and scam investigation staff.",
        ]
            .filter(Boolean)
            .join("\n")
    );

    const rateButton = new ButtonBuilder()
        .setLabel("Rate Developer")
        .setStyle(ButtonStyle.Secondary)
        .setCustomId(`ASSET_RATE_DEV:${listing.id}:${listing.sellerId}`);

    // Only attach Link buttons when we have a valid absolute URL; otherwise
    // the whole publish call is rejected by Discord. The customId rate button
    // always renders so the action row is never empty.
    const actionRow = new ActionRowBuilder<ButtonBuilder>();
    if (viewUrl) {
        actionRow.addComponents(
            new ButtonBuilder()
                .setLabel("Buy Asset")
                .setStyle(ButtonStyle.Link)
                .setURL(viewUrl),
            new ButtonBuilder()
                .setLabel("Report")
                .setStyle(ButtonStyle.Link)
                .setURL(`${viewUrl}#report`)
        );
    }
    actionRow.addComponents(rateButton);
    if (viewUrl) {
        actionRow.addComponents(
            new ButtonBuilder()
                .setLabel("View Asset")
                .setStyle(ButtonStyle.Link)
                .setURL(viewUrl)
        );
    }

    // The preview image is always the seller-provided asset thumbnail. Seller
    // profile pictures are intentionally never used here.
    const thumbnailUrl = resolveAbsoluteUrl(listing.thumbnailUrl, baseUrl);
    const mediaGallery = thumbnailUrl
        ? new MediaGalleryBuilder().addItems(
              new MediaGalleryItemBuilder()
                  .setURL(thumbnailUrl)
                  .setDescription("Asset Preview")
          )
        : null;

    // Classic three-block listing layout: title/price details, the preview
    // image, then the support meta with the action buttons.
    const textContainer = new ContainerBuilder().addTextDisplayComponents(details);
    if (accentColor !== null) {
        textContainer.setAccentColor(accentColor);
    }

    const imageContainer = new ContainerBuilder();
    if (accentColor !== null) {
        imageContainer.setAccentColor(accentColor);
    }
    if (mediaGallery) {
        imageContainer.addMediaGalleryComponents(mediaGallery);
    } else {
        imageContainer.addTextDisplayComponents(
            new TextDisplayBuilder().setContent("_No preview image was supplied._")
        );
    }

    const actionContainer = new ContainerBuilder()
        .addTextDisplayComponents(meta)
        .addActionRowComponents(actionRow);

    return [textContainer, imageContainer, actionContainer];
};
