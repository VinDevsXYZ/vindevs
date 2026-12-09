import type {
    ExperienceReading,
    PriceFinding,
    PrivateGameReading,
    SecurityFinding,
} from "@contracts/game-operations";
import {
    BANDS,
    bandsSold,
    priceFindings,
    priceLadder,
    rate,
    securityPosture,
} from "./analysis";

const integers = new Intl.NumberFormat("en");
const percents = new Intl.NumberFormat("en", {
    style: "percent",
    maximumFractionDigits: 1,
});
const dates = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: "UTC",
});
const section = "grid min-w-0 gap-3 border-t border-line pt-4";
const panel = "grid min-w-0 gap-3 rounded-lg border border-line bg-surface p-4";
const scopeNote: Record<ExperienceReading["passScope"], string> = {
    catalog: "Full catalogue",
    partial: "Long catalogue, first pages only",
    unavailable: "Catalogue unavailable",
};

const value = (count: number | null | undefined) =>
    count == null ? "Unavailable" : integers.format(count);
const percentage = (score: number | null) =>
    score === null ? "No eligible players" : percents.format(score);
const price = (amount: number | null) =>
    amount === null ? "—" : `${integers.format(amount)} R$`;

export function PublicActivity({
    games,
    checkedAt,
    ownUniverseId,
}: {
    games: ExperienceReading[];
    checkedAt: string;
    ownUniverseId?: string;
}) {
    return (
        <section
            id="activity"
            className={section}
            aria-labelledby="activity-heading"
        >
            <div className="grid gap-1">
                <h2 id="activity-heading">Live activity</h2>
                <p className="text-sm text-ink-muted">
                    Roblox snapshot at{" "}
                    <time dateTime={checkedAt}>
                        {new Date(checkedAt).toLocaleString("en", {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: "UTC",
                        })}{" "}
                        UTC
                    </time>
                    . Visits and favorites are lifetime totals.
                </p>
            </div>
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                {games.map((game) => (
                    <li
                        key={game.universeId}
                        className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,2fr)] sm:items-start"
                    >
                        <div className="min-w-0">
                            <a
                                href={`https://www.roblox.com/games/${game.placeId}`}
                                className="inline-flex min-h-(--vd-target) items-center break-anywhere font-semibold underline underline-offset-4"
                            >
                                {game.name}
                            </a>
                            <p className="break-anywhere text-sm text-ink-muted">
                                {game.universeId === ownUniverseId
                                    ? "Your game"
                                    : "Comparison"}
                                {game.creator && ` - ${game.creator}`}
                            </p>
                        </div>
                        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                            {[
                                ["Playing now", value(game.playing)],
                                ["Visits", value(game.visits)],
                                ["Favorites", value(game.favorites)],
                                [
                                    "Last updated",
                                    game.updatedAt
                                        ? dates.format(new Date(game.updatedAt))
                                        : "Unavailable",
                                ],
                            ].map(([label, number]) => (
                                <div key={label} className="grid gap-1">
                                    <dt className="text-ink-muted">{label}</dt>
                                    <dd className="font-semibold tabular-nums">
                                        {number}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                    </li>
                ))}
            </ul>
        </section>
    );
}

const findingTone: Record<PriceFinding["kind"], string> = {
    blocked: "border-(--vd-danger-border) bg-(--vd-danger-surface)",
    entry: "border-(--vd-warning-border) bg-(--vd-warning-surface)",
    range: "border-(--vd-warning-border) bg-(--vd-warning-surface)",
    gap: "border-line bg-surface",
    clear: "border-line bg-surface",
};
const findingLabel: Record<PriceFinding["kind"], string> = {
    blocked: "Losing sales",
    entry: "Entry price",
    range: "Price range",
    gap: "Unserved band",
    clear: "No action",
};

export function Monetization({
    games,
}: {
    games: [ExperienceReading, ...ExperienceReading[]];
}) {
    const [own, ...peers] = games;
    const findings = priceFindings(own, peers);
    const ladders = games.map((game) => ({
        game,
        ladder: priceLadder(game),
    }));
    return (
        <section
            id="passes"
            className={section}
            aria-labelledby="passes-heading"
        >
            <div className="grid gap-1">
                <h2 id="passes-heading">Pricing</h2>
                <p className="text-sm text-ink-muted">
                    Every pass each game sells, read from its catalogue when you
                    ran this. Prices are the public Robux price; players in some
                    regions see a different one. Roblox does not publish
                    anyone’s sales, so nothing here counts purchases — your own
                    numbers go in the report below.
                </p>
            </div>

            <ol className="grid gap-2">
                {findings.map((item) => (
                    <li
                        key={item.id}
                        className={`grid gap-1 rounded-lg border p-4 ${findingTone[item.kind]}`}
                    >
                        <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                            {findingLabel[item.kind]}
                        </p>
                        <strong className="break-anywhere">{item.title}</strong>
                        <p className="max-w-prose text-sm">{item.detail}</p>
                    </li>
                ))}
            </ol>

            <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                <table className="w-full min-w-[34rem] border-collapse text-sm">
                    <caption className="px-4 pt-4 text-left text-sm text-ink-muted">
                        Where each game’s prices sit. A filled band means that
                        game sells at least one pass in it.
                    </caption>
                    <thead>
                        <tr className="border-b border-line text-left">
                            <th scope="col" className="p-3 font-semibold">
                                Game
                            </th>
                            <th scope="col" className="p-3 font-semibold">
                                On sale
                            </th>
                            <th scope="col" className="p-3 font-semibold">
                                Entry
                            </th>
                            <th scope="col" className="p-3 font-semibold">
                                Median
                            </th>
                            <th scope="col" className="p-3 font-semibold">
                                Top
                            </th>
                            {BANDS.map((band) => (
                                <th
                                    key={band.id}
                                    scope="col"
                                    className="p-3 text-center text-xs font-semibold text-ink-muted"
                                >
                                    {band.label}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {ladders.map(({ game, ladder }) => {
                            const sold = bandsSold(ladder.prices);
                            return (
                                <tr
                                    key={game.universeId}
                                    className="border-b border-line-subtle last:border-0"
                                >
                                    <th
                                        scope="row"
                                        className="p-3 text-left font-semibold"
                                    >
                                        <span className="break-anywhere">
                                            {game === own
                                                ? `${game.name} (yours)`
                                                : game.name}
                                        </span>
                                        {game.passScope !== "catalog" && (
                                            <small className="block font-normal text-ink-muted">
                                                {scopeNote[game.passScope]}
                                            </small>
                                        )}
                                    </th>
                                    <td className="p-3 tabular-nums">
                                        {ladder.prices.length}
                                        {ladder.unbuyable.length > 0 && (
                                            <small className="block text-(--vd-danger-text)">
                                                {ladder.unbuyable.length}{" "}
                                                blocked
                                            </small>
                                        )}
                                    </td>
                                    <td className="p-3 tabular-nums">
                                        {price(ladder.entry)}
                                    </td>
                                    <td className="p-3 tabular-nums">
                                        {price(ladder.median)}
                                    </td>
                                    <td className="p-3 tabular-nums">
                                        {price(ladder.top)}
                                    </td>
                                    {BANDS.map((band) => (
                                        <td
                                            key={band.id}
                                            className="p-3 text-center"
                                        >
                                            <span
                                                aria-hidden="true"
                                                className={`inline-block size-3 rounded-sm border ${sold.has(band.id) ? "border-(--vd-accent-solid) bg-(--vd-accent-solid)" : "border-line"}`}
                                            />
                                            <span className="sr-only">
                                                {sold.has(band.id)
                                                    ? `Sells in ${band.label} Robux`
                                                    : `Nothing in ${band.label} Robux`}
                                            </span>
                                        </td>
                                    ))}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            <div className="grid gap-3 lg:grid-cols-2">
                {ladders.map(({ game, ladder }) => (
                    <details
                        key={game.universeId}
                        className={panel + " content-start"}
                        open={game === own}
                    >
                        <summary className="legal-contents-summary flex min-h-(--vd-target) cursor-pointer items-center justify-between gap-3">
                            <span className="grid min-w-0 gap-1">
                                <strong className="break-anywhere">
                                    {game.name}
                                </strong>
                                <span className="text-sm text-ink-muted">
                                    {game.passes.length} in the catalogue -{" "}
                                    {ladder.prices.length} buyable
                                </span>
                            </span>
                        </summary>
                        {game.passes.length > 0 ? (
                            <ul className="divide-y divide-line">
                                {game.passes.map((pass) => (
                                    <li
                                        key={pass.id}
                                        className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 text-sm"
                                    >
                                        <a
                                            href={`https://www.roblox.com/game-pass/${pass.id}`}
                                            className="inline-flex min-h-(--vd-target) w-fit items-center break-anywhere underline underline-offset-4"
                                        >
                                            {pass.name}
                                        </a>
                                        <span className="text-right tabular-nums">
                                            {pass.onSale === false ? (
                                                <span className="text-(--vd-danger-text)">
                                                    Off sale
                                                </span>
                                            ) : pass.price === null ? (
                                                <span className="text-(--vd-danger-text)">
                                                    No price
                                                </span>
                                            ) : (
                                                price(pass.price)
                                            )}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="text-sm text-ink-muted">
                                {game.passScope === "unavailable"
                                    ? "Roblox did not return a pass list for this game."
                                    : "This game sells no passes."}
                            </p>
                        )}
                    </details>
                ))}
            </div>
        </section>
    );
}

const severityTone = {
    critical: "border-(--vd-danger-border) bg-(--vd-danger-surface)",
    severe: "border-(--vd-warning-border) bg-(--vd-warning-surface)",
    moderate: "border-line bg-surface",
} as const;
const severityLabel = {
    critical: "Critical",
    severe: "Severe",
    moderate: "Moderate",
} as const;
const statusLabel = {
    pass: "Cleared",
    "needs-review": "Needs review",
    unverified: "Not reviewed",
} as const;

function FindingCard({
    finding,
    rank,
}: {
    finding: SecurityFinding;
    rank?: number;
}) {
    return (
        <li
            className={`grid gap-2 rounded-lg border p-4 ${severityTone[finding.severity]}`}
        >
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide">
                <span>{severityLabel[finding.severity]}</span>
                <span className="text-ink-muted">
                    {statusLabel[finding.status]}
                </span>
                {rank !== undefined && (
                    <span className="ml-auto text-ink-muted">#{rank}</span>
                )}
            </div>
            <strong className="break-anywhere">{finding.title}</strong>
            <p className="max-w-prose text-sm">
                <span className="text-ink-muted">If it is wrong: </span>
                {finding.exposure}
            </p>
            <p className="max-w-prose text-sm">
                <span className="text-ink-muted">Fix: </span>
                {finding.remediation}
            </p>
        </li>
    );
}

export function PrivateMetrics({
    game,
    report,
}: {
    game: ExperienceReading;
    report: PrivateGameReading | null;
}) {
    const funnel = report?.firstSession;
    const d1 = report?.nextDay;
    const posture = securityPosture(report);
    return (
        <>
            {report && (
                <section
                    id="readings"
                    className={section}
                    aria-labelledby="readings-heading"
                >
                    <h2 id="readings-heading">Your readings</h2>
                    <p className="break-anywhere text-sm text-ink-muted">
                        {game.name} - {report.startDate} to {report.endDate} -
                        from the report you imported
                    </p>
                    <dl className={panel + " sm:grid-cols-2 lg:grid-cols-4"}>
                        {[
                            ["Active players", value(report.activePlayers)],
                            [
                                "Players who paid",
                                report.payingPlayers !== undefined &&
                                report.activePlayers !== undefined
                                    ? `${value(report.payingPlayers)} of ${value(report.activePlayers)} - ${percentage(rate(report.payingPlayers, report.activePlayers))}`
                                    : "Unavailable",
                            ],
                            [
                                "Robux earned",
                                report.earnedRobux === undefined
                                    ? "Unavailable"
                                    : price(report.earnedRobux),
                            ],
                            [
                                "Returned the next day",
                                d1
                                    ? `${value(d1.returned)} of ${value(d1.newPlayers)} - ${percentage(rate(d1.returned, d1.newPlayers))}`
                                    : "Unavailable",
                            ],
                        ].map(([label, number]) => (
                            <div key={label} className="grid gap-1 text-sm">
                                <dt className="text-ink-muted">{label}</dt>
                                <dd className="font-semibold tabular-nums">
                                    {number}
                                </dd>
                            </div>
                        ))}
                    </dl>
                    {funnel && (
                        <div className={panel}>
                            <h3 className="!text-lg">First session</h3>
                            <p className="text-sm">
                                {value(funnel.joined)} joined -{" "}
                                {value(funnel.firstAction)} took the first
                                action - {value(funnel.firstReward)} got the
                                first reward
                            </p>
                            <p className="text-sm text-ink-muted">
                                Join to first action{" "}
                                {percentage(
                                    rate(funnel.firstAction, funnel.joined),
                                )}{" "}
                                - First action to first reward{" "}
                                {percentage(
                                    rate(
                                        funnel.firstReward,
                                        funnel.firstAction,
                                    ),
                                )}
                            </p>
                        </div>
                    )}
                    {(report.passFunnel?.length ?? 0) > 0 && (
                        <div className={panel}>
                            <h3 className="!text-lg">
                                Where purchases drop off
                            </h3>
                            <ul className="divide-y divide-line">
                                {report.passFunnel?.map((pass) => {
                                    const title =
                                        game.passes.find(
                                            (entry) => entry.id === pass.passId,
                                        )?.name ?? `Pass ${pass.passId}`;
                                    const interest = rate(
                                        pass.prompted,
                                        pass.shown,
                                    );
                                    const purchased = rate(
                                        pass.purchased,
                                        pass.prompted,
                                    );
                                    const nextCheck =
                                        interest === null
                                            ? "Check whether the offer is reaching players."
                                            : purchased === null ||
                                                interest < purchased
                                              ? "Start by reviewing when players see the offer and whether the perk is clear."
                                              : "Start by reviewing the purchase prompt, the listed price, and whether confirmed purchases grant the perk.";
                                    return (
                                        <li
                                            key={pass.passId}
                                            className="grid gap-1 py-3 text-sm"
                                        >
                                            <strong className="break-anywhere">
                                                {title}
                                            </strong>
                                            <p className="tabular-nums">
                                                {value(pass.shown)} saw it -{" "}
                                                {value(pass.prompted)} opened
                                                the prompt -{" "}
                                                {value(pass.purchased)} bought
                                            </p>
                                            <p className="text-ink-muted">
                                                Offer to prompt{" "}
                                                {percentage(interest)} - Prompt
                                                to purchase{" "}
                                                {percentage(purchased)}
                                            </p>
                                            <p>{nextCheck}</p>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    )}
                </section>
            )}

            <section
                id="security"
                className={section}
                aria-labelledby="security-heading"
            >
                <div className="grid gap-1">
                    <h2 id="security-heading">Security posture</h2>
                    <p className="max-w-prose text-sm text-ink-muted">
                        Findings are ordered by what it costs to be wrong about
                        them, not by the order you answered. The score is how
                        much of the review has been done and reported — it is
                        your team’s own answers, so a check nobody has looked at
                        counts the same as one that failed.
                    </p>
                </div>

                <div
                    className={
                        panel +
                        " sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center"
                    }
                >
                    <p className="grid gap-1">
                        <span className="text-4xl font-bold tabular-nums">
                            {posture.score}
                            <span className="text-lg text-ink-muted">/100</span>
                        </span>
                        <span className="text-sm text-ink-muted">
                            Review coverage
                        </span>
                    </p>
                    <dl className="grid grid-cols-3 gap-3 text-sm">
                        {[
                            ["Cleared", posture.counts.pass],
                            ["Need review", posture.counts.needsReview],
                            ["Not reviewed", posture.counts.unverified],
                        ].map(([label, number]) => (
                            <div key={label} className="grid gap-1">
                                <dt className="text-ink-muted">{label}</dt>
                                <dd className="text-xl font-semibold tabular-nums">
                                    {number}
                                </dd>
                            </div>
                        ))}
                    </dl>
                    <p className="text-sm text-ink-muted sm:col-span-2">
                        {posture.reviewedOn
                            ? `Last reviewed ${posture.reviewedOn}.`
                            : "No review imported yet. Every check below counts as not reviewed."}
                    </p>
                </div>

                {posture.open.length > 0 && (
                    <div className="grid gap-2">
                        <h3 className="!text-lg">
                            Work queue - {posture.open.length} open
                        </h3>
                        <ol className="grid gap-2">
                            {posture.open.map((finding, index) => (
                                <FindingCard
                                    key={finding.check}
                                    finding={finding}
                                    rank={index + 1}
                                />
                            ))}
                        </ol>
                    </div>
                )}

                {posture.cleared.length > 0 && (
                    <details className="grid gap-2">
                        <summary className="legal-contents-summary flex min-h-(--vd-target) w-fit cursor-pointer items-center gap-3 text-sm">
                            {posture.cleared.length} cleared
                        </summary>
                        <ul className="grid gap-2 pt-2">
                            {posture.cleared.map((finding) => (
                                <FindingCard
                                    key={finding.check}
                                    finding={finding}
                                />
                            ))}
                        </ul>
                    </details>
                )}

                <a
                    href="https://create.roblox.com/docs/scripting/security/client-server-boundary"
                    className="legal-link inline-flex min-h-(--vd-target) w-fit items-center px-2 text-sm underline underline-offset-4"
                >
                    Roblox’s server security guide
                </a>
            </section>
        </>
    );
}
