import { AppLink } from "../../../components/app-link";
import { FilterForm, FilterSubmit } from "../../../components/filter-form";
import {
    EmptyState,
    PageHeading,
    SectionTabs,
    SearchField,
} from "../../../components/page-structure";
import type { AssetCatalog } from "@contracts/assets";
import { SelectField } from "../../../components/select-field";
import { SiteHeader } from "../../../components/site-header";
import { mediaUrl } from "../../../lib/media-url";
import { queryString, type PageQuery } from "../../../lib/query";
import { getView } from "../../../lib/view-api";
import { MarketplaceSections } from "../_components/sections";

const path = "/marketplace/assets";
const create = `${path}/create`;
const keys = [
    "search",
    "category",
    "assetType",
    "tag",
    "sellerId",
    "sort",
    "price",
    "page",
    "payment",
];
const price = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
});
const sortLabels: Record<string, string> = {
    popular: "Most purchased",
    newest: "Newest first",
    rating: "Highest rated",
    price_asc: "Lowest price first",
    price_desc: "Highest price first",
};

export const metadata = { title: "Game Dev Assets" };

export default async function AssetsPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const params = queryString(await searchParams, keys);
    params.set("catalog", "1");
    const { data, shell } = await getView<AssetCatalog>(path, `?${params}`);
    const { initial } = data;
    params.delete("catalog");
    params.delete("payment");
    if (!initial.sellerId) params.delete("sellerId");

    function hrefWith(key: string, value: string, resetPage = false) {
        const next = new URLSearchParams(params);
        if (resetPage) next.delete("page");
        if (value) next.set(key, value);
        else next.delete(key);
        return next.size ? `${path}?${next}` : path;
    }

    const categories = [
        { value: "", label: "All assets" },
        ...data.categories,
    ].map((option) => ({
        ...option,
        href: hrefWith("category", option.value, true),
    }));
    const active = Boolean(
        initial.search ||
        initial.category ||
        initial.assetType ||
        initial.price ||
        initial.tag ||
        initial.sellerId ||
        initial.sort !== "popular",
    );
    const advanced = Boolean(
        initial.assetType || initial.price || initial.sort !== "popular",
    );
    const sales = Boolean(shell.sessionUser);
    const categoryName = data.categories.find(
        ({ value }) => value === initial.category,
    )?.label;
    const pageTitle = categoryName ?? "All assets";

    return (
        <>
            <SiteHeader
                returnTo={params.size ? `${path}?${params}` : path}
                signedIn={sales}
            />
            <main className="vd-shell-width vd-page">
                <MarketplaceSections current={path} />
                <PageHeading
                    title="Game Dev Assets"
                    description="Find 3D models, systems, UI kits, and audio for Unreal, Unity, Godot, Steam, Epic Games, and Roblox."
                    illustration="assets"
                    actions={
                        <>
                            <a
                                className="vd-quiet-button"
                                href="/shortlist"
                            >
                                Cart and saved assets
                            </a>
                            {sales && (
                                <a className="vd-quiet-button" href={create}>
                                    Sell an asset
                                </a>
                            )}
                        </>
                    }
                />
                {data.paymentStatus === "success" && (
                    <div
                        role="status"
                        className="rounded-lg border border-line bg-surface p-4"
                    >
                        Returned from checkout. Open the asset to check your
                        downloads.
                    </div>
                )}
                {data.paymentStatus === "cancel" && (
                    <div
                        role="status"
                        className="rounded-lg border border-line bg-surface p-4"
                    >
                        You left checkout.
                    </div>
                )}
                <div className="grid min-w-0 gap-3">
                    <FilterForm
                        key={params.toString()}
                        action={path}
                        className="vd-search-tools"
                        aria-label="Search game dev assets"
                    >
                        {initial.category && (
                            <input
                                type="hidden"
                                name="category"
                                value={initial.category}
                            />
                        )}
                        {initial.tag && (
                            <input
                                type="hidden"
                                name="tag"
                                value={initial.tag}
                            />
                        )}
                        {initial.sellerId && (
                            <input
                                type="hidden"
                                name="sellerId"
                                value={initial.sellerId}
                            />
                        )}
                        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                            <SearchField
                                label="Search assets"
                                placeholder="Search assets"
                                value={initial.search}
                            />
                            <FilterSubmit className="vd-primary min-h-(--vd-target) px-4 text-sm font-semibold">
                                Search
                            </FilterSubmit>
                        </div>
                        <details
                            open={advanced}
                            className="vd-search-tools__filters"
                        >
                            <summary className="vd-quiet-button legal-contents-summary cursor-pointer gap-3">
                                Filters and sort
                            </summary>
                            <div className="grid gap-3 pt-3 sm:grid-cols-3">
                                <SelectField
                                    label="File type"
                                    name="assetType"
                                    value={initial.assetType}
                                    options={[
                                        { value: "", label: "All file types" },
                                        ...data.assetTypes,
                                    ]}
                                />
                                <SelectField
                                    label="Price"
                                    name="price"
                                    value={initial.price}
                                    options={[
                                        { value: "", label: "Any price" },
                                        ...data.priceRanges,
                                    ]}
                                />
                                <SelectField
                                    label="Sort by"
                                    name="sort"
                                    value={initial.sort}
                                    options={data.sortOptions.map(
                                        ({ value, label }) => ({
                                            value,
                                            label: sortLabels[value] || label,
                                        }),
                                    )}
                                />
                                <FilterSubmit
                                    pendingLabel="Applying…"
                                    operation="filters"
                                    className="vd-quiet-button"
                                >
                                    Apply filters
                                </FilterSubmit>
                            </div>
                        </details>
                    </FilterForm>
                    <SectionTabs
                        label="Asset categories"
                        links={categories}
                        current={initial.category}
                    />
                </div>
                <section aria-labelledby="asset-results" className="grid gap-3">
                    <div className="vd-results-heading">
                        <h2 id="asset-results">{pageTitle}</h2>
                        <span>
                            {data.total} {data.total === 1 ? "asset" : "assets"}
                        </span>
                        {active && data.total > 0 && (
                            <AppLink
                                className="vd-results-heading__reset"
                                href={path}
                            >
                                Clear filters
                            </AppLink>
                        )}
                    </div>
                    {data.listings.length ? (
                        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                            {data.listings.map((listing) => {
                                const image = mediaUrl(listing.thumbnailUrl);
                                const category = data.categories.find(
                                    ({ value }) => value === listing.category,
                                )?.label;
                                const rated =
                                    listing.rating.count > 0 &&
                                    listing.rating.average !== null;
                                return (
                                    <li
                                        key={listing.id}
                                        className="vd-gallery-card"
                                    >
                                        <div
                                            className={
                                                image
                                                    ? "vd-frame"
                                                    : "vd-frame vd-frame--empty"
                                            }
                                        >
                                            {image ? (
                                                <img
                                                    src={image}
                                                    alt=""
                                                    width={480}
                                                    height={270}
                                                    loading="lazy"
                                                />
                                            ) : (
                                                <span
                                                    className="vd-stud-mark"
                                                    aria-hidden="true"
                                                />
                                            )}
                                        </div>
                                        <div className="vd-gallery-card__body">
                                            {category && (
                                                <span className="vd-gallery-card__meta">
                                                    {category}
                                                </span>
                                            )}
                                            <h3>
                                                <AppLink
                                                    href={`${path}/${encodeURIComponent(listing.id)}`}
                                                >
                                                    {listing.title}
                                                </AppLink>
                                            </h3>
                                            <p className="vd-gallery-card__meta break-anywhere">
                                                By {listing.sellerName}
                                            </p>
                                            {listing.summary && (
                                                <p className="line-clamp-2 break-anywhere text-sm">
                                                    {listing.summary}
                                                </p>
                                            )}
                                        </div>
                                        <div className="vd-gallery-card__footer">
                                            <strong>
                                                {listing.priceUsd === null
                                                    ? "See pricing"
                                                    : listing.priceUsd === 0
                                                      ? "Free"
                                                      : price.format(
                                                            listing.priceUsd,
                                                        )}
                                            </strong>
                                            {rated && (
                                                <span
                                                    className="vd-gallery-card__meta"
                                                    aria-label={`Rated ${listing.rating.average} out of 5 from ${listing.rating.count} reviews`}
                                                >
                                                    {listing.rating.average?.toFixed(
                                                        1,
                                                    )}
                                                    /5 ({listing.rating.count})
                                                </span>
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <EmptyState
                            title={
                                active
                                    ? "No matching assets"
                                    : "No assets published yet"
                            }
                            action={
                                active ? (
                                    <AppLink
                                        className="vd-quiet-button"
                                        href={path}
                                    >
                                        Browse all assets
                                    </AppLink>
                                ) : undefined
                            }
                        >
                            {active
                                ? "Try another search, category, or price."
                                : sales
                                  ? "Assets appear here after review. Use Sell an asset to submit your own."
                                  : "Models, scripts, and other downloads will appear here after review."}
                        </EmptyState>
                    )}
                    {(data.hasPrevious || data.hasNext) && (
                        <nav
                            aria-label="Asset pages"
                            className="flex flex-wrap items-center gap-3"
                        >
                            {data.hasPrevious && (
                                <AppLink
                                    className="vd-quiet-button"
                                    href={hrefWith(
                                        "page",
                                        String(data.page - 1),
                                    )}
                                >
                                    Previous page
                                </AppLink>
                            )}
                            <span className="text-sm text-ink-muted">
                                Page {data.page}
                            </span>
                            {data.hasNext && (
                                <AppLink
                                    className="vd-quiet-button"
                                    href={hrefWith(
                                        "page",
                                        String(data.page + 1),
                                    )}
                                >
                                    Next page
                                </AppLink>
                            )}
                        </nav>
                    )}
                </section>
            </main>
        </>
    );
}
