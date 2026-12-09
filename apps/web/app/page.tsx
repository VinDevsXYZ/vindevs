import { AppLink } from "../components/app-link";
import type { Metadata } from "next";
import type { HomeViewData } from "@contracts/home";
import { Feed } from "../components/feed";
import { NewsPost, newsDate, newsLabels } from "../components/news-post";
import { FeedAvatar } from "../components/feed-avatar";
import { VdIcon } from "../components/icons";
import { PageHeading } from "../components/page-structure";
import { SiteHeader } from "../components/site-header";
import { getView } from "../lib/view-api";

export const metadata: Metadata = {
    title: "What game developers are shipping",
    description:
        "Developer tools, release notes, and news for studios shipping across Steam, Epic Games, Roblox, and indie platforms.",
};

export default async function HomePage() {
    const { data } = await getView<HomeViewData>("/");
    const { announcement, news, posts, viewer } = data;
    const updates = announcement ? [announcement, ...news] : news;

    return (
        <>
            <SiteHeader
                returnTo="/"
                signedIn={Boolean(viewer)}
                unreadNotifications={viewer?.unreadNotifications}
                userName={viewer?.name}
                avatarUrl={viewer?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <PageHeading
                    title="What game developers are shipping"
                    description="Track live game metrics in Game Ops, organize studio work across Steam, Epic Games, and Roblox, and follow release updates from other builders."
                    illustration="assets"
                    actions={
                        viewer ? (
                            <AppLink
                                href="/workspaces/game-ops"
                                className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                            >
                                Open Game Ops
                            </AppLink>
                        ) : (
                            <a
                                href="/login?redirect=%2F"
                                className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                            >
                                Sign in
                            </a>
                        )
                    }
                />
                <div className="vd-home-grid">
                    <section
                        className="vd-home-feed grid min-w-0 gap-4"
                        aria-label="Developer posts"
                    >
                        <Feed initialPosts={posts} viewer={viewer} />
                        {announcement && (
                            <NewsPost post={announcement} pinned />
                        )}
                        {!posts.length && !announcement && (
                            <p className="py-4 text-ink-muted">
                                New developer posts will appear here.
                            </p>
                        )}
                    </section>
                    <aside
                        className="vd-home-account grid min-w-0 gap-3"
                        aria-label={viewer ? "Your account" : "Get started"}
                    >
                        {viewer ? (
                            <div className="vd-card grid gap-3 p-4">
                                <div className="flex min-w-0 items-center gap-3">
                                    <FeedAvatar
                                        name={viewer.name}
                                        src={viewer.avatarUrl}
                                        size={40}
                                    />
                                    <div className="grid min-w-0">
                                        <strong className="break-anywhere">
                                            {viewer.name}
                                        </strong>
                                        {viewer.headline ? (
                                            <span className="break-anywhere text-xs text-ink-muted">
                                                {viewer.headline}
                                            </span>
                                        ) : (
                                            <AppLink
                                                href="/profile"
                                                className="text-xs text-accent-text hover:underline"
                                            >
                                                Add your title
                                            </AppLink>
                                        )}
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="vd-card grid gap-3 p-4">
                                <h2 className="!text-lg">
                                    Join the discussion
                                </h2>
                                <p className="text-sm text-ink-muted">
                                    Post build logs, compare game metrics in
                                    Game Ops, and follow other Roblox studios.
                                </p>
                                <AppLink
                                    className="vd-quiet-button w-full"
                                    href="/workspaces/game-ops"
                                >
                                    Preview Game Ops
                                </AppLink>
                            </div>
                        )}
                    </aside>
                    <aside
                        className="vd-home-news grid min-w-0 gap-4"
                        aria-label="News and promotions"
                    >
                        {updates.length > 0 && (
                            <section className="vd-card grid gap-2 p-4">
                                <h2 className="flex items-center gap-2 !text-lg">
                                    <VdIcon name="news" size={17} />
                                    <span>Developer updates</span>
                                </h2>
                                <ul className="divide-y divide-line-subtle">
                                    {updates.slice(0, 5).map((post) => (
                                        <li key={post.id} className="py-1 first:pt-0 last:pb-0">
                                            <AppLink
                                                href={`/news#post-${post.id}`}
                                                className="-mx-2 grid min-h-(--vd-target) gap-1 rounded-md px-2.5 py-2 text-sm text-ink-muted transition hover:bg-canvas-subtle hover:text-ink"
                                            >
                                                <strong className="break-anywhere text-ink">
                                                    {post.title}
                                                </strong>
                                                <span className="text-xs">
                                                    {newsLabels[post.category]}{" "}
                                                    ·{" "}
                                                    {newsDate(
                                                        post.publishedAt ??
                                                            post.createdAt,
                                                    )}
                                                </span>
                                            </AppLink>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}
                        <section className="vd-card grid gap-3 p-4">
                            <div className="grid gap-1">
                                <h2 className="flex items-center gap-2 !text-lg">
                                    <VdIcon name="sparkles" size={17} />
                                    <span>Game promotions</span>
                                </h2>
                                <p className="text-xs text-ink-muted">
                                    Discover featured Roblox experiences running campaigns.
                                </p>
                            </div>
                            <AppLink
                                href="/promoted-games"
                                className="vd-quiet-button w-full justify-between"
                            >
                                <span>Browse paid promotions</span>
                                <VdIcon name="external" size={14} />
                            </AppLink>
                        </section>
                    </aside>
                </div>
            </main>
        </>
    );
}
