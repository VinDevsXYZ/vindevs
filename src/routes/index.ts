import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import {
    HOME_DESCRIPTION,
    load as loadHomeView,
} from "@/views";
import {
    renderButton,
    renderPage,
} from "@utils/render";
import {
    type NewsCategory,
} from "@/services/DiscoveryService";
import type { HomeNews } from "@contracts/home";

const escapeHtml = (value: string) =>
    value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const categoryLabels: Record<NewsCategory, string> = {
    NEWS: "News",
    UPDATE: "Update log",
    EVENT: "Event",
};

// Technical schematic banners for every published post, with zero circular edges.
const bannerArt: Record<NewsCategory, string> = {
    NEWS: `<path d="M52 24h216v92H52zM52 44h216M108 44v72M64 34h8m8 0h8m8 0h8" stroke-width="1.5" />
        <path d="M124 58h128v24H124zm0 34h60v14h-60zm68 0h60v14h-60z" fill="currentColor" fill-opacity=".16" />
        <path d="M66 60h28v12H66zm0 20h28v12H66zm0 20h28v8H66z" fill="currentColor" fill-opacity=".24" />`,
    UPDATE: `<path d="M56 28h208v24H56zm0 32h208v24H56zm0 32h208v24H56z" fill="currentColor" fill-opacity=".14" stroke-width="1.5" />
        <path d="M72 40h10m-10 32h10m-10 32h10m16-64h140m-140 32h112m-112 32h84" stroke-width="1.75" />`,
    EVENT: `<path d="M56 30h208v84H56zM56 50h208M104 20v18m112-18v18M124 50v64m72-64v64M56 82h208" stroke-width="1.5" />
        <path d="M124 50h72v32h-72z" fill="currentColor" fill-opacity=".28" />`,
};

const renderBanner = (category: NewsCategory, badgeText: string) => `
    <span class="home-update-art" data-category="${escapeHtml(category)}" aria-hidden="true">
        <span class="home-update-art__tag">${escapeHtml(badgeText)}</span>
        <svg viewBox="0 0 320 140" fill="none" stroke="currentColor">
            <path d="M28 18H16v12m276-12h12v12M28 122H16v-12m276 12h12v-12M6 70h30m248 0h30" opacity=".45" />
            ${bannerArt[category] ?? bannerArt.NEWS}
        </svg>
    </span>
`;

const renderMeta = (post: HomeNews<Date>, label: string) => `
    <span class="home-update-meta">
        <span>${escapeHtml(label)}</span>
        <time datetime="${post.createdAt.toISOString()}">${post.createdAt.toLocaleDateString(
            "en-US",
            { month: "short", day: "numeric", year: "numeric" }
        )}</time>
    </span>
`;

const renderPostCopy = (post: HomeNews<Date>) => {
    const highlights = post.highlights.filter((item) => item.trim());
    return `
        <div class="home-update-copy">
            <p>${escapeHtml(post.body)}</p>
            ${
                highlights.length
                    ? `<ol class="home-update-highlights">${highlights
                          .map((item) => {
                              const [title, ...description] = item.split("::");
                              const detail = description.join("::").trim();
                              return `<li><strong>${escapeHtml(title.trim())}</strong>${
                                  detail ? `<p>${escapeHtml(detail)}</p>` : ""
                              }</li>`;
                          })
                          .join("")}</ol>`
                    : ""
            }
        </div>
    `;
};

export async function GET(req: Request, res: Response) {
    // Reads and the pinned-first ordering live in src/views/index.ts.
    const view = await loadHomeView(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Home unavailable.");
    }
    const { shell } = view.envelope;
    const { announcement, news } = view.envelope.data;
    const sessionUser = shell.sessionUser;

    return res.send(
        renderPage({
            ...shell,
            body: `
                <section class="home-intro" aria-labelledby="home-title">
                    <div class="home-intro-copy">
                        <span class="home-intro-kicker">VinDevs Platform</span>
                        <h1 id="home-title">Roblox commissions, run like a build.</h1>
                        <p>${HOME_DESCRIPTION} Payment stays protected until you approve the work.</p>
                    </div>
                    <div class="home-intro-actions">
                        ${renderButton({ label: "Browse marketplace", href: "/marketplace" })}
                        ${renderButton({ label: "Browse creators", href: "/portfolios", tone: "secondary" })}
                    </div>
                </section>
                ${
                    announcement
                        ? `<section class="home-announcement" id="announcement" aria-labelledby="announcement-title">
                            <header class="home-announcement-banner">
                                <div class="home-announcement-heading">
                                    ${renderMeta(announcement, "Featured announcement")}
                                    <h2 id="announcement-title">${escapeHtml(announcement.title)}</h2>
                                </div>
                                ${renderBanner(
                                    announcement.category,
                                    categoryLabels[announcement.category] ?? "Announcement"
                                )}
                            </header>
                            ${renderPostCopy(announcement)}
                        </section>`
                        : ""
                }
                ${
                    news.length
                        ? `<section class="home-news" id="latest-news" aria-labelledby="latest-news-title">
                            <header class="home-news-header">
                                <h2 id="latest-news-title">Latest news</h2>
                                <span>Release notes, platform updates, and community events</span>
                            </header>
                            <div class="home-news-list">
                                ${news
                                    .map(
                                        (post, index) => `
                                    <details class="home-news-post"${index === 0 ? " open" : ""}>
                                        <summary>
                                            ${renderBanner(
                                                post.category,
                                                categoryLabels[post.category] ?? "News"
                                            )}
                                            <span class="home-news-title">
                                                ${renderMeta(post, categoryLabels[post.category] ?? "News")}
                                                <strong>${escapeHtml(post.title)}</strong>
                                            </span>
                                            <span class="home-news-chevron" aria-hidden="true"></span>
                                        </summary>
                                        ${renderPostCopy(post)}
                                    </details>`
                                    )
                                    .join("")}
                            </div>
                        </section>`
                        : ""
                }
            `,
        })
    );
}
