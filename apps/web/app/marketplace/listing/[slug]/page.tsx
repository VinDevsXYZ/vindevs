import type { Metadata } from "next";
import type { MarketplaceListingData } from "@contracts/marketplace";
import { SiteHeader } from "../../../../components/site-header";
import { mediaUrl } from "../../../../lib/media-url";
import { getView } from "../../../../lib/view-api";

type Props = { params: Promise<{ slug: string }> };
const listingPath = (slug: string) =>
    `/marketplace/listing/${encodeURIComponent(slug)}`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { slug } = await params;
    const { data, shell } = await getView<MarketplaceListingData>(
        listingPath(slug),
        "",
        true,
    );
    return {
        title: data.listing.title,
        description: shell.description,
        alternates: { canonical: shell.seo?.url },
        robots: { index: !data.listing.flagged, follow: true },
    };
}

export default async function MarketplaceListing({ params }: Props) {
    const { slug } = await params;
    const { data, shell } = await getView<MarketplaceListingData>(
        listingPath(slug),
        "",
        true,
    );
    const { listing, creatorName, metaFacts, trustSignals, holdDays } = data;
    const image = mediaUrl(listing.thumbnailUrl);
    const portfolio = mediaUrl(data.portfolioUrl);
    const isHiring = listing.category !== "for-hire";
    const action = isHiring ? "Apply for this job" : "Contact this creator";
    const hireHref = `/marketplace/hiring?listing=${encodeURIComponent(listing.id)}&action=${isHiring ? "apply" : "offer"}`;

    return (
        <>
            <SiteHeader
                returnTo={data.canonicalPath}
                signedIn={Boolean(shell.sessionUser)}
            />
            <main className="vd-shell-width vd-page">
                <a
                    className="inline-flex min-h-(--vd-target) w-fit items-center text-sm underline underline-offset-4"
                    href="/marketplace"
                >
                    Back to marketplace
                </a>
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
                    <article className="grid min-w-0 gap-4">
                        <header className="grid gap-2">
                            <h1 className="break-anywhere">{listing.title}</h1>
                            <p className="text-sm text-ink-muted">
                                Posted by {creatorName}
                                {listing.categoryLabel
                                    ? ` - ${listing.categoryLabel}`
                                    : ""}
                            </p>
                        </header>
                        {image && (
                            <div className="vd-frame w-full">
                                <img
                                    src={image}
                                    alt={`Preview for ${listing.title}`}
                                />
                            </div>
                        )}
                        <section className="grid gap-3 border-t border-line pt-4">
                            <h2>About this listing</h2>
                            <p className="max-w-prose break-anywhere whitespace-pre-wrap">
                                {listing.description || data.description}
                            </p>
                        </section>
                        {trustSignals.length > 0 && (
                            <ul
                                aria-label="Verification"
                                className="flex flex-wrap gap-2 text-sm"
                            >
                                {trustSignals.map((signal) => (
                                    <li
                                        className="rounded-sm border border-line px-2 py-1"
                                        key={signal}
                                    >
                                        {signal}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </article>
                    <aside
                        id="start"
                        className="grid min-w-0 gap-4 rounded-lg border border-line bg-surface p-4 sm:p-6"
                    >
                        <h2 className="!text-lg">Listing details</h2>
                        <dl className="grid gap-3 text-sm">
                            {metaFacts.map(({ label, value, detail }) => (
                                <div key={label}>
                                    <dt className="text-ink-muted">{label}</dt>
                                    <dd className="break-anywhere font-semibold">
                                        {value}
                                        {detail && (
                                            <span className="font-normal text-ink-muted">
                                                {" "}
                                                - {detail}
                                            </span>
                                        )}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                        {listing.flagged ? (
                            <p className="text-sm text-(--vd-warning-text)">
                                Hiring is paused while staff review this
                                listing.
                            </p>
                        ) : (
                            <a
                                href={
                                    data.canInteract
                                        ? hireHref
                                        : `/login/start?redirect=${encodeURIComponent(data.canonicalPath)}`
                                }
                                className="vd-primary inline-flex min-h-(--vd-target) items-center justify-center px-3 text-center text-sm font-semibold"
                            >
                                {data.canInteract
                                    ? action
                                    : isHiring
                                      ? "Sign in to apply"
                                      : "Sign in to contact this creator"}
                            </a>
                        )}
                        {portfolio && (
                            <a
                                className="legal-link inline-flex min-h-(--vd-target) items-center justify-center border border-control-line px-3 text-sm"
                                href={portfolio}
                            >
                                View portfolio
                            </a>
                        )}
                        <p className="border-t border-line pt-3 text-sm text-ink-muted">
                            VinDevs holds payment while you review the work.
                            After approval, payment stays on hold for {holdDays}{" "}
                            days before it’s released.
                        </p>
                        <a
                            className="inline-flex min-h-(--vd-target) items-center text-sm underline underline-offset-4"
                            href="/marketplace/hiring"
                        >
                            How protected hiring works
                        </a>
                    </aside>
                </div>
            </main>
        </>
    );
}
