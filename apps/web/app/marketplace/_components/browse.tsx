import {
    EmptyState,
    PageHeading,
    SearchField,
} from "../../../components/page-structure";
import { MarketplaceSections } from "./sections";
import { AppLink } from "../../../components/app-link";
import { FilterForm, FilterSubmit } from "../../../components/filter-form";
import {
    marketplaceAudiences,
    type MarketplacePageData,
    type MarketplaceSegment,
} from "@contracts/marketplace";
import { SaveButton } from "../../../components/save-button";
import { SelectField } from "../../../components/select-field";
import { SiteHeader } from "../../../components/site-header";
import { VdIcon } from "../../../components/icons";
import { mediaUrl } from "../../../lib/media-url";
import { queryString, single, type PageQuery } from "../../../lib/query";
import { getView } from "../../../lib/view-api";

const labels = {
    community: {
        title: "Community marketplace",
        description: "Find game developers across Steam, Epic Games, Roblox, and indie communities.",
    },
    talent: {
        title: "Freelance jobs",
        description:
            "Find work that game studios and teams post for individual creators.",
    },
    studios: {
        title: "Studio work",
        description: "Find projects looking for a studio or a team.",
    },
};
const categoryOptions = [
    { value: "", label: "All listings" },
    { value: "for-hire", label: "People available to hire" },
    { value: "hiring", label: "Open jobs" },
];
const sortOptions = [
    { value: "", label: "Best match" },
    { value: "newest", label: "Newest first" },
    { value: "price-low", label: "Lowest price first" },
    { value: "price-high", label: "Highest price first" },
];
const keys = [
    "search",
    "category",
    "role",
    "sort",
    "audience",
    "family",
    "verification",
    "destination",
    "origin",
    "authorId",
    "priceMin",
    "priceMax",
    "priceCurrency",
    "page",
    "post",
    "apply",
];

