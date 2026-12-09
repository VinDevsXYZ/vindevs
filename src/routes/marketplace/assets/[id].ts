import type { Request, Response } from "express";
import { renderPage, escapeHtml } from "@utils/render";
import { sanitizeUserText } from "@/utils/textFilter";
import { renderMarketplaceNetworkNav } from "@/utils/marketplaceNavigation";
import { getMarketplaceDiscordLoginUrl, renderMarketplaceSignInPrompt } from "@/services/AuthService/marketplaceAccess";
import { UI_ICONS } from "@/utils/streamlineIcons";
import { buildViewContext } from "@/views/_context";
import { load as loadAssetDetail, type AssetDetailViewData } from "@/views/marketplace/assets/[id]";
import { renderMarketplaceRateLimit } from "../_publicRead";
import { AM_ICONS, ASSET_MARKET_VERSION, renderAssetRail } from "./_cards";

const formatPrice = (priceUsd?: number | null) => {
    if (typeof priceUsd === "number") {
        return `$${priceUsd.toFixed(2)}`;
    }
    return "Price on request";
};

export async function GET(req: Request, res: Response) {
    const result = await loadAssetDetail(buildViewContext(req));
    if (result.kind !== "view") {
        if (result.status === 429) return renderMarketplaceRateLimit(res, result);
        return res.status(result.status).send(
            renderPage({
                title: "Asset not found",
                ...result.shell,
                body: `<section class="panel"><h2>Asset not found</h2></section>`,
            }),
        );
    }
    const { shell, data } = result.envelope;
    const { listing, viewer, detailSignInRedirect, decoration, heroImage, mediaUrls,
        ratingAverage, soldCount, sellerPremium, sellerVerified, sellerName, sellerHref,
        sellerPortfolioUrl, sellerFilter, moreFromSeller, similarAssets, canDiscuss,
        isOwner, canRemoveListing, purchase, fileCount, downloads } = data;
    const signedIn = Boolean(shell.sessionUser);
    const safeTitle = sanitizeUserText(listing.title ?? "Untitled Asset");
    const safeDescription = sanitizeUserText(listing.description ?? "");
    const descriptionHtml = escapeHtml(safeDescription).replace(
        /\n/g,
        "<br />",
    );
    const compareAt = listing.compareAtUsd
        ? `$${listing.compareAtUsd.toFixed(2)}`
        : null;
    const decorationStyle = decoration
        ? ` style="--decoration-accent:${escapeHtml(
              decoration.accent,
          )};--decoration-bg:${escapeHtml(decoration.background)}"`
        : "";
    const tags = listing.tags?.length
        ? listing.tags
              .map(
                  (tag) =>
                      `<span class="badge neutral">${escapeHtml(tag)}</span>`,
              )
              .join("")
        : "";
    const contributors = listing.contributors?.length
        ? listing.contributors
              .map(
                  (name) =>
                      `<span class="badge neutral">${escapeHtml(name)}</span>`,
              )
              .join("")
        : "";
    const specRows = [
        listing.sku
            ? `<div><dt>SKU</dt><dd>${escapeHtml(listing.sku)}</dd></div>`
            : "",
        listing.assetType
            ? `<div><dt>Type</dt><dd>${escapeHtml(listing.assetType)}</dd></div>`
            : "",
        listing.category
            ? `<div><dt>Category</dt><dd>${escapeHtml(listing.category)}</dd></div>`
            : "",
        listing.version
            ? `<div><dt>Version</dt><dd>${escapeHtml(listing.version)}</dd></div>`
            : "",
    ]
        .filter(Boolean)
        .join("");
    const detailBlocks = [
        { label: "What's included", value: listing.includedItems },
        { label: "Requirements", value: listing.requirements },
        { label: "Compatibility", value: listing.compatibility },
        { label: "Import instructions", value: listing.importInstructions },
        { label: "License terms", value: listing.licenseTerms },
    ]
        .filter((item) => item.value)
        .map((item) => {
            const safeValue = sanitizeUserText(item.value ?? "");
            const safeValueHtml = escapeHtml(safeValue).replace(
                /\n/g,
                "<br />",
            );
            return `
                <div class="asset-detail-block">
                    <h3>${escapeHtml(item.label)}</h3>
                    <p>${safeValueHtml}</p>
                </div>
            `;
        })
        .join("");
    const renderCommunityIdentity = (info: { name: string; avatarUrl: string | null }) => {
        const initial = escapeHtml((info.name.trim()[0] || "M").toUpperCase());
        const avatar = info.avatarUrl
            ? `<img class="community-avatar" src="${escapeHtml(
                  info.avatarUrl,
              )}" alt="" loading="lazy" />`
            : `<span class="community-avatar community-avatar--fallback" aria-hidden="true">${initial}</span>`;
        return { avatar, name: escapeHtml(info.name) };
    };

    const reviewBlocks = listing.buyerReviews?.length
        ? listing.buyerReviews
              .map((review) => {
                  const safeBody = escapeHtml(
                      review.body,
                  );
                  const reviewedAt = review.createdAt
                      ? new Date(review.createdAt).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                        })
                      : "";
                  const who = renderCommunityIdentity(review.author);
                  const stars = [1, 2, 3, 4, 5]
                      .map(
                          (i) =>
                              `<span class="community-star${i <= Number(review.score) ? " is-on" : ""}">${AM_ICONS.star}</span>`,
                      )
                      .join("");
                  return `
                    <article class="community-entry" data-review data-score="${Number(review.score)}" data-ts="${review.createdAt ? new Date(review.createdAt).getTime() : 0}">
                        <div class="community-entry-head u-row-10">
                            ${who.avatar}
                            <div class="community-entry-id">
                                <strong>${who.name}</strong>
                                <span class="community-stars" aria-label="${Number(review.score)} out of 5">${stars}</span>
                            </div>
                            <span class="community-verified">Verified purchase</span>
                        </div>
                        <p>${safeBody}</p>
                        ${reviewedAt ? `<span class="subtle community-date">${escapeHtml(reviewedAt)}</span>` : ""}
                    </article>
                  `;
              })
              .join("")
        : `<div class="community-empty">
                <strong>No reviews yet</strong>
                <p>Reviews appear here once verified buyers rate this asset.</p>
            </div>`;
    const renderCommentEntry = (comment: AssetDetailViewData["listing"]["comments"][number]) => {
        const safeBody = escapeHtml(comment.body);
        const createdAt = new Date(comment.createdAt).toLocaleDateString(
            "en-US",
            { month: "short", day: "numeric", year: "numeric" },
        );
        const who = renderCommunityIdentity(comment.author);
        const { upvotes: voteCount, hasVoted } = comment;
        return `
            <article class="community-entry${comment.parentId ? " community-entry--reply" : ""}" data-comment-id="${escapeHtml(
                comment.id,
            )}">
                <div class="community-entry-head u-row-10">
                    ${who.avatar}
                    <div class="community-entry-id">
                        <strong>${who.name}${comment.isSeller ? ` <span class="am-qa-flag">Seller</span>` : ""}</strong>
                        <span class="subtle community-date">${escapeHtml(createdAt)}</span>
                    </div>
                </div>
                <p>${safeBody}</p>
                <div class="community-entry-actions">
                    <button type="button" class="community-upvote${hasVoted ? " is-active" : ""}" data-upvote data-comment-id="${escapeHtml(
                        comment.id,
                    )}" aria-pressed="${hasVoted ? "true" : "false"}"${signedIn ? "" : " disabled"} aria-label="Upvote" data-vd-tip="${signedIn ? "Upvote" : "Sign in to upvote"}">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5l6 7h-4v7h-4v-7H6l6-7z"/></svg>
                        <span class="community-upvote-count">${voteCount}</span>
                    </button>
                    ${
                        canDiscuss
                            ? `<button type="button" class="vd-iconbtn vd-iconbtn--sm" data-reply data-comment-id="${escapeHtml(
                                  comment.parentId ?? comment.id,
                              )}" data-reply-author="${who.name}" aria-label="Reply" data-vd-tip="Reply">${UI_ICONS.reply}</button>`
                            : ""
                    }
                </div>
            </article>
        `;
    };
    const allComments = listing.comments ?? [];
    const topLevelComments = allComments.filter((comment) => !comment.parentId);
    const repliesByParent = new Map<string, typeof allComments>();
    for (const comment of allComments) {
        if (!comment.parentId) continue;
        const bucket = repliesByParent.get(comment.parentId) ?? [];
        bucket.push(comment);
        repliesByParent.set(comment.parentId, bucket);
    }
    const commentBlocks = topLevelComments.length
        ? topLevelComments
              .map((comment) => {
                  const replies = (repliesByParent.get(comment.id) ?? [])
                      .map((reply) => renderCommentEntry(reply))
                      .join("");
                  return `<div class="community-thread">${renderCommentEntry(comment)}${
                      replies
                          ? `<div class="community-thread-replies">${replies}</div>`
                          : ""
                  }</div>`;
              })
              .join("")
        : `<div class="community-empty">
                <strong>No questions yet</strong>
                <p>Be the first to ask about compatibility, updates, or licensing.</p>
            </div>`;
    const downloadLinks =
        downloads.length
            ? downloads
                  .map(
                      (file) => `
                        <a class="ghost-button" href="/api/marketplace/assets/files/${escapeHtml(
                            file.id,
                        )}">${escapeHtml(file.originalName ?? file.fileName ?? "Download asset")}</a>
                    `,
                  )
                  .join("")
            : "";

    const galleryUrls = Array.from(
        new Set(
            [
                heroImage,
                ...mediaUrls,
            ].filter((url): url is string => Boolean(url)),
        ),
    );
    const ratingRound = ratingAverage ? Math.round(ratingAverage) : 0;
    const starsHtml = [1, 2, 3, 4, 5]
        .map(
            (i) =>
                `<span class="asset-star${i <= ratingRound ? " is-on" : ""}">${AM_ICONS.star}</span>`,
        )
        .join("");
    const reviewCount = listing.buyerReviews?.length ?? 0;
    const sellerInitial = escapeHtml((sellerName.trim()[0] || "V").toUpperCase());
    const galleryThumbs = galleryUrls
        .map(
            (url, index) =>
                `<button type="button" class="asset-pdp-thumb${index === 0 ? " is-active" : ""}" data-gallery-thumb data-src="${escapeHtml(
                    url,
                )}" aria-label="Preview ${index + 1}"><img src="${escapeHtml(url)}" alt="" /></button>`,
        )
        .join("");
    // Buyer-decision facts always render, with honest fallbacks when the
    // seller left them blank. There is no support-terms field on the listing
    // yet, so the Support row routes to the public Q&A instead of inventing a
    // promise the seller never made.
    const notSpecified = `<span class="subtle">Not specified &mdash; ask the seller</span>`;
    const metaRows = [
        listing.category
            ? `<div class="asset-pdp-meta-row"><dt>Category</dt><dd>${escapeHtml(listing.category)}</dd></div>`
            : "",
        listing.assetType
            ? `<div class="asset-pdp-meta-row"><dt>Type</dt><dd>${escapeHtml(listing.assetType)}</dd></div>`
            : "",
        `<div class="asset-pdp-meta-row"><dt>Version</dt><dd>${
            listing.version ? escapeHtml(listing.version) : notSpecified
        }</dd></div>`,
        `<div class="asset-pdp-meta-row"><dt>License</dt><dd>${
            listing.licenseTerms
                ? `<a href="#am-details">Custom seller terms</a>`
                : "Standard VinDevs asset license"
        }</dd></div>`,
        `<div class="asset-pdp-meta-row"><dt>Compatibility</dt><dd>${
            listing.compatibility
                ? escapeHtml(sanitizeUserText(listing.compatibility))
                : notSpecified
        }</dd></div>`,
        `<div class="asset-pdp-meta-row"><dt>Support</dt><dd><a href="#am-qa">Ask the seller in Q&amp;A</a></dd></div>`,
        fileCount
            ? `<div class="asset-pdp-meta-row"><dt>Files</dt><dd>${fileCount} file${fileCount === 1 ? "" : "s"}</dd></div>`
            : "",
    ]
        .filter(Boolean)
        .join("");
    // ---- buying-confidence data: evidence beats prose --------------------
    const reviewDistribution = [5, 4, 3, 2, 1].map((score) => ({
        score,
        count: (listing.buyerReviews ?? []).filter(
            (review) => Number(review.score) === score,
        ).length,
    }));
    const answeredCount = topLevelComments.filter((comment) =>
        (repliesByParent.get(comment.id) ?? []).some(
            (reply) => reply.isSeller,
        ),
    ).length;
    const questionCount = topLevelComments.length;
    const listedStamp = listing.approvedAt ?? listing.createdAt;
    const updatedLabel = listedStamp
        ? new Date(listedStamp).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
          })
        : null;

    const relatedRails = [
        moreFromSeller.length >= 2
            ? renderAssetRail({
                  key: "seller-more",
                  title: `More from ${sellerName}`,
                  subtitle: "Same hands, different work.",
                  listings: moreFromSeller,
                  // `sellerId` is a snowflake; omitted for public viewers.
                  seeAllParams: sellerFilter,
              })
            : "",
        similarAssets.length >= 2
            ? renderAssetRail({
                  key: "similar",
                  title: `Similar in ${listing.category ?? "this lane"}`,
                  subtitle: "Compare before you commit.",
                  listings: similarAssets,
                  seeAllParams: listing.category
                      ? `category=${encodeURIComponent(listing.category)}`
                      : undefined,
              })
            : "",
    ]
        .filter(Boolean)
        .join("");

    const sectionNav = [
        { href: "#am-overview", label: "Overview" },
        specRows || detailBlocks
            ? { href: "#am-details", label: "Details" }
            : null,
        {
            href: "#am-qa",
            label: questionCount
                ? `Q&A (${questionCount})`
                : "Q&A",
        },
        {
            href: "#am-reviews",
            label: reviewCount ? `Reviews (${reviewCount})` : "Reviews",
        },
        relatedRails ? { href: "#am-related", label: "Related" } : null,
    ]
        .filter((entry): entry is { href: string; label: string } =>
            Boolean(entry),
        )
        .map(
            (entry) =>
                `<a href="${entry.href}" data-section-jump>${escapeHtml(entry.label)}</a>`,
        )
        .join("");

    const trustRibbon = [
        soldCount
            ? `<span class="am-trust__item">${AM_ICONS.check}${soldCount} sold</span>`
            : "",
        updatedLabel
            ? `<span class="am-trust__item">${AM_ICONS.clock}Updated ${escapeHtml(updatedLabel)}</span>`
            : "",
        answeredCount
            ? `<a href="#am-qa"><span class="am-trust__item">${AM_ICONS.spark}${answeredCount} question${answeredCount === 1 ? "" : "s"} answered by the seller</span></a>`
            : "",
    ]
        .filter(Boolean)
        .join("");

    const reviewSummary = reviewCount
        ? `<div class="am-revsum">
                <div class="am-revsum__score">
                    <strong>${(ratingAverage ?? 0).toFixed(1)}</strong>
                    <span class="am-stars" aria-label="${(ratingAverage ?? 0).toFixed(1)} out of 5">${[1, 2, 3, 4, 5]
                        .map(
                            (i) =>
                                `${AM_ICONS.star.replace('aria-hidden="true"', `aria-hidden="true" class="${i <= Math.round(ratingAverage ?? 0) ? "is-on" : ""}"`)}`,
                        )
                        .join("")}</span>
                    <small>${reviewCount} verified purchase${reviewCount === 1 ? "" : "s"}</small>
                </div>
                <div class="am-revsum__bars">
                    ${reviewDistribution
                        .map(
                            (entry) => `<div class="am-revbar">
                                <span>${entry.score}</span>
                                <span class="am-revbar__track"><span class="am-revbar__fill" style="width:${reviewCount ? Math.round((entry.count / reviewCount) * 100) : 0}%"></span></span>
                                <span>${entry.count}</span>
                            </div>`,
                        )
                        .join("")}
                </div>
            </div>`
        : "";

    const body = `
        <link rel="stylesheet" href="/ux/asset-market.css?v=${ASSET_MARKET_VERSION}" />
        ${renderMarketplaceNetworkNav("assets")}
        <div class="asset-detail-page asset-detail-page--pdp"${decorationStyle}>
        <div class="asset-pdp">
            <div class="asset-pdp-gallery">
                <div class="asset-pdp-stage${decoration ? " decorated" : ""}">
                    ${
                        decoration
                            ? `<div class="asset-deco-layer" id="asset-detail-deco" data-preview="${escapeHtml(decoration.preview ?? "")}" aria-hidden="true"></div>`
                            : ""
                    }
                    ${
                        galleryUrls.length
                            ? `<img id="asset-pdp-main" class="asset-pdp-main" src="${escapeHtml(galleryUrls[0])}" alt="${escapeHtml(safeTitle)}" />`
                            : `<div class="asset-thumb-fallback">No preview available</div>`
                    }
                    ${
                        galleryUrls.length > 1
                            ? `<button type="button" class="asset-pdp-nav asset-pdp-nav--prev" data-gallery-prev aria-label="Previous image" data-vd-tip="Previous image">${AM_ICONS.arrowLeft}</button><button type="button" class="asset-pdp-nav asset-pdp-nav--next" data-gallery-next aria-label="Next image" data-vd-tip="Next image">${AM_ICONS.arrowRight}</button>`
                            : ""
                    }
                    ${
                        listing.watermarkUrl
                            ? `<div class="asset-card-watermark asset-watermark-image"><img src="${escapeHtml(
                                  listing.watermarkUrl,
                              )}" alt="" /></div>`
                            : listing.watermarkText
                              ? `<div class="asset-card-watermark">${escapeHtml(listing.watermarkText)}</div>`
                              : ""
                    }
                </div>
                ${galleryUrls.length > 1 ? `<div class="asset-pdp-thumbs">${galleryThumbs}</div>` : ""}
            </div>

            <aside class="asset-pdp-buybox">
                <div class="asset-pdp-headline u-stack-10">
                    <div class="asset-pdp-eyebrow">
                        <span class="asset-pdp-cat">${escapeHtml(listing.category ?? "Asset")}</span>
                        ${
                            reviewCount
                                ? `<span class="asset-pdp-stars" data-vd-tip="${(ratingAverage ?? 0).toFixed(1)} out of 5">${starsHtml}<em>${reviewCount} review${reviewCount === 1 ? "" : "s"}</em></span>`
                                : // No grey zero-star row: a rating renders only once one exists.
                                  `<span class="asset-pdp-stars asset-pdp-stars--none"><em>No reviews yet</em></span>`
                        }
                    </div>
                    <h1>${escapeHtml(safeTitle)}</h1>
                    ${decoration ? `<span class="decoration-pill">Styled: ${escapeHtml(decoration.label)}</span>` : ""}
                    ${trustRibbon ? `<div class="am-trust">${trustRibbon}</div>` : ""}
                </div>

                <${sellerHref ? "a" : "div"} class="asset-pdp-seller"${sellerHref ? ` href="${escapeHtml(sellerHref)}"` : ""}>
                    <span class="asset-pdp-seller-avatar" aria-hidden="true">${sellerInitial}</span>
                    <span class="asset-pdp-seller-info u-stack-2">
                        <strong>${escapeHtml(sellerName)}</strong>
                        <span>${[
                            sellerVerified
                                ? "Verified seller"
                                : sellerPremium
                                  ? "Premium seller"
                                  : "Reviewed listing",
                            // Only print a review count once there is one.
                            reviewCount
                                ? `${reviewCount} review${reviewCount === 1 ? "" : "s"}`
                                : null,
                        ]
                            .filter(Boolean)
                            .join(" - ")}</span>
                    </span>
                    ${sellerVerified ? `<span class="asset-pdp-seller-badge" data-vd-tip="Verified seller">${AM_ICONS.check}</span>` : ""}
                </${sellerHref ? "a" : "div"}>

                <div class="asset-pdp-purchase">
                    <div class="asset-pdp-price">
                        <strong>${escapeHtml(formatPrice(listing.priceUsd))}</strong>
                        ${compareAt ? `<span class="asset-price-compare">${escapeHtml(compareAt)}</span>` : ""}
                    </div>
                    <div class="asset-pdp-cta">
                        ${
                            purchase
                                ? // Ownership beats everything: never invite a
                                  // duplicate purchase of an owned asset.
                                  `<span class="asset-pdp-owned">${AM_ICONS.check}You own this asset</span>${
                                      downloadLinks
                                          ? `<a class="apply-button asset-pdp-buy" href="#am-downloads">Go to downloads</a>`
                                          : ""
                                  }`
                                : typeof listing.priceUsd !== "number"
                                  ? // The price block already says "Price on
                                    // request"; the CTA routes to a real path
                                    // (Q&A) instead of repeating the label.
                                    `<a class="apply-button asset-pdp-buy" href="#am-qa">Ask about pricing</a>`
                                  : viewer.canInteract
                                    ? `<button class="apply-button asset-pdp-buy" data-add-to-cart data-id="${escapeHtml(
                                          listing.id,
                                      )}">Add to cart</button>`
                                    : // Checkout needs a real buyer account, so the
                                      // sign-in step happens here, not before browsing.
                                      `<a class="apply-button asset-pdp-buy" href="${escapeHtml(
                                          getMarketplaceDiscordLoginUrl(
                                              detailSignInRedirect,
                                          ),
                                      )}">Sign in to buy</a>`
                        }
                        <button type="button" class="ghost-button asset-pdp-browse am-pdp-save" data-save-toggle data-id="${escapeHtml(
                            listing.id,
                        )}" aria-label="Save this asset" aria-pressed="false" data-vd-tip="Save">${AM_ICONS.heart}</button>
                        <a class="ghost-button asset-pdp-browse" href="/marketplace/assets" aria-label="Browse more assets" data-vd-tip="Browse more assets">${AM_ICONS.cart}</a>
                    </div>
                </div>

                <div class="asset-pdp-features">
                    <div class="asset-pdp-feature">
                        <span class="asset-pdp-feature-ico">${AM_ICONS.shield}</span>
                        <span><strong>Buyer protection</strong><small>Payouts are held for 7 days and disputes pause release while staff review. Report window: 7 days from purchase.</small></span>
                    </div>
                    <div class="asset-pdp-feature">
                        <span class="asset-pdp-feature-ico">${AM_ICONS.bolt}</span>
                        <span><strong>Instant delivery</strong><small>Your files unlock the moment checkout completes.</small></span>
                    </div>
                </div>

                ${metaRows ? `<dl class="asset-pdp-meta">${metaRows}</dl>` : ""}

                ${tags ? `<div class="asset-pdp-tags u-row-8">${tags}</div>` : ""}

                <div class="asset-pdp-owner-actions vd-toolbar">
                    ${
                        isOwner
                            ? `<a class="vd-iconbtn vd-iconbtn--box" href="/marketplace/assets/create?listing=${encodeURIComponent(
                                  listing.id,
                              )}" aria-label="Edit listing" data-vd-tip="Edit listing">${UI_ICONS.edit}</a>`
                            : ""
                    }
                    ${
                        !isOwner && viewer.canInteract
                            ? `<button class="vd-iconbtn vd-iconbtn--box" id="asset-report"${
                                  purchase
                                      ? ` data-purchase-id="${escapeHtml(purchase.id)}"`
                                      : ""
                              } data-listing-id="${escapeHtml(
                                  listing.id,
                              )}" aria-label="Report issue" data-vd-tip="Report issue">${UI_ICONS.warning}</button>`
                            : ""
                    }
                    ${
                        canRemoveListing
                            ? `<button class="vd-iconbtn vd-iconbtn--box vd-iconbtn--danger" id="asset-remove" data-asset-id="${escapeHtml(
                                  listing.id,
                              )}" aria-label="Remove asset" data-vd-tip="Remove asset">${UI_ICONS.trash}</button>`
                            : ""
                    }
                </div>
            </aside>
        </div>
        ${
            decoration
                ? `<script>
            (() => {
                const pack = ${JSON.stringify({
                    id: decoration.id,
                    preview: decoration.preview ?? null,
                    accent: decoration.accent,
                    background: decoration.background,
                    motion: decoration.motion ?? "drift",
                    label: decoration.label,
                }).replace(/</g, "\\u003c")};
                const mountDecoration = () => {
                    const layer = document.getElementById("asset-detail-deco");
                    const VinFX = window.VinDecoFX;
                    if (!layer || !VinFX || typeof VinFX.buildLayers !== "function") return;
                    const markup = VinFX.buildLayers(pack);
                    if (markup) {
                        layer.innerHTML = markup;
                        VinFX.mountIn(layer);
                    }
                };
                if (document.readyState === "loading") {
                    document.addEventListener("DOMContentLoaded", mountDecoration, { once: true });
                } else {
                    mountDecoration();
                }
            })();
        </script>`
                : ""
        }

        <nav class="am-sectionnav" aria-label="Sections on this page">${sectionNav}</nav>

        <div class="asset-detail-main asset-pdp-body">

        <section class="panel asset-pdp-about" id="am-overview">
            <h2>About this asset</h2>
            <p class="asset-detail-description">${descriptionHtml}</p>
            ${
                sellerPortfolioUrl
                    ? `<a class="ghost-button" href="${escapeHtml(
                          sellerPortfolioUrl,
                      )}">View seller portfolio</a>`
                    : ""
            }
        </section>

        ${
            downloadLinks
                ? `
        <section class="panel asset-downloads" id="am-downloads">
            <h2>Your downloads</h2>
            <p class="subtle">You have purchase access to these files. Report window: 7 days from purchase.</p>
            <div class="asset-detail-actions">${downloadLinks}</div>
        </section>
        `
                : ""
        }

        ${
            mediaUrls.length > 1
                ? `
        <section class="panel asset-gallery">
            <h2>Gallery</h2>
            <div class="asset-gallery-grid">
                ${mediaUrls
                    .map((url) => {
                        return url
                            ? `<img src="${escapeHtml(url)}" alt="" />`
                            : "";
                    })
                    .join("")}
            </div>
        </section>
        `
                : ""
        }

        ${
            specRows
                ? `
        <section class="panel" id="am-details">
            <h2>Asset specs</h2>
            <dl class="asset-spec-grid">${specRows}</dl>
        </section>
        `
                : ""
        }

        ${
            detailBlocks
                ? `
        <section class="panel asset-detail-blocks u-stack-18"${specRows ? "" : ` id="am-details"`}>
            <h2>Details</h2>
            <div class="asset-detail-grid">
                ${detailBlocks}
            </div>
        </section>
        `
                : ""
        }

        <section class="panel asset-public-reviews" id="am-qa">
            <h2>Questions &amp; answers</h2>
            <p class="subtle">${
                questionCount
                    ? `${questionCount} question${questionCount === 1 ? "" : "s"}${answeredCount ? ` - ${answeredCount} answered by the seller` : ""}. Ask before you buy, answers stay public for the next buyer.`
                    : "Ask about compatibility, updates, or licensing before you buy. Answers stay public for the next buyer."
            }</p>
            <div class="community-list">${commentBlocks}</div>
            ${
                viewer.isPublic && listing.status === "APPROVED"
                    ? renderMarketplaceSignInPrompt({
                          redirectTo: detailSignInRedirect,
                          heading: "Sign in to ask a question",
                          body: "Questions and answers stay public for the next buyer. Posting one needs a signed-in Discord account.",
                          actionLabel: "Sign in with Discord",
                          secondaryHref: "/marketplace/assets",
                          secondaryLabel: "Keep browsing",
                      })
                    : ""
            }
            ${
                signedIn && listing.status === "APPROVED"
                    ? `
                <form id="asset-comment-form" class="asset-review-form">
                    <input type="hidden" name="parentId" value="" />
                    <div id="asset-reply-context" class="asset-reply-context" hidden>
                        <span>Replying to <strong id="asset-reply-author"></strong></span>
                        <button type="button" class="vd-iconbtn vd-iconbtn--sm" id="asset-reply-cancel" aria-label="Cancel reply" data-vd-tip="Cancel reply">${UI_ICONS.close}</button>
                    </div>
                    <label class="form-field">
                        <span>Ask a question</span>
                        <textarea name="body" rows="3" placeholder="Ask about compatibility, updates, or licensing..." required></textarea>
                    </label>
                    <button class="apply-button" type="submit">Post question</button>
                    <p id="asset-comment-status" class="form-status" style="display:none;"></p>
                </form>
            `
                    : ""
            }
        </section>

        <section class="panel asset-public-reviews" id="am-reviews">
            <div class="am-revtools">
                <h2 style="margin:0;">Verified purchase reviews</h2>
                ${
                    reviewCount > 1
                        ? `<div class="vd-seg" role="group" aria-label="Sort reviews">
                            <button type="button" data-review-sort="recent" aria-pressed="true"><span class="vd-seg__label">Recent</span></button>
                            <button type="button" data-review-sort="high" aria-pressed="false"><span class="vd-seg__label">Highest</span></button>
                            <button type="button" data-review-sort="low" aria-pressed="false"><span class="vd-seg__label">Lowest</span></button>
                        </div>`
                        : ""
                }
            </div>
            ${reviewSummary}
            <div class="community-list" id="am-review-list">${reviewBlocks}</div>
            ${
                purchase && !purchase.hasReview
                    ? `
                <form id="asset-review-form" class="asset-review-form">
                    <h3>Review this asset</h3>
                    <label class="form-field">
                        <span>Score</span>
                        <select name="score" data-select-panel required>
                            <option value="" disabled selected>Choose a score</option>
                            <option value="5">5 - Excellent</option>
                            <option value="4">4 - Good</option>
                            <option value="3">3 - Okay</option>
                            <option value="2">2 - Poor</option>
                            <option value="1">1 - Bad</option>
                        </select>
                    </label>
                    <label class="form-field">
                        <span>Review</span>
                        <textarea name="body" rows="4" placeholder="What should buyers know?" required></textarea>
                    </label>
                    <button class="apply-button" type="submit">Publish review</button>
                    <p id="asset-review-status" class="form-status" style="display:none;"></p>
                </form>
            `
                    : purchase?.hasReview
                      ? `<p class="subtle">You already reviewed this purchase.</p>`
                      : ""
            }
        </section>

        ${
            listing.previewModelUrl
                ? `
        <section class="panel">
            <h2>Preview model</h2>
            <a class="ghost-button" href="${escapeHtml(
                listing.previewModelUrl,
            )}" target="_blank" rel="noopener">Open 3D preview</a>
        </section>
        `
                : ""
        }

        ${
            contributors
                ? `
        <section class="panel asset-contributors">
            <h2>Contributors</h2>
            <div class="asset-card-tags u-row-8">${contributors}</div>
            ${
                listing.consentStatement
                    ? `<p class="subtle" style="margin-top:12px;">${escapeHtml(
                          listing.consentStatement,
                      )}</p>`
                    : ""
            }
        </section>
        `
                : ""
        }
        </div>

        ${
            relatedRails
                ? `<div class="am-pdp-rails" id="am-related">${relatedRails}</div>`
                : ""
        }
        </div>

        <div class="am-lightbox" id="am-lightbox" role="dialog" aria-modal="true" aria-label="Image preview" hidden>
            <button type="button" class="am-lightbox__close" data-lightbox-close aria-label="Close preview" data-vd-tip="Close">×</button>
            <button type="button" class="am-lightbox__nav am-lightbox__nav--prev" data-lightbox-prev aria-label="Previous image" data-vd-tip="Previous image">${AM_ICONS.arrowLeft}</button>
            <img id="am-lightbox-img" src="" alt="" />
            <button type="button" class="am-lightbox__nav am-lightbox__nav--next" data-lightbox-next aria-label="Next image" data-vd-tip="Next image">${AM_ICONS.arrowRight}</button>
            <span class="am-lightbox__count" id="am-lightbox-count"></span>
        </div>

        <div class="am-toast" id="am-toast" role="status"></div>

        <div id="asset-report-modal" class="modal" role="dialog" aria-modal="true" aria-label="Report an issue" hidden>
            <div class="modal-backdrop"></div>
            <div class="modal-content">
                <button class="modal-close" type="button">&times;</button>
                <h3>Report an issue</h3>
                <form id="asset-report-form" data-listing-id="${escapeHtml(listing.id)}">
                    <label class="form-field">
                        <span>Reason</span>
                        <textarea name="reason" rows="4" placeholder="Explain the issue." required></textarea>
                    </label>
                    <div style="display:flex;gap:12px;align-items:center;">
                        <button class="apply-button" type="submit">Send report</button>
                        <button class="ghost-button" type="button" id="asset-report-cancel">Cancel</button>
                    </div>
                    <p id="asset-report-status" class="form-status" style="display:none;"></p>
                </form>
            </div>
        </div>
        ${
            canRemoveListing
                ? `
        <script>
            (() => {
                const removeButton = document.getElementById("asset-remove");
                if (!removeButton) return;
                removeButton.addEventListener("click", async () => {
                    const listingId = removeButton.getAttribute("data-asset-id");
                    if (!listingId) return;
                    const reason = (await window.VinDialog.prompt({
                        title: "Remove listing",
                        label: "Removal reason",
                        multiline: true,
                    })) || "";
                    if (!reason.trim().length) {
                        void window.VinDialog.alert({
                            title: "Removal reason required",
                            body: "Removal reason is required.",
                            tone: "danger",
                        });
                        return;
                    }
                    removeButton.setAttribute("disabled", "true");
                    try {
                        const response = await fetch("/api/staff/assets/listings/" + encodeURIComponent(listingId), {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "same-origin",
                            body: JSON.stringify({ action: "remove", reason: reason.trim() }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "Removal failed.");
                        }
                        window.location.href = "/marketplace/assets";
                    } catch (error) {
                        void window.VinDialog.alert({
                            title: "Removal failed",
                            body: error && error.message ? error.message : "Removal failed.",
                            tone: "danger",
                        });
                        removeButton.removeAttribute("disabled");
                    }
                });
            })();
        </script>
        `
                : ""
        }

        <script>
            (() => {
                const reportButton = document.getElementById("asset-report");
                const reportModal = document.getElementById("asset-report-modal");
                const reportForm = document.getElementById("asset-report-form");
                const reportCancel = document.getElementById("asset-report-cancel");
                const reportStatus = document.getElementById("asset-report-status");

                // Status colors come from asset-market.css via data-state, so
                // the palette lives in one place with the design tokens.
                const setStatus = (message, tone) => {
                    if (!reportStatus) return;
                    reportStatus.textContent = message || "";
                    reportStatus.style.display = message ? "block" : "none";
                    reportStatus.setAttribute("data-state", tone || "info");
                };

                // ---- dialog focus management ----
                // Both dialogs on this page (report modal, lightbox) save the
                // trigger, move focus in, keep Tab inside, and restore focus on
                // close. Closed dialogs carry [hidden] so they leave the
                // accessibility tree instead of lingering invisibly.
                const FOCUSABLE = "a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])";
                const trapDialogTab = (dialog, event) => {
                    const nodes = Array.from(dialog.querySelectorAll(FOCUSABLE))
                        .filter((el) => !el.hidden && el.getClientRects().length);
                    if (!nodes.length) return;
                    const first = nodes[0];
                    const last = nodes[nodes.length - 1];
                    if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
                        event.preventDefault();
                        last.focus();
                    } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
                        event.preventDefault();
                        first.focus();
                    }
                };

                // The shell stylesheet shows modals via .modal.active (an
                // "open" class alone leaves it invisible).
                let reportTrigger = null;
                const openReportModal = () => {
                    if (!reportModal) return;
                    reportTrigger = document.activeElement;
                    reportModal.hidden = false;
                    reportModal.classList.add("active", "open");
                    const field = reportModal.querySelector("textarea[name='reason']") || reportModal.querySelector(".modal-close");
                    if (field) field.focus();
                };
                const closeReportModal = () => {
                    if (!reportModal) return;
                    reportModal.classList.remove("active", "open");
                    reportModal.hidden = true;
                    if (reportTrigger && typeof reportTrigger.focus === "function") reportTrigger.focus();
                    reportTrigger = null;
                };

                if (reportButton && reportModal) {
                    reportButton.addEventListener("click", openReportModal);
                }
                if (reportCancel && reportModal) {
                    reportCancel.addEventListener("click", closeReportModal);
                }
                reportModal?.querySelector(".modal-close")?.addEventListener("click", closeReportModal);
                reportModal?.querySelector(".modal-backdrop")?.addEventListener("click", closeReportModal);
                document.addEventListener("keydown", (event) => {
                    if (!reportModal || reportModal.hidden) return;
                    if (event.key === "Escape") closeReportModal();
                    else if (event.key === "Tab") trapDialogTab(reportModal, event);
                });

                // Discord "Report" buttons deep-link to this page with #report.
                const maybeOpenFromHash = () => {
                    if (window.location.hash === "#report") {
                        openReportModal();
                    }
                };
                maybeOpenFromHash();
                window.addEventListener("hashchange", maybeOpenFromHash);

                reportForm?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    const purchaseId = reportButton?.getAttribute("data-purchase-id");
                    const listingId =
                        reportButton?.getAttribute("data-listing-id") ||
                        reportForm.getAttribute("data-listing-id");
                    if (!purchaseId && !listingId) return;
                    setStatus("Submitting report...", "info");

                    try {
                        const payload = Object.fromEntries(new FormData(reportForm));
                        if (purchaseId) {
                            payload.purchaseId = purchaseId;
                        } else {
                            payload.listingId = listingId;
                        }
                        const response = await fetch("/api/marketplace/assets/report", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify(payload),
                        });
                        const result = await response.json().catch(() => null);
                        if (!response.ok || !result?.success) {
                            throw new Error(result?.error || "Failed to send report.");
                        }
                        setStatus("Report sent. Staff will follow up in your ticket.", "success");
                        setTimeout(() => {
                            closeReportModal();
                            window.location.href = "/tickets/" + result.ticketId;
                        }, 1200);
                    } catch (error) {
                        setStatus(error?.message || "Failed to submit report.", "error");
                    }
                });

                // ---- cart: stay on the page, morph the button, offer checkout ----
                const CART_KEY = "vindevs.assetCart";
                const CART_META_KEY = "vindevs.assetCartMeta";
                const readCart = () => {
                    try {
                        const parsed = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
                        return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
                    } catch (error) { return []; }
                };
                const rememberMeta = (meta) => {
                    if (!meta || !meta.id) return;
                    try {
                        const store = JSON.parse(localStorage.getItem(CART_META_KEY) || "{}") || {};
                        store[meta.id] = meta;
                        localStorage.setItem(CART_META_KEY, JSON.stringify(store));
                    } catch (error) { /* quota, checkout re-validates anyway */ }
                };
                const LISTING_META = ${JSON.stringify({
                    id: listing.id,
                    title: safeTitle,
                    priceUsd: listing.priceUsd ?? null,
                    thumbnailUrl: heroImage,
                    category: listing.category ?? "Asset",
                    assetType: listing.assetType ?? "Download",
                }).replace(/</g, "\\u003c")};
                const RAIL_META = ${JSON.stringify(
                    Object.fromEntries(
                        [...moreFromSeller, ...similarAssets].map((entry) => [
                            entry.id,
                            {
                                id: entry.id,
                                title: entry.title,
                                priceUsd: entry.priceUsd,
                                thumbnailUrl: entry.thumbnailUrl,
                                category: entry.category ?? "Asset",
                                assetType: entry.assetType ?? "Download",
                            },
                        ]),
                    ),
                ).replace(/</g, "\\u003c")};

                // The buybox never renders Add to cart for an owned asset; this
                // guard keeps a stale quick-add (or console call) honest too.
                const OWNED = ${JSON.stringify(Boolean(purchase))};
                const addToCart = (listingId) => {
                    if (OWNED && listingId === LISTING_META.id) return;
                    const cart = readCart();
                    if (!cart.includes(listingId)) {
                        cart.push(listingId);
                        localStorage.setItem(CART_KEY, JSON.stringify(cart));
                    }
                    rememberMeta(listingId === LISTING_META.id ? LISTING_META : RAIL_META[listingId]);
                };
                const inCart = (listingId) => readCart().includes(listingId);

                const buyButton = document.querySelector("[data-add-to-cart]");
                const morphBuyButton = () => {
                    if (!buyButton) return;
                    if (inCart(buyButton.getAttribute("data-id"))) {
                        buyButton.textContent = "Go to checkout";
                        buyButton.setAttribute("data-in-cart", "1");
                    }
                };
                if (buyButton) {
                    buyButton.addEventListener("click", () => {
                        const listingId = buyButton.getAttribute("data-id") || LISTING_META.id;
                        if (buyButton.getAttribute("data-in-cart")) {
                            window.location.href = "/marketplace/assets?cart=open";
                            return;
                        }
                        addToCart(listingId);
                        morphBuyButton();
                        showToast("Added to cart", "Checkout", () => {
                            window.location.href = "/marketplace/assets?cart=open";
                        });
                    });
                    morphBuyButton();
                }

                document.querySelectorAll("[data-cart-quick]").forEach((button) => {
                    const syncQuickTip = () => {
                        const label = button.classList.contains("is-in") ? "View cart" : "Add to cart";
                        button.setAttribute("data-vd-tip", label);
                        button.setAttribute("aria-label", label);
                        button.setAttribute("aria-pressed", button.classList.contains("is-in") ? "true" : "false");
                    };
                    button.addEventListener("click", (event) => {
                        event.preventDefault();
                        const listingId = button.getAttribute("data-id");
                        if (!listingId) return;
                        if (button.classList.contains("is-in")) {
                            window.location.href = "/marketplace/assets?cart=open";
                            return;
                        }
                        addToCart(listingId);
                        button.classList.add("is-in");
                        syncQuickTip();
                        showToast("Added to cart", "Checkout", () => {
                            window.location.href = "/marketplace/assets?cart=open";
                        });
                    });
                    if (inCart(button.getAttribute("data-id"))) button.classList.add("is-in");
                    syncQuickTip();
                });

                // ---- saves (device-local wishlist, shared with the storefront) ----
                const SAVES_KEY = "vindevs.assetSaves";
                const readSaves = () => {
                    try {
                        const parsed = JSON.parse(localStorage.getItem(SAVES_KEY) || "[]");
                        return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
                    } catch (error) { return []; }
                };
                const syncSaves = () => {
                    const saves = readSaves();
                    document.querySelectorAll("[data-save-toggle]").forEach((button) => {
                        const on = saves.includes(button.getAttribute("data-id"));
                        button.classList.toggle("is-on", on);
                        button.setAttribute("aria-pressed", on ? "true" : "false");
                        // Keep the hover label truthful without touching the icon markup.
                        button.setAttribute("data-vd-tip", on ? "Saved" : "Save");
                    });
                };
                document.querySelectorAll("[data-save-toggle]").forEach((button) => {
                    button.addEventListener("click", (event) => {
                        event.preventDefault();
                        const listingId = button.getAttribute("data-id");
                        if (!listingId) return;
                        const saves = readSaves();
                        const index = saves.indexOf(listingId);
                        if (index === -1) {
                            saves.push(listingId);
                            button.classList.add("just-saved");
                            setTimeout(() => button.classList.remove("just-saved"), 360);
                            showToast("Saved on this device");
                        } else {
                            saves.splice(index, 1);
                        }
                        localStorage.setItem(SAVES_KEY, JSON.stringify(saves));
                        syncSaves();
                    });
                });
                syncSaves();

                // ---- toast ----
                const toastEl = document.getElementById("am-toast");
                let toastTimer = null;
                const showToast = (message, actionLabel, actionRun) => {
                    if (!toastEl) return;
                    toastEl.innerHTML = "";
                    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                    icon.setAttribute("viewBox", "0 0 24 24");
                    icon.innerHTML = '<path d="M5 12.5l4.2 4L19 7" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
                    toastEl.appendChild(icon);
                    const text = document.createElement("span");
                    text.textContent = message;
                    toastEl.appendChild(text);
                    if (actionLabel && actionRun) {
                        const action = document.createElement("button");
                        action.type = "button";
                        action.textContent = actionLabel;
                        action.addEventListener("click", actionRun);
                        toastEl.appendChild(action);
                    }
                    toastEl.classList.add("is-on");
                    clearTimeout(toastTimer);
                    toastTimer = setTimeout(() => toastEl.classList.remove("is-on"), 3200);
                };

                // ---- rails: paddle arrows ----
                document.querySelectorAll(".am-shelf").forEach((shelf) => {
                    const rail = shelf.querySelector("[data-rail]");
                    const prev = shelf.querySelector("[data-rail-prev]");
                    const next = shelf.querySelector("[data-rail-next]");
                    if (!rail || !prev || !next) return;
                    const step = () => Math.max(rail.clientWidth * 0.85, 220);
                    const sync = () => {
                        prev.disabled = rail.scrollLeft <= 4;
                        next.disabled = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4;
                    };
                    prev.setAttribute("data-vd-tip", "Scroll back");
                    next.setAttribute("data-vd-tip", "Scroll forward");
                    prev.addEventListener("click", () => rail.scrollBy({ left: -step(), behavior: "smooth" }));
                    next.addEventListener("click", () => rail.scrollBy({ left: step(), behavior: "smooth" }));
                    rail.addEventListener("scroll", sync, { passive: true });
                    sync();
                });

                // ---- review sorting (client-side reorder) ----
                const reviewList = document.getElementById("am-review-list");
                document.querySelectorAll("[data-review-sort]").forEach((button) => {
                    button.addEventListener("click", () => {
                        if (!reviewList) return;
                        const mode = button.getAttribute("data-review-sort");
                        document.querySelectorAll("[data-review-sort]").forEach((entry) => {
                            entry.setAttribute("aria-pressed", entry === button ? "true" : "false");
                        });
                        const entries = Array.from(reviewList.querySelectorAll("[data-review]"));
                        entries.sort((a, b) => {
                            const scoreA = Number(a.getAttribute("data-score")) || 0;
                            const scoreB = Number(b.getAttribute("data-score")) || 0;
                            const tsA = Number(a.getAttribute("data-ts")) || 0;
                            const tsB = Number(b.getAttribute("data-ts")) || 0;
                            if (mode === "high") return scoreB - scoreA || tsB - tsA;
                            if (mode === "low") return scoreA - scoreB || tsB - tsA;
                            return tsB - tsA;
                        });
                        entries.forEach((entry) => reviewList.appendChild(entry));
                    });
                });

                // ---- lightbox ----
                const lightbox = document.getElementById("am-lightbox");
                const lightboxImg = document.getElementById("am-lightbox-img");
                const lightboxCount = document.getElementById("am-lightbox-count");
                const lightboxSources = Array.from(document.querySelectorAll("[data-gallery-thumb]"))
                    .map((thumb) => thumb.getAttribute("data-src"))
                    .filter(Boolean);
                const mainImage = document.getElementById("asset-pdp-main");
                if (mainImage && !lightboxSources.length) {
                    lightboxSources.push(mainImage.getAttribute("src"));
                }
                let lightboxIndex = 0;
                const paintLightbox = () => {
                    if (!lightboxImg) return;
                    lightboxImg.setAttribute("src", lightboxSources[lightboxIndex] || "");
                    if (lightboxCount) {
                        lightboxCount.textContent = lightboxSources.length > 1
                            ? (lightboxIndex + 1) + " / " + lightboxSources.length
                            : "";
                    }
                };
                let lightboxTrigger = null;
                const openLightbox = () => {
                    if (!lightbox || !lightboxSources.length) return;
                    const current = mainImage ? mainImage.getAttribute("src") : null;
                    const found = lightboxSources.indexOf(current);
                    lightboxIndex = found === -1 ? 0 : found;
                    paintLightbox();
                    lightboxTrigger = document.activeElement;
                    lightbox.hidden = false;
                    lightbox.classList.add("is-open");
                    document.body.style.overflow = "hidden";
                    const closeBtn = lightbox.querySelector("[data-lightbox-close]");
                    if (closeBtn) closeBtn.focus();
                };
                const closeLightbox = () => {
                    if (!lightbox) return;
                    lightbox.classList.remove("is-open");
                    lightbox.hidden = true;
                    document.body.style.overflow = "";
                    if (lightboxTrigger && typeof lightboxTrigger.focus === "function") lightboxTrigger.focus();
                    lightboxTrigger = null;
                };
                const stepLightbox = (delta) => {
                    if (!lightboxSources.length) return;
                    lightboxIndex = (lightboxIndex + delta + lightboxSources.length) % lightboxSources.length;
                    paintLightbox();
                };
                if (mainImage) mainImage.addEventListener("click", openLightbox);
                document.querySelector("[data-lightbox-close]")?.addEventListener("click", closeLightbox);
                document.querySelector("[data-lightbox-prev]")?.addEventListener("click", () => stepLightbox(-1));
                document.querySelector("[data-lightbox-next]")?.addEventListener("click", () => stepLightbox(1));
                lightbox?.addEventListener("click", (event) => {
                    if (event.target === lightbox) closeLightbox();
                });
                document.addEventListener("keydown", (event) => {
                    if (!lightbox || !lightbox.classList.contains("is-open")) return;
                    if (event.key === "Escape") closeLightbox();
                    if (event.key === "ArrowLeft") stepLightbox(-1);
                    if (event.key === "ArrowRight") stepLightbox(1);
                    if (event.key === "Tab") trapDialogTab(lightbox, event);
                });

                // ---- section nav highlight ----
                const jumpLinks = Array.from(document.querySelectorAll("[data-section-jump]"));
                if (jumpLinks.length && "IntersectionObserver" in window) {
                    const targets = jumpLinks
                        .map((link) => document.querySelector(link.getAttribute("href")))
                        .filter(Boolean);
                    const highlight = new IntersectionObserver((observed) => {
                        observed.forEach((entry) => {
                            if (!entry.isIntersecting) return;
                            jumpLinks.forEach((link) => {
                                link.classList.toggle("is-here", link.getAttribute("href") === "#" + entry.target.id);
                            });
                        });
                    }, { rootMargin: "-30% 0px -60% 0px" });
                    targets.forEach((target) => highlight.observe(target));
                }

                const reviewForm = document.getElementById("asset-review-form");
                const reviewStatus = document.getElementById("asset-review-status");
                const setReviewStatus = (message, tone) => {
                    if (!reviewStatus) return;
                    reviewStatus.textContent = message || "";
                    reviewStatus.style.display = message ? "block" : "none";
                    reviewStatus.setAttribute("data-state", tone || "info");
                };
                reviewForm?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    const submitButton = reviewForm.querySelector("button[type='submit']");
                    if (submitButton) submitButton.disabled = true;
                    setReviewStatus("Publishing review...", "info");
                    try {
                        const payload = Object.fromEntries(new FormData(reviewForm));
                        payload.purchaseId = ${JSON.stringify(purchase?.id ?? "")};
                        const response = await fetch("/api/marketplace/assets/reviews", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify(payload),
                        });
                        const result = await response.json().catch(() => null);
                        if (!response.ok || !result?.success) {
                            throw new Error(result?.error || "Failed to publish review.");
                        }
                        setReviewStatus("Review published.", "success");
                        window.setTimeout(() => window.location.reload(), 700);
                    } catch (error) {
                        setReviewStatus(error?.message || "Failed to publish review.", "error");
                    } finally {
                        if (submitButton) submitButton.disabled = false;
                    }
                });

                const commentForm = document.getElementById("asset-comment-form");
                const commentStatus = document.getElementById("asset-comment-status");
                const setCommentStatus = (message, tone) => {
                    if (!commentStatus) return;
                    commentStatus.textContent = message || "";
                    commentStatus.style.display = message ? "block" : "none";
                    commentStatus.setAttribute("data-state", tone || "info");
                };
                const replyContext = document.getElementById("asset-reply-context");
                const replyAuthorEl = document.getElementById("asset-reply-author");
                const replyCancel = document.getElementById("asset-reply-cancel");
                const parentIdInput = commentForm?.querySelector("input[name='parentId']");
                const clearReplyContext = () => {
                    if (parentIdInput) parentIdInput.value = "";
                    if (replyContext) replyContext.hidden = true;
                };
                replyCancel?.addEventListener("click", clearReplyContext);
                document.querySelectorAll("[data-reply]").forEach((button) => {
                    button.addEventListener("click", () => {
                        if (!commentForm || !parentIdInput) return;
                        parentIdInput.value = button.getAttribute("data-comment-id") || "";
                        if (replyAuthorEl) replyAuthorEl.textContent = button.getAttribute("data-reply-author") || "this buyer";
                        if (replyContext) replyContext.hidden = false;
                        commentForm.scrollIntoView({ behavior: "smooth", block: "center" });
                        commentForm.querySelector("textarea[name='body']")?.focus();
                    });
                });
                commentForm?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    const submitButton = commentForm.querySelector("button[type='submit']");
                    if (submitButton) submitButton.disabled = true;
                    setCommentStatus("Posting question...", "info");
                    try {
                        const payload = Object.fromEntries(new FormData(commentForm));
                        payload.kind = "comment";
                        payload.targetType = "asset";
                        payload.targetId = ${JSON.stringify(listing.id)};
                        const response = await fetch("/api/marketplace/community", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify(payload),
                        });
                        const result = await response.json().catch(() => null);
                        if (!response.ok || !result?.success) {
                            throw new Error(result?.error || "Failed to post question.");
                        }
                        setCommentStatus("Question posted.", "success");
                        window.setTimeout(() => window.location.reload(), 500);
                    } catch (error) {
                        setCommentStatus(error?.message || "Failed to post question.", "error");
                    } finally {
                        if (submitButton) submitButton.disabled = false;
                    }
                });

                const galleryMain = document.getElementById("asset-pdp-main");
                const galleryThumbButtons = Array.from(document.querySelectorAll("[data-gallery-thumb]"));
                if (galleryMain && galleryThumbButtons.length > 1) {
                    let galleryIndex = 0;
                    const showGalleryImage = (next) => {
                        galleryIndex = (next + galleryThumbButtons.length) % galleryThumbButtons.length;
                        const src = galleryThumbButtons[galleryIndex].getAttribute("data-src");
                        if (src) galleryMain.setAttribute("src", src);
                        galleryThumbButtons.forEach((thumb, n) => thumb.classList.toggle("is-active", n === galleryIndex));
                    };
                    galleryThumbButtons.forEach((thumb, n) => thumb.addEventListener("click", () => showGalleryImage(n)));
                    document.querySelector("[data-gallery-prev]")?.addEventListener("click", () => showGalleryImage(galleryIndex - 1));
                    document.querySelector("[data-gallery-next]")?.addEventListener("click", () => showGalleryImage(galleryIndex + 1));
                }

                document.querySelectorAll("[data-upvote]").forEach((button) => {
                    button.addEventListener("click", async () => {
                        if (button.disabled) return;
                        const commentId = button.getAttribute("data-comment-id");
                        if (!commentId) return;
                        button.disabled = true;
                        try {
                            const response = await fetch("/api/marketplace/assets/comments/vote", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                credentials: "include",
                                body: JSON.stringify({ commentId }),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Vote failed.");
                            }
                            const countEl = button.querySelector(".community-upvote-count");
                            if (countEl) countEl.textContent = String(result.upvotes);
                            button.classList.toggle("is-active", Boolean(result.upvoted));
                            button.setAttribute("aria-pressed", result.upvoted ? "true" : "false");
                        } catch (error) {
                            /* ignore transient vote errors */
                        } finally {
                            button.disabled = false;
                        }
                    });
                });
            })();
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
