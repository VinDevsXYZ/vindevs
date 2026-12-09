import type { DeveloperNewsView } from "@contracts/home";
import { AppLink } from "../../components/app-link";
import { NewsPost } from "../../components/news-post";
import { PageHeading } from "../../components/page-structure";
import { SiteHeader } from "../../components/site-header";
import { getView } from "../../lib/view-api";

export const metadata = {
    title: "Developer news",
    description: "Updates and events for studios building across Steam, Epic Games, Roblox, and indie platforms.",
};

export default async function DeveloperNewsPage() {
    const { shell, data } = await getView<DeveloperNewsView>("/news");

    return (
        <>
            <SiteHeader
                returnTo="/news"
                signedIn={Boolean(shell.sessionUser)}
                unreadNotifications={data.unreadNotifications}
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <PageHeading
                    title="Developer news"
                    description={shell.description}
                />
                <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
                    <section
                        aria-label="Published updates"
                        className="grid min-w-0 gap-3"
                    >
                        {data.posts.map((post) => (
                            <NewsPost key={post.id} post={post} />
                        ))}
                    </section>
                    <aside
                        aria-label="Game promotions"
                        className="grid gap-2 rounded-lg border border-line bg-surface p-4"
                    >
                        <h2 className="!text-lg">Game promotions</h2>
                        <p className="text-sm text-ink-muted">
                            Find games that pay to be featured on VinDevs.
                        </p>
                        <AppLink
                            className="legal-link min-h-(--vd-target) w-fit content-center text-sm underline underline-offset-4"
                            href="/promoted-games"
                        >
                            Browse paid promotions
                        </AppLink>
                    </aside>
                </div>
            </main>
        </>
    );
}
