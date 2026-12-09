import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadHelpView, scoreFor as helpScoreFor } from "@/views/help";
import { escapeHtml, renderPage } from "@utils/render";
import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";
import {
    renderNotificationCenter,
    countLabel,
    joinMeta,
    kindDescription,
    kindLabel,
    plural,
} from "./_copy";

const formatRelativeTime = (value: Date | string) => {
    const date = value instanceof Date ? value : new Date(value);
    const minutes = Math.max(
        1,
        Math.round((Date.now() - date.getTime()) / 60_000),
    );
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
};

export async function GET(req: Request, res: Response) {
    // Reads and the community ranking live in src/views/help/index.ts.
    const view = await loadHelpView(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Creator Discussions are unavailable.");
    }
    const { shell } = view.envelope;
    const {
        categories,
        entries: normalizedEntries,
        discussions,
        guides,
        trending,
        popularThisWeek,
        helpfulDiscussions,
        successStories,
        topContributors,
        creatorIdentities: creatorIdentityMap,
        categoryCounts: categoryCountMap,
        canManage,
        premiumActive,
    } = view.envelope.data;
    const sessionUser = shell.sessionUser;
    const session = sessionUser ? { user: sessionUser } : null;

    const creatorIdentities = new Map(Object.entries(creatorIdentityMap));
    const categoryCounts = new Map(Object.entries(categoryCountMap));
    const authorIdentity = (entry: any) =>
        entry.authorId ? creatorIdentities.get(entry.authorId) : null;

    const categoryColors: Record<string, string> = {
        "getting-started": "#3b82f6",
        hiring: "#10b981",
        "looking-for-work": "#14b8a6",
        "portfolio-reviews": "#06b6d4",
        "pricing-commissions": "#22c55e",
        "studio-building": "#f59e0b",
        "leadership-teams": "#f97316",
        "creator-economy": "#8b5cf6",
        "devex-monetization": "#a855f7",
        "success-stories": "#eab308",
        "marketplace-help": "#ef4444",
        "middleman-safety": "#f43f5e",
        "platform-feedback": "#6366f1",
    };
    const categoryColorFor = (slug?: string | null) =>
        (slug && categoryColors[slug]) || "#5a8cff";

    const categoryGroups = [
        { label: "Start", slugs: ["getting-started"] },
        {
            label: "Work & Hiring",
            slugs: [
                "hiring",
                "looking-for-work",
                "portfolio-reviews",
                "pricing-commissions",
            ],
        },
        { label: "Studios", slugs: ["studio-building", "leadership-teams"] },
        {
            label: "Economy",
            slugs: ["creator-economy", "devex-monetization", "success-stories"],
        },
        {
            label: "Trust & Platform",
            slugs: [
                "marketplace-help",
                "middleman-safety",
                "platform-feedback",
            ],
        },
    ];
    const groupedSlugs = new Set(
        categoryGroups.flatMap((group) => group.slugs),
    );
    const categoriesBySlug = new Map(
        categories.map((category: any) => [category.slug, category]),
    );
    const renderCategoryButton = (category: any) => {
        const count = categoryCounts.get(category.slug) ?? 0;
        const swatch = categoryColorFor(category.slug);
        return `
        <button class="hc-category" type="button" data-category-filter="${escapeHtml(
            category.slug,
        )}" data-vd-tip="${escapeHtml(category.description ?? category.name)}" style="--cat-color:${swatch}">
            <span class="hc-category__swatch" aria-hidden="true"></span>
            <span class="hc-category__label"><strong>${escapeHtml(category.name)}</strong></span>
            <small class="hc-category__count">${count}</small>
        </button>`;
    };
    const categoryMarkup = [
        ...categoryGroups.map((group) => {
            const items = group.slugs
                .map((slug) => categoriesBySlug.get(slug))
                .filter(Boolean)
                .map(renderCategoryButton)
                .join("");
            if (!items) return "";
            return `<section class="hc-category-group"><h3>${escapeHtml(group.label)}</h3>${items}</section>`;
        }),
        (() => {
            const uncategorized = categories.filter(
                (category: any) => !groupedSlugs.has(category.slug),
            );
            if (!uncategorized.length) return "";
            return `<section class="hc-category-group"><h3>Other</h3>${uncategorized
                .map(renderCategoryButton)
                .join("")}</section>`;
        })(),
    ].join("");

    const entryMarkup = normalizedEntries
        .map((entry: any) => {
            const identity = authorIdentity(entry);
            const replies = Number(entry.replyCount ?? 0);
            const votes =
                Number(entry.upvoteCount ?? 0) - Number(entry.downvoteCount ?? 0);
            const helpful = Number(entry.helpfulCount ?? 0);
            const helpfulOrVotes = helpful > 0 ? helpful : Math.max(0, votes);
            const catSlug = entry.category?.slug ?? "";
            const catName = entry.category?.name ?? "Community";
            const swatch = categoryColorFor(catSlug);
            const authorLabel = identity
                ? identity.displayName
                : (entry.authorName ?? "VinDevs");
            return `
                <article class="hc-entry" data-entry data-kind="${escapeHtml(
                    entry.kind,
                )}" data-category="${escapeHtml(catSlug)}" data-search="${escapeHtml(
                    `${entry.publicId} ${entry.title} ${entry.summary ?? ""} ${catName}`.toLowerCase(),
                )}" data-created="${new Date(entry.createdAt ?? entry.updatedAt).getTime()}" data-upvotes="${Number(
                    entry.upvoteCount ?? 0,
                )}" data-helpful="${helpful}" data-trending="${helpScoreFor(entry)}">
                    <div class="hc-entry__topic">
                        <div class="hc-entry__title-row">
                            <a class="hc-entry__title" href="/help/${entry.publicId}"><strong>${escapeHtml(entry.title)}</strong></a>
                            <span class="hc-entry__kind hc-entry__kind--${escapeHtml(
                                String(entry.kind).toLowerCase(),
                            )}">${escapeHtml(kindLabel(entry.kind))}</span>
                            ${helpful > 0 ? `<span class="hc-entry__solved">Solved</span>` : ""}
                        </div>
                        <p class="hc-entry__excerpt">${escapeHtml(
                            entry.summary ?? entry.body?.slice(0, 150) ?? "",
                        )}</p>
                    </div>
                    <div class="hc-entry__cat">
                        <button type="button" class="hc-cat-badge" data-category-filter="${escapeHtml(
                            catSlug || "all",
                        )}" style="--cat-color:${swatch}">
                            <i class="hc-cat-badge__dot" aria-hidden="true"></i>
                            <span>${escapeHtml(catName)}</span>
                        </button>
                    </div>
                    <div class="hc-entry__posters">
                        ${
                            identity && entry.authorId
                                ? `<a class="hc-author-avatar hc-author-avatar--entry" href="/help/creators/${encodeURIComponent(
                                      entry.authorId,
                                  )}" title="${escapeHtml(authorLabel)}"><img src="${escapeHtml(
                                      identity.avatarUrl,
                                  )}" alt="${escapeHtml(authorLabel)}" loading="lazy" /></a>`
                                : `<span class="hc-author-avatar hc-author-avatar--entry hc-author-avatar--system" title="${escapeHtml(
                                      authorLabel,
                                  )}">V</span>`
                        }
                        <span class="hc-entry__author-name">${
                            identity && entry.authorId
                                ? `<a href="/help/creators/${encodeURIComponent(entry.authorId)}">${escapeHtml(
                                      identity.displayName,
                                  )}</a>`
                                : escapeHtml(authorLabel)
                        }</span>
                    </div>
                    <a class="hc-entry__stat" href="/help/${entry.publicId}" aria-label="${replies} ${plural(
                        replies,
                        "reply",
                        "replies",
                    )}">
                        <b>${replies}</b>
                    </a>
                    <a class="hc-entry__stat" href="/help/${entry.publicId}" aria-label="${helpfulOrVotes} helpful">
                        <b>${helpfulOrVotes}</b>
                    </a>
                    <a class="hc-entry__activity" href="/help/${entry.publicId}">
                        <time>${escapeHtml(formatRelativeTime(entry.updatedAt))}</time>
                    </a>
                </article>`;
        })
        .join("");

    const renderSideList = (items: any[], empty: string) =>
        items.length
            ? items
                  .slice(0, 5)
                  .map(
                      (entry) => `
                        <a href="/help/${entry.publicId}" class="hc-ranked__item">
                            <span class="hc-ranked__swatch" style="--cat-color:${categoryColorFor(
                                entry.category?.slug,
                            )}" aria-hidden="true"></span>
                            <strong>${escapeHtml(entry.title)}</strong>
                            <small>${escapeHtml(formatRelativeTime(entry.updatedAt))}</small>
                        </a>`,
                  )
                  .join("")
            : `<p class="hc-empty">${escapeHtml(empty)}</p>`;

    const docsMarkup = categories
        .map((category: any) => {
            const categoryGuides = guides
                .filter((entry: any) => entry.category?.slug === category.slug)
                .slice(0, 4);
            const discussionCount = discussions.filter(
                (entry: any) => entry.category?.slug === category.slug,
            ).length;
            const swatch = categoryColorFor(category.slug);
            return `
                <section class="hc-doc-lane" style="--cat-color:${swatch}">
                    <header>
                        <h3><span class="hc-doc-lane__swatch" aria-hidden="true"></span>${escapeHtml(
                            category.name,
                        )}</h3>
                        <small>${countLabel(categoryGuides.length, "guide", "guides")} - ${countLabel(
                            discussionCount,
                            "topic",
                            "topics",
                        )}</small>
                    </header>
                    <p>${escapeHtml(category.description ?? "Creator Knowledge Base category.")}</p>
                    ${
                        categoryGuides.length
                            ? `<div class="hc-doc-lane__links">${categoryGuides
                                  .map(
                                      (guide: any) =>
                                          `<a href="/help/${guide.publicId}">${escapeHtml(guide.title)}</a>`,
                                  )
                                  .join("")}</div>`
                            : `<button type="button" data-open-create="GUIDE" data-category="${escapeHtml(
                                  category.slug,
                              )}">New guide in ${escapeHtml(category.name)}</button>`
                    }
                </section>`;
        })
        .join("");

    const categoryOptions = categories
        .map(
            (category: any) =>
                `<option value="${escapeHtml(category.slug)}">${escapeHtml(
                    category.name,
                )}</option>`,
        )
        .join("");

    const createChoices = ["DISCUSSION", "FAQ", "GUIDE"]
        .map(
            (kind) => `
                <button type="button" class="hc-create-choice" data-create-kind="${kind}">
                    <span aria-hidden="true">${
                        kind === "DISCUSSION"
                            ? STREAMLINE_ICONS.tickets
                            : kind === "FAQ"
                              ? STREAMLINE_ICONS.general
                              : STREAMLINE_ICONS.category
                    }</span>
                    <strong>${kindLabel(kind)}</strong>
                    <small>${kindDescription(kind)}</small>
                </button>`,
        )
        .join("");
    const contributorMarkup = topContributors.length
        ? topContributors
              .map(
                  (creator: any) => `
                    <a href="/help/creators/${encodeURIComponent(creator.id)}" class="hc-contributor">
                        <span>${escapeHtml(String(creator.reputation.level.level))}</span>
                        <strong>${escapeHtml(creator.name)}</strong>
                        <small>${escapeHtml(
                            joinMeta(
                                `${Number(creator.reputation.score).toLocaleString("en-US")} rep`,
                                creator.reputation.level.name,
                            ),
                        )}</small>
                    </a>`,
              )
              .join("")
        : `<p class="hc-empty">Contributor rankings appear as creators publish and answer.</p>`;

    // Five fixed columns meant that on a quiet week three of them were nothing
    // but "this will appear here later" copy, and Trending/Most helpful printed
    // the identical three rows. Render only the lists that have content, and
    // drop a list that is a duplicate of one already shown.
    const rankedCandidates = [
        { title: "Trending", items: trending },
        { title: "Popular this week", items: popularThisWeek.slice(0, 5) },
        { title: "Most helpful", items: helpfulDiscussions.slice(0, 5) },
        { title: "Success stories", items: successStories },
    ];
    const seenLists = new Set<string>();
    const rankedSections: string[] = [];
    rankedCandidates.forEach((section) => {
        if (!section.items.length) return;
        const signature = section.items
            .map((entry: any) => entry.publicId)
            .join(",");
        if (seenLists.has(signature)) return;
        seenLists.add(signature);
        rankedSections.push(
            `<section><h2>${escapeHtml(section.title)}</h2>${renderSideList(
                section.items,
                "",
            )}</section>`,
        );
    });
    if (topContributors.length)
        rankedSections.push(
            `<section><h2>Top contributors</h2>${contributorMarkup}</section>`,
        );
    const rankedMarkup = rankedSections.join("");

    const body = `
        <link rel="stylesheet" href="/ux/help-community.css?v=20261110-devforum" />
        <div class="hc-shell" data-help-community data-signed-in="${session ? "true" : "false"}" data-premium-access="${premiumActive ? "true" : "false"}">
            ${renderNotificationCenter(Boolean(session), STREAMLINE_ICONS.announcements)}
            <header class="hc-forum-banner">
                <div class="hc-forum-banner__title">
                    <h1>Roblox Creator Discussions</h1>
                    <p>DevForum-style creator topics, guides, hiring advice, and verified solutions.</p>
                </div>
                <div class="hc-forum-banner__controls">
                    <form class="hc-search" data-help-search>
                        <span aria-hidden="true">${STREAMLINE_ICONS.search}</span>
                        <input type="search" placeholder="Search topics, categories, guides..." aria-label="Search Roblox Creator Discussions" />
                        <button type="submit">Search</button>
                    </form>
                    <div class="hc-popular">
                        <span>Tags:</span>
                        <button type="button" data-quick-search="hiring">hiring</button>
                        <button type="button" data-quick-search="pricing">pricing</button>
                        <button type="button" data-quick-search="portfolio">portfolios</button>
                        <button type="button" data-quick-search="success">success-stories</button>
                    </div>
                </div>
            </header>

            <div class="hc-workspace">
                <aside class="hc-categories" aria-label="Forum categories">
                    <div class="hc-side-title"><span>Categories</span></div>
                    <button class="hc-category is-active" type="button" data-category-filter="all" style="--cat-color:#5a8cff">
                        <span class="hc-category__swatch" aria-hidden="true"></span>
                        <span class="hc-category__label"><strong>All categories</strong></span>
                        <small class="hc-category__count">${normalizedEntries.length}</small>
                    </button>
                    ${categoryMarkup}
                    ${
                        canManage
                            ? `<button class="hc-manage" type="button" data-open-category>${STREAMLINE_ICONS.settings}<span><strong>Manage categories</strong><small>Moderator access</small></span></button>`
                            : ""
                    }
                </aside>

                <div class="hc-main-col">
                    <section class="hc-feed" aria-label="Public help content">
                        <div class="hc-tabs">
                            <div class="hc-tablist" role="tablist" aria-label="Help content type">
                                ${[
                                    ["ALL", "Latest"],
                                    ["DISCUSSION", "Discussions"],
                                    ["GUIDE", "Guides"],
                                    ["FAQ", "FAQs"],
                                ]
                                    .map(
                                        ([value, label], index) =>
                                            `<button type="button" role="tab" class="${index === 0 ? "is-active" : ""}" aria-selected="${index === 0}" aria-controls="hc-feed-list" data-kind-filter="${value}">${label}</button>`,
                                    )
                                    .join("")}
                            </div>
                            <div class="hc-tabs__actions">
                                <select class="hc-sort" data-help-sort aria-label="Sort discussions">
                                    <option value="newest">Latest activity</option>
                                    <option value="helpful">Most helpful</option>
                                    <option value="upvoted">Top voted</option>
                                    <option value="trending">Trending</option>
                                </select>
                                <button class="hc-secondary-button" type="button" data-open-create="GUIDE">New Guide</button>
                                <button class="hc-create-button" type="button" data-open-create="DISCUSSION">+ New Topic</button>
                            </div>
                        </div>
                        <div class="hc-table-head" aria-hidden="true">
                            <span>Topic</span>
                            <span>Category</span>
                            <span>Author</span>
                            <span class="hc-table-head__num">Replies</span>
                            <span class="hc-table-head__num">Helpful</span>
                            <span class="hc-table-head__num">Activity</span>
                        </div>
                        <div class="hc-feed__list" id="hc-feed-list">${entryMarkup}</div>
                        <div class="hc-no-results" hidden>No topics match this filter.</div>
                    </section>

                    <section class="hc-docs" aria-label="Category overview">
                        <div class="hc-docs__head">
                            <div>
                                <h2>Categories &amp; Guides</h2>
                                <p>Browse creator handbooks and reference threads by category.</p>
                            </div>
                            <button type="button" data-open-create="GUIDE">Create a guide</button>
                        </div>
                        <div class="hc-docs__grid">${docsMarkup}</div>
                    </section>

                    ${
                        rankedMarkup
                            ? `<aside class="hc-ranked" data-columns="${rankedSections.length}">${rankedMarkup}</aside>`
                            : ""
                    }
                </div>
            </div>

            <div class="hc-modal" data-create-modal hidden>
                <button class="hc-modal__scrim" type="button" data-close-modal aria-label="Close create dialog"></button>
                <section class="hc-dialog" role="dialog" aria-modal="true" aria-labelledby="hc-create-title">
                    <header><div><h2 id="hc-create-title">What do you want to post?</h2></div><button type="button" data-close-modal aria-label="Close">${UI_ICONS.close}</button></header>
                    <div class="hc-create-choices">${createChoices}</div>
                    <form class="hc-create-form" data-create-form hidden>
                        <input type="hidden" name="kind" value="DISCUSSION" />
                        <label>Category<select name="category" required>${categoryOptions}</select><small>Your public ID is assigned from this category automatically.</small></label>
                        <label>Title<input name="title" required minlength="6" maxlength="160" placeholder="Make it clear and specific" /></label>
                        <label>Details
                            <div class="hc-composer" data-composer>
                                <div class="hc-formatbar" aria-label="Formatting tools">
                                    <button type="button" data-format="bold" data-vd-tip="Bold" aria-label="Bold"><strong>B</strong></button>
                                    <button type="button" data-format="italic" data-vd-tip="Italic" aria-label="Italic"><em>I</em></button>
                                    <button type="button" data-format="code" data-vd-tip="Code block" aria-label="Code block"><span>&lt;/&gt;</span></button>
                                    <button type="button" class="hc-format-word" data-format="quote" data-vd-tip="Quote the text you selected" aria-label="Quote">Quote</button>
                                    <button type="button" class="hc-format-word" data-format="list" data-vd-tip="Bulleted list" aria-label="Bulleted list">List</button>
                                    <button type="button" class="hc-format-word" data-format="link" data-vd-tip="Insert a link" aria-label="Insert link">Link</button>
                                    <label class="hc-image-attach hc-format-word" data-vd-tip="Attach an image"><input type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif" data-image-input />Image</label>
                                </div>
                                <textarea name="body" required minlength="20" maxlength="20000" rows="7" placeholder="Share enough context for someone to help or learn."></textarea>
                                <div class="hc-attachment-list" data-attachment-list></div>
                            </div>
                            <small>Images over 5 MB need Premium.</small>
                        </label>
                        <div class="hc-ai-note">${STREAMLINE_ICONS.shieldCheck}<span><strong>Background moderation</strong><small>Your content publishes immediately. Automated safety review runs after posting.</small></span></div>
                        <p class="hc-form-status" data-form-status aria-live="polite"></p>
                        <footer><button type="button" class="hc-secondary" data-back-to-choices>Back</button><button type="submit">Publish</button></footer>
                    </form>
                </section>
            </div>

            ${
                canManage
                    ? `<div class="hc-modal" data-category-modal hidden>
                        <button class="hc-modal__scrim" type="button" data-close-modal aria-label="Close category dialog"></button>
                        <section class="hc-dialog hc-dialog--small" role="dialog" aria-modal="true" aria-labelledby="hc-category-title">
                            <header><div><small>Moderator tools</small><h2 id="hc-category-title">Create a category</h2></div><button type="button" data-close-modal aria-label="Close">${UI_ICONS.close}</button></header>
                            <form class="hc-create-form" data-category-form>
                                <label>Category code<input type="number" name="code" min="1" max="99" required placeholder="5" /><small>Code 5 creates posts numbered 501 to 599.</small></label>
                                <label>Name<input name="name" minlength="3" maxlength="80" required placeholder="Resources" /></label>
                                <label>Description<textarea name="description" rows="3" maxlength="240" placeholder="What belongs in this category?"></textarea></label>
                                <p class="hc-form-status" data-category-status aria-live="polite"></p>
                                <footer><button type="button" class="hc-secondary" data-close-modal>Cancel</button><button type="submit">Create category</button></footer>
                            </form>
                        </section>
                    </div>`
                    : ""
            }
        </div>
        <script defer src="/ux/help-community.js?v=20261110-devforum"></script>
    `;

    res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
