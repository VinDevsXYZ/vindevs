import type { Request, Response } from "express";
import {
    buildAbsoluteUrl,
    renderPage,
    renderSection,
    renderSkillRoleBadge,
} from "@utils/render";
import {
    buildSessionUser,
    resolveSessionFromRequest,
} from "@/services/AuthService/sessionStore";
import type { MarketplacePostView } from "@/services/MarketplaceService/web";
import {
    MARKETPLACE_GATE_ROBOTS,
    renderMarketplaceSignInPrompt,
    resolveMarketplaceViewer,
} from "@/services/AuthService/marketplaceAccess";
import { buildViewContext } from "@/views/_context";
import type { ViewShell } from "@/views/_types";
import {
    buildListingPath,
    buildListingSlug,
    load as loadListingView,
    NOT_FOUND_ROBOTS,
} from "@/views/marketplace/listing/[slug]";
import { createRouteRateLimiter } from "@/middleware/security";
import { emitListingDetailView } from "@/services/FunnelService";
import { renderUserMarkdown } from "@/utils/markdown";
import { UI_ICONS } from "@/utils/streamlineIcons";
import { MIDDLEMAN_HOLD_DAYS } from "@/services/MiddlemanService/policy";

const escapeHtml = (value: unknown) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

/**
 * JSON inside a `<script>` is escaped by unicode-escaping the characters that
 * could close the tag. `escapeHtml` over JSON produces `&quot;` and breaks
 * `JSON.parse`, so it must never be used here. Local copy of
 * `serializeJsonForScript`, matching how the other route files that seed a JSON
 * payload each keep their own (`staff/index.ts`, `login/index.ts`, and others).
 */
const serializeJsonForScript = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

// ---------------------------------------------------------------------------
// Durable slugs
// ---------------------------------------------------------------------------

// Indexable detail pages are the single most crawler-exposed surface here, so
// anonymous traffic is metered per IP. Signed-in viewers are exempt: the global
// middleware already limits them and they share far fewer IPs than crawlers.
const publicListingLimiter = createRouteRateLimiter({
    windowMs: 5 * 60 * 1000,
    max: 240,
});

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------

// Re-exported from the view module, which owns the slug format now.
export { buildListingPath, buildListingSlug };

const renderNotFound = (res: Response, shell: Partial<ViewShell>) =>
    res.status(404).send(
        renderPage({
            ...shell,
            title: shell.title ?? "Listing not found",
            body: `
                <section class="section-block section-surface">
                    <header class="section-header">
                        <h2><span>Listing not found</span></h2>
                        <p class="subtle">The link may have expired, or the listing was withdrawn or is awaiting review.</p>
                    </header>
                    <div class="section-body">
                        <div style="display:flex;gap:10px;flex-wrap:wrap;">
                            <a class="apply-button" href="/marketplace">Browse listings</a>
                            <a class="ghost-button" href="/portfolios">See creators</a>
                        </div>
                    </div>
                </section>
            `,
        }),
    );

const renderChips = (post: MarketplacePostView) => {
    const categoryLabel = post.categoryLabel ?? post.intentLabel;
    const chips = [
        categoryLabel
            ? `<span class="preview-chip marketplace-intent-chip">${escapeHtml(categoryLabel)}</span>`
            : "",
        post.role || post.roleLabel
            ? renderSkillRoleBadge({
                  key: post.role ?? post.roleLabel ?? "",
                  label: post.roleLabel ?? post.role ?? "",
                  size: "sm",
              })
            : "",
        post.category === "for-hire" && post.verification === "verified"
            ? '<span class="preview-chip verification-chip verified">Skill verified</span>'
            : "",
        post.audienceLabel
            ? `<span class="preview-chip muted">${escapeHtml(post.audienceLabel)}</span>`
            : "",
        ...(post.payment?.methods ?? []).map(
            (method) =>
                `<span class="preview-chip muted">${escapeHtml(method)}</span>`,
        ),
    ].filter(Boolean);
    return chips.length
        ? `<div class="marketplace-detail-tags u-row-8">${chips.join("")}</div>`
        : "";
};

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

