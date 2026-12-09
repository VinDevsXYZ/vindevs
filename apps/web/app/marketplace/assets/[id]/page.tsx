import type { AssetDetail } from "@contracts/assets";
import { SiteHeader } from "../../../../components/site-header";
import { mediaUrl } from "../../../../lib/media-url";
import { getView } from "../../../../lib/view-api";
import { Checkout } from "./checkout";

type Props = { params: Promise<{ id: string }> };
const priceFormat = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
});
const primary =
    "vd-primary inline-flex min-h-(--vd-target) w-fit items-center px-4 text-sm font-semibold";
const secondary =
    "legal-link inline-flex min-h-(--vd-target) w-fit items-center border border-control-line px-3 text-sm";

export async function generateMetadata({ params }: Props) {
    const { id } = await params;
    const { data } = await getView<AssetDetail>(
        `/marketplace/assets/${encodeURIComponent(id)}`,
        "",
        true,
    );
    return {
        title: data.listing.title ?? "Asset",
        robots: { index: data.listing.status === "APPROVED" },
    };
}

export default async function AssetPage({ params }: Props) {
    const { id } = await params;
    const path = `/marketplace/assets/${encodeURIComponent(id)}`;
    const { data, shell } = await getView<AssetDetail>(path, "", true);
    const { listing, purchase, downloads } = data;
    const title = listing.title ?? "Game dev asset";
    const images = [
        ...new Set(
            [data.heroImage, ...data.mediaUrls].flatMap(
                (source) => mediaUrl(source) || [],
            ),
        ),
    ];
    const seller = mediaUrl(data.sellerHref);
    const signIn = mediaUrl(data.signInUrl) ?? "/login";
    const details = [
        { label: "What’s included", text: listing.includedItems },
        { label: "What you’ll need", text: listing.requirements },
        { label: "What it works with", text: listing.compatibility },
        {
            label: "How to add it to your game",
            text: listing.importInstructions,
        },
        { label: "How you can use it", text: listing.licenseTerms },
    ];

    return (
        <>
            <SiteHeader returnTo={path} signedIn={Boolean(shell.sessionUser)} />
            <main className="vd-shell-width vd-page">
                <a
                    href="/marketplace/assets"
                    className="legal-link inline-flex min-h-(--vd-target) w-fit items-center px-2 text-sm"
                >
                    Back to assets
                </a>
                <header className="grid gap-3">
                    <h1 className="break-anywhere">{title}</h1>
                    <p className="break-anywhere text-ink-muted">
                        By{" "}
                        {seller ? (
                            <a
                                className="underline underline-offset-4"
                                href={seller}
                            >
                                {data.sellerName}
                            </a>
                        ) : (
                            data.sellerName
                        )}
                        {data.sellerVerified && " - Verified creator"}
                        {listing.version && ` - Version ${listing.version}`}
                    </p>
                </header>
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]">
                    <aside className="grid min-w-0 gap-3 rounded-lg border border-line bg-surface p-4 lg:col-start-2 lg:row-start-1">
                        <strong className="text-xl">
                            {listing.priceUsd !== null
                                ? priceFormat.format(listing.priceUsd)
                                : "Ask the seller for the price"}
                        </strong>
                        {data.isOwner ? (
                            <a
                                className={primary}
                                href="/marketplace/create"
                            >
                                Edit your asset
                            </a>
                        ) : purchase ? (
                            <>
                                <p>You own this asset.</p>
                                {downloads.length > 0 && (
                                    <a className={primary} href="#downloads">
                                        Get your downloads
                                    </a>
                                )}
                            </>
                        ) : listing.status !== "APPROVED" ? (
                            <p>This asset is unavailable for purchase.</p>
                        ) : listing.priceUsd === null ? (
                            <a className={primary} href="/workspaces/messages">
                                Ask the seller
                            </a>
                        ) : data.viewer.canInteract && data.checkoutToken ? (
                            <>
                                <Checkout
                                    id={id}
                                    csrfToken={data.checkoutToken}
                                />
                                <a className={secondary} href="/shortlist">
                                    Add to cart or save
                                </a>
                                <p className="text-sm text-ink-muted">
                                    Review the price and payment details on
                                    Stripe before paying.
                                </p>
                            </>
                        ) : (
                            <a className={primary} href={signIn}>
                                Sign in to buy
                            </a>
                        )}
                        <a className={secondary} href="/workspaces/messages">
                            Questions, reviews, and reporting
                        </a>
                    </aside>
                    <div className="grid min-w-0 gap-6 lg:col-start-1 lg:row-start-1">
                        {images.length > 0 && (
                            <section
                                className="grid gap-3"
                                aria-label="Asset previews"
                            >
                                {images.map((image, index) => (
                                    <img
                                        key={image}
                                        src={image}
                                        alt={`${title} - preview ${index + 1}`}
                                        width={960}
                                        height={540}
                                        loading={index ? "lazy" : undefined}
                                        className="aspect-video w-full rounded-lg border border-line bg-surface object-contain"
                                    />
                                ))}
                            </section>
                        )}
                        {listing.description && (
                            <p className="break-anywhere whitespace-pre-wrap">
                                {listing.description}
                            </p>
                        )}
                        {downloads.length > 0 && (
                            <section className="grid gap-3" id="downloads">
                                <h2>Your downloads</h2>
                                {downloads.map((file) => (
                                    <a
                                        key={file.id}
                                        className={secondary}
                                        href={`/api/marketplace/assets/files/${encodeURIComponent(file.id)}`}
                                    >
                                        {file.originalName ||
                                            file.fileName ||
                                            "Download asset"}
                                    </a>
                                ))}
                            </section>
                        )}
                        {details.map(
                            ({ label, text }) =>
                                text && (
                                    <section key={label} className="grid gap-2">
                                        <h2 className="!text-lg">{label}</h2>
                                        <p className="break-anywhere whitespace-pre-wrap">
                                            {text}
                                        </p>
                                    </section>
                                ),
                        )}
                        {listing.buyerReviews.length > 0 && (
                            <section className="grid gap-3">
                                <h2>
                                    Buyer reviews{" "}
                                    {data.ratingAverage !== null &&
                                        `- ${data.ratingAverage}/5`}
                                </h2>
                                <ul className="grid gap-2">
                                    {listing.buyerReviews
                                        .slice(0, 5)
                                        .map((review, index) => (
                                            <li
                                                key={index}
                                                className="grid gap-1 rounded-lg border border-line bg-surface p-4"
                                            >
                                                <p className="break-anywhere text-sm font-semibold">
                                                    {review.author.name} -{" "}
                                                    {review.score}/5
                                                </p>
                                                {review.body && (
                                                    <p className="break-anywhere whitespace-pre-wrap text-sm">
                                                        {review.body}
                                                    </p>
                                                )}
                                            </li>
                                        ))}
                                </ul>
                            </section>
                        )}
                    </div>
                </div>
            </main>
        </>
    );
}
