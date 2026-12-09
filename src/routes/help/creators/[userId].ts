import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { buildViewContext } from "@/views/_context";
import { load as loadCreatorView } from "@/views/help/creators/[userId]";
import { notifyProfileView } from "@/services/UserNotificationService";
import { escapeHtml, renderPage } from "@utils/render";
import { UI_ICONS } from "@/utils/streamlineIcons";

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "Building record";
    return new Date(value).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
    });
};

const renderChips = (items: string[], empty: string) =>
    items.length
        ? items.map((item) => `<span>${escapeHtml(item)}</span>`).join("")
        : `<small>${escapeHtml(empty)}</small>`;

export async function GET(req: Request, res: Response) {
    // Reads, and the privacy gate that decides whether this page exists at
    // all, live in src/views/help/creators/[userId].ts.
    const view = await loadCreatorView(buildViewContext(req));
    if (view.kind === "error") {
        return res.status(view.status).send(view.message);
    }
    if (view.kind !== "view") {
        return res.status(500).send("Creator profile unavailable.");
    }
    const { shell } = view.envelope;
    const {
        creator,
        reputation,
        balances,
        profileWidgets,
        shopConcepts,
        canModerate,
        moderation,
    } = view.envelope.data;

    // A write, so it stays here rather than in the loader: viewing the page is
    // what notifies, and /api/view is the same view on the Next surface.
    const session = resolveSessionFromRequest(req);
    const viewerName =
        session?.user.globalName ?? session?.user.username ?? null;
    if (session?.user.id && session.user.id !== creator.userId) {
        void notifyProfileView({
            targetUserId: creator.userId,
            viewerId: session.user.id,
            viewerName,
            profileHref: `/help/creators/${encodeURIComponent(creator.userId)}`,
        }).catch(() => null);
    }

    if (req.query.panel === "1") {
        return res.json({
            success: true,
            creator: {
                userId: creator.userId,
                displayName: creator.displayName,
                avatarUrl: creator.avatarUrl,
                bio: creator.bio,
                reputation,
                badges: creator.badges,
                skills: creator.skills,
                balances,
                portfolio: creator.portfolio,
                portfolios: creator.portfolios,
                listings: creator.listings,
                widgets: profileWidgets,
                shopConcepts,
                verified: creator.verified,
                studioAffiliation: creator.studioAffiliation,
                canModerate,
                moderation: moderation,
            },
        });
    }

    const portfolioCards = creator.portfolios.length
        ? creator.portfolios
              .map(
                  (portfolio) => `
                    <a href="/portfolios/${encodeURIComponent(portfolio.slug)}" class="hc-profile-card">
                        <strong>${escapeHtml(portfolio.title ?? "Creator portfolio")}</strong>
                        <span>${escapeHtml(portfolio.tagline ?? "Approved portfolio")}</span>
                    </a>`,
              )
              .join("")
        : `<p class="hc-empty">No published portfolios yet. Portfolios appear here once staff approve them.</p>`;
    const listingCards = creator.listings.length
        ? creator.listings
              .map(
                  (listing) => `
                    <a href="/marketplace?search=${encodeURIComponent(
                        listing.post_title ?? creator.displayName,
                    )}" class="hc-profile-card">
                        <strong>${escapeHtml(listing.post_title ?? "Marketplace listing")}</strong>
                        <span>${escapeHtml(
                            [listing.post_category, listing.post_role]
                                .filter(Boolean)
                                .join(" - ") || "Marketplace seller",
                        )}</span>
                    </a>`,
              )
              .join("")
        : `<p class="hc-empty">No active marketplace listings.</p>`;

    const body = `
        <link rel="stylesheet" href="/ux/help-community.css?v=20261110-devforum" />
        <div class="hc-detail hc-profile" data-help-profile>
            <a class="hc-detail__back" href="/help">${UI_ICONS.chevronLeft}<span>Roblox Creator Discussions</span></a>
            <header class="hc-profile-hero">
                <span class="hc-profile-avatar"><img src="${escapeHtml(
                    creator.avatarUrl,
                )}" alt="" loading="eager" /></span>
                <div>
                    <div class="hc-profile-kicker">
                        <span>Level ${reputation.level.level}</span>
                        <span>${escapeHtml(reputation.level.name)}</span>
                        ${creator.verified ? `<span>Verified</span>` : ""}
                    </div>
                    <h1>${escapeHtml(creator.displayName)}</h1>
                    <p>${escapeHtml(creator.bio)}</p>
                    <div class="hc-reputation-progress">
                        <span style="width:${reputation.level.progress}%"></span>
                    </div>
                </div>
                <aside>
                    <strong>${reputation.score.toLocaleString("en-US")}</strong>
                    <span>creator reputation</span>
                </aside>
            </header>

            <section class="hc-profile-grid">
                <article>
                    <h2>Creator record</h2>
                    <div class="hc-profile-stats">
                        <span><strong>${reputation.totalUpvotesReceived.toLocaleString("en-US")}</strong><small>Upvotes received</small></span>
                        <span><strong>${reputation.entriesCreated.toLocaleString("en-US")}</strong><small>Discussions</small></span>
                        <span><strong>${reputation.repliesCreated.toLocaleString("en-US")}</strong><small>Replies</small></span>
                        <span><strong>${reputation.acceptedAnswers.toLocaleString("en-US")}</strong><small>Accepted answers</small></span>
                        <span><strong>${(reputation as any).helpfulVotes.toLocaleString("en-US")}</strong><small>Helpful votes</small></span>
                        <span><strong>${reputation.marketplaceListings.toLocaleString("en-US")}</strong><small>Listings</small></span>
                        <span><strong>${reputation.skillVerifications.toLocaleString("en-US")}</strong><small>Skill verifications</small></span>
                    </div>
                </article>
                <article>
                    <h2>Recognition wallet</h2>
                    <div class="hc-profile-facts">
                        <span><small>Vinyls</small><strong>${Number((creator as any).balances?.vinyls ?? 0).toLocaleString("en-US")}</strong></span>
                        <span><small>VinTokens</small><strong>${Number((creator as any).balances?.vinTokens ?? 0).toLocaleString("en-US")}</strong></span>
                    </div>
                </article>
                <article>
                    <h2>Identity</h2>
                    <div class="hc-profile-facts">
                        <span><small>Joined</small><strong>${escapeHtml(formatDate(creator.joinDate))}</strong></span>
                        <span><small>Verification</small><strong>${creator.verified ? "Verified Creator" : "Community creator"}</strong></span>
                        <span><small>Team / Studio</small><strong>${escapeHtml(creator.studioAffiliation ?? "Independent")}</strong></span>
                    </div>
                </article>
                <article>
                    <h2>Badges</h2>
                    <div class="hc-chip-row">${renderChips(creator.badges, "Badges unlock through reputation, proof, and verified activity.")}</div>
                </article>
                <article>
                    <h2>Skills</h2>
                    <div class="hc-chip-row">${renderChips(creator.skills, "No verified skills yet. Skills are verified through completed work.")}</div>
                </article>
                <article>
                    <h2>Workspace widgets</h2>
                    <div class="hc-chip-row">${renderChips((creator as any).profileWidgets ?? [], "Widgets appear as this creator hits portfolio, skill, and delivery milestones.")}</div>
                </article>
                <article>
                    <h2>Portfolio</h2>
                    <div class="hc-profile-list">${portfolioCards}</div>
                </article>
                <article>
                    <h2>Marketplace listings</h2>
                    <div class="hc-profile-list">${listingCards}</div>
                </article>
            </section>
        </div>
    `;

    res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