export async function GET(req: Request, res: Response) {
    // Reads, redaction, the canonical redirect and the portfolio-link gate all
    // live in src/views/marketplace/listing/[slug].ts. What stays here needs
    // the response or the request object: the public rate limit, which sets a
    // Retry-After header, and the funnel emitter, which reads the request.
    const session = resolveSessionFromRequest(req);
    const sessionUser = buildSessionUser(session);
    const showStaffNav = Boolean(sessionUser?.staffGuilds?.length);

    // `isPublic` is NOT `!session`: it is the inverse of `canInteract`, so a
    // signed-in account with no Discord identity is metered too. The limiter
    // has to run BEFORE the loader's database lookups, which is the whole
    // point of it, so the viewer is resolved here as well. It costs nothing in
    // the case that matters — an anonymous request does no I/O to answer it.
    const viewer = await resolveMarketplaceViewer(session);
    if (viewer.isPublic) {
        const verdict = publicListingLimiter.check(req);
        if (!verdict.allowed) {
            res.setHeader("Retry-After", String(verdict.retryAfterSeconds));
            return res.status(429).send(
                renderPage({
                    title: "Too many requests",
                    body: `<section class="panel"><h2>Too many requests</h2><p class="subtle">Give it a moment and reload this page.</p></section>`,
                    navActive: "/marketplace",
                    sessionUser,
                    showStaffNav,
                    seo: { robots: MARKETPLACE_GATE_ROBOTS },
                }),
            );
        }
    }

    const view = await loadListingView(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }
    if (view.kind === "error") {
        return renderNotFound(res, view.shell ?? {});
    }
    if (view.kind !== "view") {
        return res.status(500).send("This listing is unavailable.");
    }

    const { shell } = view.envelope;
    const {
        listing,
        canonicalPath,
        canonicalUrl,
        description,
        metaFacts,
        trustSignals,
        offerPriceUsd,
        creatorName,
        portfolioUrl,
        viewerUserId,
        canInteract,
        linkifyDescription,
    } = view.envelope.data;

    emitListingDetailView({
        req,
        userId: viewerUserId,
        listingId: listing.id,
        // Distinct from the `?post=` spotlight on the marketplace index: this
        // is the canonical listing page, not an index view with a panel open.
        listingKind: "marketplace_listing_page",
    });

    const metaGrid = metaFacts.length
        ? `<div class="marketplace-detail-grid">
                ${metaFacts
                    .map(
                        (fact) => `
                <div class="meta-card">
                    <span class="marketplace-detail-label">${escapeHtml(fact.label)}</span>
                    <strong>${escapeHtml(fact.value)}</strong>
                    ${fact.detail ? `<span class="marketplace-detail-subtext">${escapeHtml(fact.detail)}</span>` : ""}
                </div>`,
                    )
                    .join("")}
            </div>`
        : "";

    const mediaBlock = listing.thumbnailUrl
        ? `<div class="marketplace-card-media marketplace-card-media--spotlight">
                <img src="${escapeHtml(listing.thumbnailUrl)}" alt="${escapeHtml(listing.title)}" loading="lazy" />
            </div>`
        : "";

    const trustBlock = trustSignals.length
        ? `<div class="marketplace-detail-tags u-row-8">
                ${trustSignals
                    .map(
                        (signal) =>
                            `<span class="preview-chip">${escapeHtml(signal)}</span>`,
                    )
                    .join("")}
            </div>`
        : "";

    const creatorBlock = `
        <div class="meta-card">
            <span class="marketplace-detail-label">Posted by</span>
            <strong>${escapeHtml(creatorName)}</strong>
            <span class="marketplace-detail-subtext">Contact details stay inside a protected deal room.</span>
            ${
                portfolioUrl
                    ? `<a class="ghost-button" style="margin-top:10px;" href="${escapeHtml(portfolioUrl)}"${
                          listing.portfolio?.external
                              ? ' target="_blank" rel="noopener"'
                              : ""
                      }>View portfolio</a>`
                    : ""
            }
        </div>
    `;

    const hireHref = `/marketplace/hiring?listing=${encodeURIComponent(listing.id)}&action=${
        listing.category === "for-hire" ? "offer" : "apply"
    }`;
    const primaryLabel =
        listing.category === "for-hire"
            ? "Start a protected deal"
            : "Apply through a protected deal";

    const ctaBlock = listing.flagged
        ? `<div class="panel">
                <p class="marketplace-card-safety-hold">Hiring is paused while this listing is under safety review.</p>
            </div>`
        : canInteract
          ? `<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
                <a class="apply-button" href="${escapeHtml(hireHref)}">${escapeHtml(primaryLabel)}</a>
                <a class="ghost-button" href="/marketplace?post=${encodeURIComponent(listing.id)}">Open in the marketplace</a>
            </div>`
          : renderMarketplaceSignInPrompt({
                redirectTo: canonicalPath,
                heading: "Sign in to contact this creator",
                body: "Anyone can read this listing. Signing in with Discord is what opens a protected deal room, where funds are held until delivery is approved.",
                actionLabel: primaryLabel,
            });

    const protectionBlock = `
        <div class="panel">
            <h3 style="margin:0 0 6px;"><span class="section-icon" aria-hidden="true">${UI_ICONS.shield}</span> How protection works</h3>
            <p class="subtle" style="margin:0;">Work agreed here runs through a protected deal. Funds are held until delivery is approved, then stay on hold for ${MIDDLEMAN_HOLD_DAYS} days before release. Dispute staff can step in at any point.</p>
            <div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap;">
                <a class="ghost-button" href="/marketplace/hiring">How protected hiring works</a>
            </div>
        </div>
    `;

    const body = `
        <nav class="subtle" aria-label="Breadcrumb" style="margin-bottom:12px;">
            <a href="/marketplace">Marketplace</a>
            <span aria-hidden="true"> / </span>
            <span>${escapeHtml(listing.categoryLabel ?? listing.intentLabel ?? "Listing")}</span>
        </nav>
        <!-- The listing title is the page's single h1 (renderSection emits h2,
             so this most crawler-exposed surface builds its header inline;
             the markup mirrors renderSection's section-block structure). -->
        <section class="section-block section-surface marketplace-panel marketplace-panel-spotlight">
            <header class="section-header">
                <h1><span>${escapeHtml(listing.title)}</span></h1>
                ${
                    listing.headline || description
                        ? `<p class="section-lede">${escapeHtml(listing.headline || description)}</p>`
                        : ""
                }
            </header>
            <div class="section-body">
                <div class="marketplace-spotlight">
                    ${renderChips(listing)}
                    ${mediaBlock}
                    ${metaGrid}
                    <div class="markdown-body">${renderUserMarkdown(
                        listing.description,
                        undefined,
                        // Anonymous viewers get URLs as plain text: seller
                        // descriptions are the last unguarded contact channel
                        // on this indexable page. The loader decides.
                        { linkify: linkifyDescription },
                    )}</div>
                    ${ctaBlock}
                </div>
            </div>
        </section>
        ${renderSection({
            title: "What VinDevs can confirm",
            subtitle: trustSignals.length
                ? "Taken from VinDevs records for this creator."
                : "Nothing has been verified for this creator yet.",
            tone: "surface",
            className: "marketplace-panel",
            body: `
                <div class="marketplace-spotlight">
                    ${trustBlock}
                    <div class="marketplace-detail-grid">
                        ${creatorBlock}
                    </div>
                    ${protectionBlock}
                </div>
            `,
        })}
    `;

    // Product/Offer JSON-LD. `offers` is emitted only when a single, real USD
    // figure parses; ranges, Robux and revenue shares never become a price.
    const productSchema: Record<string, unknown> = {
        "@context": "https://schema.org",
        "@type": "Product",
        name: listing.title,
        description,
        url: canonicalUrl,
        category: listing.categoryLabel ?? listing.category ?? undefined,
        brand: {
            "@type": "Organization",
            name: "VinDevs",
            url: buildAbsoluteUrl("/"),
        },
    };
    if (listing.thumbnailUrl) {
        productSchema.image = listing.thumbnailUrl;
    }
    if (offerPriceUsd !== null) {
        productSchema.offers = {
            "@type": "Offer",
            url: canonicalUrl,
            priceCurrency: "USD",
            price: offerPriceUsd,
            availability: listing.flagged
                ? "https://schema.org/OutOfStock"
                : "https://schema.org/InStock",
            seller: {
                "@type": "Organization",
                name: creatorName,
            },
        };
    }

    const breadcrumbSchema = {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
            {
                "@type": "ListItem",
                position: 1,
                name: "Marketplace",
                item: buildAbsoluteUrl("/marketplace"),
            },
            {
                "@type": "ListItem",
                position: 2,
                name: listing.title,
                item: canonicalUrl,
            },
        ],
    };

    const headExtra = `
        <script type="application/ld+json">${serializeJsonForScript(productSchema)}</script>
        <script type="application/ld+json">${serializeJsonForScript(breadcrumbSchema)}</script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
            headExtra,
        }),
    );
}
