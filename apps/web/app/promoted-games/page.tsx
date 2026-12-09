import type { Metadata } from "next";
import { AppLink } from "../../components/app-link";
import { VdIcon } from "../../components/icons";
import { PageHeading } from "../../components/page-structure";
import { SiteHeader } from "../../components/site-header";
import { getView } from "../../lib/view-api";

type GamePromotionItem = {
    id: string;
    placeId: number;
    gameName?: string | null;
    creatorName?: string | null;
    activePlayers?: number | null;
    visits?: number | null;
    favorites?: number | null;
    thumbnailUrl?: string | null;
    status: string;
};

type PromotedGamesView = {
    activePromotions: GamePromotionItem[];
    ownedPromotions: GamePromotionItem[];
    paidPromotionSellable: boolean;
};

export const metadata: Metadata = {
    title: "Promoted games",
    description:
        "Featured games on VinDevs across Steam, Epic Games, Roblox, and indie studios with live stats.",
};

function PromotionCard({ promo }: { promo: GamePromotionItem }) {
    const robloxUrl = `https://www.roblox.com/games/${encodeURIComponent(String(promo.placeId))}`;
    return (
        <li className="vd-gallery-card">
            <div
                className={
                    promo.thumbnailUrl
                        ? "vd-frame"
                        : "vd-frame vd-frame--empty"
                }
            >
                {promo.thumbnailUrl ? (
                    <img
                        src={promo.thumbnailUrl}
                        alt={promo.gameName || `Game ${promo.placeId}`}
                        loading="lazy"
                    />
                ) : (
                    <span className="vd-stud-mark" aria-hidden="true" />
                )}
            </div>
            <div className="vd-gallery-card__body">
                {promo.creatorName && (
                    <p className="vd-gallery-card__meta">
                        By {promo.creatorName}
                    </p>
                )}
                <h3>
                    <a href={robloxUrl} target="_blank" rel="noreferrer">
                        {promo.gameName || `Place ${promo.placeId}`}
                    </a>
                </h3>
                <p className="text-sm text-ink-muted tabular-nums">
                    {typeof promo.activePlayers === "number"
                        ? `${promo.activePlayers.toLocaleString("en-US")} playing`
                        : "Player count unavailable"}
                    {typeof promo.visits === "number"
                        ? ` · ${promo.visits.toLocaleString("en-US")} visits`
                        : ""}
                </p>
            </div>
            <div className="vd-gallery-card__footer text-xs text-ink-muted">
                <span>
                    {typeof promo.favorites === "number"
                        ? `${promo.favorites.toLocaleString("en-US")} favorites`
                        : "Roblox experience"}
                </span>
                <span className="inline-flex items-center gap-1 font-medium text-ink">
                    <VdIcon name="external" size={13} />
                    <span>Open on Roblox</span>
                </span>
            </div>
        </li>
    );
}

export default async function PromotedGamesPage() {
    const { shell, data } = await getView<PromotedGamesView>("/promoted-games");

    return (
        <>
            <SiteHeader
                returnTo="/promoted-games"
                signedIn={Boolean(shell.sessionUser)}
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <PageHeading
                    title="Promoted games"
                    description="Featured games across Steam, Epic Games, Roblox, and indie studios with live player, visit, and favorite counts."
                    actions={
                        <div className="flex flex-wrap gap-2">
                            <AppLink
                                href="/workspaces/game-ops"
                                className="vd-primary inline-flex min-h-(--vd-target) items-center gap-2 px-4 text-sm font-semibold"
                            >
                                <VdIcon name="gameOps" size={16} />
                                <span>Analyze in Game Ops</span>
                            </AppLink>
                            <a
                                href="/workspaces/consultation?topic=monetization"
                                className="vd-quiet-button"
                            >
                                <VdIcon name="sparkles" size={16} />
                                <span>Promote a game</span>
                            </a>
                        </div>
                    }
                />

                {data.ownedPromotions.length > 0 && (
                    <section className="grid gap-3">
                        <h2>Your promotions</h2>
                        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                            {data.ownedPromotions.map((promo) => (
                                <PromotionCard key={promo.id} promo={promo} />
                            ))}
                        </ul>
                    </section>
                )}

                <section className="grid gap-3">
                    <div className="vd-results-heading">
                        <h2>Featured experiences</h2>
                        <span>
                            {data.activePromotions.length}{" "}
                            {data.activePromotions.length === 1
                                ? "game"
                                : "games"}
                        </span>
                    </div>
                    {data.activePromotions.length ? (
                        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                            {data.activePromotions.map((promo) => (
                                <PromotionCard key={promo.id} promo={promo} />
                            ))}
                        </ul>
                    ) : (
                        <div className="vd-card grid gap-3 p-6">
                            <h3>No active promotions right now</h3>
                            <p className="text-sm text-ink-muted">
                                {data.paidPromotionSellable
                                    ? "Submit your Steam, Epic Games, or Roblox game link to feature it here and in Developer Updates."
                                    : "Game promotions are currently paused while Game Ops consultations are open."}
                            </p>
                            <div className="flex flex-wrap gap-2">
                                <AppLink
                                    href="/workspaces/game-ops"
                                    className="vd-quiet-button"
                                >
                                    <VdIcon name="gameOps" size={16} />
                                    <span>Open Game Ops</span>
                                </AppLink>
                                <AppLink
                                    href="/workspaces/consultation"
                                    className="vd-quiet-button"
                                >
                                    <VdIcon name="budget" size={16} />
                                    <span>Request consultation</span>
                                </AppLink>
                            </div>
                        </div>
                    )}
                </section>
            </main>
        </>
    );
}