export async function MarketplaceBrowse({
    searchParams,
    segment,
}: {
    searchParams: Promise<PageQuery>;
    segment?: MarketplaceSegment;
}) {
    const search = await searchParams;
    const path = segment ? `/marketplace/${segment}` : "/marketplace";
    const params = queryString(search, keys);
    if (segment) params.set("audience", marketplaceAudiences[segment]);
    const { data, shell } = await getView<MarketplacePageData>(
        "/marketplace",
        params.size ? `?${params}` : "",
    );
    if (!data.canInteract) {
        params.delete("authorId");
        params.delete("destination");
    }
    const title = segment ? labels[segment].title : "Game Dev Marketplace";
    const description = segment
        ? labels[segment].description
        : "Hire a developer, find paid work, or buy 3D models and assets for Steam, Epic Games, Roblox, and indie games.";
    const linkToPage = (page: number) => {
        const target = new URLSearchParams(params);
        target.set("page", String(page));
        if (segment) target.delete("audience");
        return `${path}?${target}`;
    };

    return (
        <>
            <SiteHeader
                returnTo={path}
                signedIn={Boolean(shell.sessionUser)}
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <MarketplaceSections current={path} />
                <PageHeading
                    title={title}
                    description={description}
                    actions={
                        <>
                            {data.canSave && (
                                <a
                                    className="vd-quiet-button"
                                    href="/shortlist"
                                >
                                    Saved listings
                                </a>
                            )}
                            <a
                                className="vd-quiet-button"
                                href={
                                    data.canPost
                                        ? "/marketplace/create"
                                        : "/login/start?redirect=%2Fmarketplace%2Fcreate"
                                }
                            >
                                Post a listing
                            </a>
                        </>
                    }
                />
                <FilterForm
                    key={params.toString()}
                    action={path}
                    aria-label="Find marketplace listings"
                    className="grid gap-3"
                >
                    {!segment && single(search.audience) && (
                        <input
                            type="hidden"
                            name="audience"
                            value={single(search.audience)}
                        />
                    )}
                    {data.canInteract && single(search.authorId) && (
                        <input
                            type="hidden"
                            name="authorId"
                            value={single(search.authorId)}
                        />
                    )}
                    {single(search.family) && (
                        <input
                            type="hidden"
                            name="family"
                            value={single(search.family)}
                        />
                    )}
                    <div className="grid items-end gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                        <SearchField
                            label="Search listings"
                            placeholder="Try builder, scripter, or UI"
                            value={single(search.search)}
                            showLabel
                        />
                        <SelectField
                            label="I’m looking for"
                            name="category"
                            value={single(search.category)}
                            options={categoryOptions}
                        />
                        <SelectField
                            label="Skill"
                            name="role"
                            value={single(search.role)}
                            options={[
                                { value: "", label: "Any skill" },
                                ...data.filters.roles,
                            ]}
                        />
                        <FilterSubmit className="vd-primary inline-flex min-h-(--vd-target) items-center justify-center px-4 text-sm font-semibold">
                            <span className="inline-flex items-center gap-2 whitespace-nowrap">
                                <VdIcon name="search" size={16} />
                                <span>Search</span>
                            </span>
                        </FilterSubmit>
                    </div>
                    <details
                        open={Boolean(
                            search.sort ||
                            search.priceMin ||
                            search.priceMax ||
                            search.verification ||
                            search.origin ||
                            search.destination,
                        )}
                    >
                        <summary className="vd-quiet-button legal-contents-summary w-fit cursor-pointer gap-2">
                            <VdIcon name="filters" size={16} />
                            <span>More filters</span>
                        </summary>
                        <div className="grid items-end gap-3 border-t border-line pt-3 sm:grid-cols-2 lg:grid-cols-4">
                            <SelectField
                                label="Sort by"
                                name="sort"
                                value={single(search.sort)}
                                options={sortOptions}
                            />
                            <SelectField
                                label="Skill verification"
                                name="verification"
                                value={single(search.verification)}
                                options={[
                                    { value: "", label: "Everyone" },
                                    {
                                        value: "verified",
                                        label: "Verified skills",
                                    },
                                    {
                                        value: "unverified",
                                        label: "Skills not verified",
                                    },
                                ]}
                            />
                            <label className="grid gap-2 text-sm font-medium">
                                Minimum budget
                                <input
                                    type="number"
                                    min="0"
                                    name="priceMin"
                                    defaultValue={single(search.priceMin)}
                                    className="auth-field min-h-(--vd-target) w-full border border-control-line bg-canvas px-3 text-base"
                                />
                            </label>
                            <label className="grid gap-2 text-sm font-medium">
                                Maximum budget
                                <input
                                    type="number"
                                    min="0"
                                    name="priceMax"
                                    defaultValue={single(search.priceMax)}
                                    className="auth-field min-h-(--vd-target) w-full border border-control-line bg-canvas px-3 text-base"
                                />
                            </label>
                            <SelectField
                                label="Payment type"
                                name="priceCurrency"
                                value={single(search.priceCurrency)}
                                options={[
                                    { value: "usd", label: "US dollars" },
                                    { value: "robux", label: "Robux" },
                                    {
                                        value: "percentage",
                                        label: "Revenue share",
                                    },
                                ]}
                            />
                            {data.filters.origins.length > 0 && (
                                <SelectField
                                    label="Posted from"
                                    name="origin"
                                    value={single(search.origin)}
                                    options={[
                                        { value: "", label: "Anywhere" },
                                        ...data.filters.origins.map(
                                            (value) => ({
                                                value,
                                                label: value,
                                            }),
                                        ),
                                    ]}
                                />
                            )}
                            {data.filters.destinations.length > 0 && (
                                <SelectField
                                    label="Server"
                                    name="destination"
                                    value={single(search.destination)}
                                    options={[
                                        { value: "", label: "Any server" },
                                        ...data.filters.destinations.map(
                                            ({ id, name }) => ({
                                                value: id,
                                                label: name,
                                            }),
                                        ),
                                    ]}
                                />
                            )}
                        </div>
                    </details>
                    {keys.some(
                        (key) =>
                            key !== "audience" &&
                            key !== "priceCurrency" &&
                            single(search[key]),
                    ) && (
                        <AppLink
                            className="legal-link inline-flex min-h-(--vd-target) w-fit items-center px-2 text-sm"
                            href={path}
                        >
                            Clear filters
                        </AppLink>
                    )}
                </FilterForm>
                <section
                    className="grid gap-3"
                    aria-labelledby="marketplace-results"
                >
                    <div className="vd-results-heading">
                        <h2 id="marketplace-results">Listings</h2>
                        <span>
                            {data.total}{" "}
                            {data.total === 1 ? "listing" : "listings"}
                        </span>
                    </div>
                    {data.listings.length > 0 ? (
                        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                            {data.listings.map((listing) => {
                                const thumbnail = mediaUrl(
                                    listing.thumbnailUrl,
                                );
                                return (
                                    <li
                                        key={listing.id}
                                        className="grid min-w-0 gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start"
                                    >
                                        <div className="flex min-w-0 items-start gap-3">
                                            {thumbnail && (
                                                <img
                                                    src={thumbnail}
                                                    alt=""
                                                    width={80}
                                                    height={56}
                                                    loading="lazy"
                                                    className="hidden h-12 w-16 shrink-0 rounded-sm object-cover sm:block"
                                                />
                                            )}
                                            <div className="grid min-w-0 gap-1">
                                                <h3 className="!text-lg">
                                                    <AppLink
                                                        className="inline-flex min-h-(--vd-target) items-center break-anywhere underline-offset-4 hover:underline"
                                                        href={listing.href}
                                                    >
                                                        {listing.title}
                                                    </AppLink>
                                                </h3>
                                                <p className="break-anywhere text-sm text-ink-muted">
                                                    {[
                                                        listing.category ===
                                                        "hiring"
                                                            ? "Hiring"
                                                            : listing.category ===
                                                                "for-hire"
                                                              ? "Available to hire"
                                                              : null,
                                                        listing.role,
                                                        listing.creator,
                                                        listing.verified
                                                            ? "Verified skills"
                                                            : null,
                                                    ]
                                                        .filter(Boolean)
                                                        .join(" - ")}
                                                </p>
                                                {listing.summary && (
                                                    <p className="line-clamp-2 break-anywhere text-sm">
                                                        {listing.summary}
                                                    </p>
                                                )}
                                                {listing.flagged && (
                                                    <p className="text-sm text-(--vd-warning-text)">
                                                        Hiring paused for review
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                        <div className="grid gap-2 sm:justify-items-end">
                                            <p className="max-w-3xs break-anywhere text-sm font-semibold">
                                                {listing.budget ||
                                                    "Ask about budget"}
                                            </p>
                                            {data.canSave && (
                                                <SaveButton
                                                    id={listing.id}
                                                    initial={listing.bookmarked}
                                                    csrfToken={data.csrfToken}
                                                />
                                            )}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <EmptyState
                            title={
                                params.size && (params.size > 1 || !segment)
                                    ? "No matching listings"
                                    : "No listings yet"
                            }
                        >
                            {params.size && (params.size > 1 || !segment)
                                ? "Try a different search or clear the filters."
                                : "Open jobs and creators offering their services will appear here."}
                        </EmptyState>
                    )}
                    {(data.hasPrevious || data.hasNext) && (
                        <nav
                            aria-label="Listing pages"
                            className="flex flex-wrap items-center gap-3"
                        >
                            {data.hasPrevious && (
                                <AppLink
                                    className="legal-link inline-flex min-h-(--vd-target) items-center border border-control-line px-3 text-sm"
                                    href={linkToPage(data.page - 1)}
                                >
                                    Previous page
                                </AppLink>
                            )}
                            <span className="text-sm text-ink-muted">
                                Page {data.page}
                            </span>
                            {data.hasNext && (
                                <AppLink
                                    className="legal-link inline-flex min-h-(--vd-target) items-center border border-control-line px-3 text-sm"
                                    href={linkToPage(data.page + 1)}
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
