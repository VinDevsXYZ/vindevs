import type { Metadata } from "next";
import type {
    NetworkDirectoryCounts,
    NetworkTerm,
    NetworkViewData,
} from "@contracts/network";
import { SiteHeader } from "../../components/site-header";
import { getView } from "../../lib/view-api";

const path = "/network";

export const metadata: Metadata = {
    title: "Guild & Partner Network",
    description:
        "Independent game development communities across Steam, Epic Games, Roblox, and indie engines connected through VinDevs.",
};

const guildBenefits = [
    "A public listing in the community directory",
    "Discovery across VinDevs",
    "Marketplace participation",
    "Eligibility for free verification",
];

const steps = [
    [
        "Apply",
        "Submit a working Discord invite, a link to your rules, and a description of how you moderate your community.",
    ],
    ["Review", "A VinDevs superuser reviews your application."],
    [
        "Qualify",
        "Guild review assesses legitimacy and safety. Partner review uses the published standards. Communities that fall short of Partner standards can still qualify as Guilds.",
    ],
    [
        "Subscribe",
        "If approved for Partner, your community can choose to subscribe.",
    ],
    [
        "Activate",
        "Your community appears in the directory. Partner tools become available when the subscription starts.",
    ],
];

const numberFormat = new Intl.NumberFormat("en-GB");

function DirectorySummary({
    directory,
}: {
    directory: NetworkDirectoryCounts;
}) {
    if (!directory.available)
        return (
            <p>
                Live counts are unavailable. Browse the directory for current
                listings.
            </p>
        );
    if (directory.empty)
        return (
            <p>
                Applications are open. Approved communities will appear in the
                directory.
            </p>
        );
    const metrics = [
        ["Communities", directory.total],
        ["Guilds", directory.guilds],
        ["Partners", directory.partners],
    ] as const;
    return (
        <dl className="grid grid-cols-3 divide-x divide-line rounded-lg border border-line bg-surface">
            {metrics.map(([label, count]) => (
                <div key={label} className="grid gap-1 p-3">
                    <dt className="text-xs text-ink-muted">{label}</dt>
                    <dd className="break-anywhere text-2xl font-semibold tabular-nums">
                        {numberFormat.format(count)}
                    </dd>
                </div>
            ))}
        </dl>
    );
}

function TermsList({ entries }: { entries: NetworkTerm[] }) {
    return (
        <ul className="grid gap-x-6 sm:grid-cols-2">
            {entries.map(({ key, title, detail }) => (
                <li
                    className="grid content-start gap-1 border-t border-line py-4"
                    key={key}
                >
                    <h3 className="!text-base">{title}</h3>
                    <p className="text-sm">{detail}</p>
                </li>
            ))}
        </ul>
    );
}

export default async function NetworkPage() {
    const { shell, data } = await getView<NetworkViewData>(path);
    const partnerBenefits = [
        "Everything included in Guild membership",
        "Partner dashboard, community analytics, and an enhanced directory listing",
        "Eligibility for featured placement and member creator and reward programs",
        "A named VinDevs contact, escalation form, and staff-network requests",
        `Up to $${numberFormat.format(data.partnerEventSupportUsdPerMonth)} per month toward approved event costs`,
        `${data.partnerGraceDays} days of continued access after a term lapses`,
    ];
    return (
        <>
            <SiteHeader returnTo={path} signedIn={Boolean(shell.sessionUser)} />
            <main className="mx-auto flex w-full max-w-[72rem] flex-col gap-12 px-4 py-8 sm:px-8 sm:py-12">
                <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,21rem)]">
                    <header className="flex flex-col items-start gap-4">
                        <h1>Guild &amp; Partner Network</h1>
                        <p className="max-w-prose">
                            Independent game development communities share
                            VinDevs tools for discovery, marketplace listings,
                            protected deals, events, and creator programs. Each
                            community runs its own server and sets its own
                            rules.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <a
                                className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                                href="/network/apply"
                            >
                                Apply to join
                            </a>
                            <a
                                className="legal-link inline-flex min-h-(--vd-target) items-center border border-control-line px-4 text-sm font-semibold"
                                href="/network/directory"
                            >
                                Browse the directory
                            </a>
                        </div>
                    </header>
                    <aside className="grid gap-3 rounded-lg border border-line bg-surface p-4">
                        <h2 className="!text-lg">The network today</h2>
                        <DirectorySummary directory={data.directory} />
                    </aside>
                </div>

                <section
                    id="money"
                    className="grid gap-4 border-t border-line pt-6"
                >
                    <h2>Guild membership and Partner subscription</h2>
                    <p className="max-w-prose">
                        All communities can apply for free. VinDevs reviews
                        Partner eligibility before offering a subscription.
                        Verification is assessed separately and is free.
                        Moderation rules apply to every community.
                    </p>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <article className="grid content-start gap-3 rounded-lg border border-line bg-surface p-4 sm:p-6">
                            <h3>Guild</h3>
                            <p className="font-semibold">Free</p>
                            <ul className="grid list-disc gap-2 pl-6 text-sm">
                                {guildBenefits.map((benefit) => (
                                    <li key={benefit}>{benefit}</li>
                                ))}
                            </ul>
                            <a
                                className="legal-link inline-flex min-h-(--vd-target) w-fit items-center border border-control-line px-4 text-sm font-semibold"
                                href="/network/apply"
                            >
                                Apply as a Guild
                            </a>
                        </article>
                        <article className="grid content-start gap-3 rounded-lg border border-line bg-surface p-4 sm:p-6">
                            <h3>Partner</h3>
                            <p className="font-semibold">
                                Price quoted after review
                            </p>
                            <ul className="grid list-disc gap-2 pl-6 text-sm">
                                {partnerBenefits.map((benefit) => (
                                    <li key={benefit}>{benefit}</li>
                                ))}
                            </ul>
                            <a
                                className="legal-link inline-flex min-h-(--vd-target) w-fit items-center border border-control-line px-4 text-sm font-semibold"
                                href="/network/apply?kind=partner"
                            >
                                Apply for Partner qualification
                            </a>
                        </article>
                    </div>
                </section>

                <section className="grid gap-4">
                    <h2>Partner review standards</h2>
                    <TermsList entries={data.partnerStandards} />
                </section>
                <section className="grid gap-4">
                    <div className="grid gap-1">
                        <h2>Network rules</h2>
                        <p className="text-sm text-ink-muted">
                            Version {data.rulesVersion}
                        </p>
                    </div>
                    <TermsList entries={data.rules} />
                </section>
                <section className="grid gap-4">
                    <h2>VinDevs commitments</h2>
                    <TermsList entries={data.commitments} />
                </section>
                <section
                    id="how-to-join"
                    className="grid gap-4 border-t border-line pt-6"
                >
                    <h2>How to join</h2>
                    <ol className="grid list-decimal gap-3 pl-6">
                        {steps.map(([label, description]) => (
                            <li key={label}>
                                <h3 className="!text-base">{label}</h3>
                                <p className="max-w-prose text-sm">
                                    {description}
                                </p>
                            </li>
                        ))}
                    </ol>
                </section>
            </main>
        </>
    );
}
