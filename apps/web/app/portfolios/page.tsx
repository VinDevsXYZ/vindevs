import { AppLink } from "../../components/app-link";
import {
    EmptyState,
    PageHeading,
    SearchField,
} from "../../components/page-structure";
import { FilterForm, FilterSubmit } from "../../components/filter-form";
import type { Metadata } from "next";
import type { CreatorDirectory } from "@contracts/portfolios";
import { SaveButton } from "../../components/save-button";
import { SelectField } from "../../components/select-field";
import { SiteHeader } from "../../components/site-header";
import { mediaUrl } from "../../lib/media-url";
import { single, type PageQuery } from "../../lib/query";
import { getView } from "../../lib/view-api";

const path = "/portfolios";
export const metadata: Metadata = {
    title: "Creator portfolios",
    description:
        "See work from game developers across Steam, Epic Games, Roblox, and indie studios.",
};

export default async function CreatorDirectoryPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const search = await searchParams;
    const query = single(search.search).trim().slice(0, 120);
    const focus = single(search.focus);
    const sort = single(search.sort);
    const { data, shell } = await getView<CreatorDirectory>(path);
    const needle = query.toLowerCase();
    const portfolios = data.portfolios.filter(
        (item) =>
            (!focus ||
                item.focusAreas.some(
                    (area) => area.toLowerCase() === focus.toLowerCase(),
                )) &&
            (!needle ||
                [
                    item.title,
                    item.tagline,
                    ...item.focusAreas,
                    ...item.primaryTools,
                ].some((part) => part?.toLowerCase().includes(needle))),
    );
    if (sort === "liked")
        portfolios.sort((left, right) => right.likes - left.likes);
    if (sort === "rated")
        portfolios.sort(
            (left, right) =>
                (right.moonAverage ?? 0) - (left.moonAverage ?? 0) ||
                right.moonCount - left.moonCount,
        );

    return (
        <>
            <SiteHeader
                returnTo={path}
                signedIn={Boolean(shell.sessionUser)}
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <PageHeading
                    title="Creator portfolios"
                    description="Explore builds, 3D art, systems, and shipped games across Steam, Epic Games, Roblox, and indie engines."
                    illustration="portfolios"
                    actions={
                        <a
                            href="/portfolios/create"
                            className="vd-quiet-button"
                        >
                            Make a portfolio
                        </a>
                    }
                />
                <FilterForm
                    key={JSON.stringify([query, focus, sort])}
                    action={path}
                    aria-label="Find creator portfolios"
                    className="grid items-end gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
                >
                    <SearchField
                        label="Search portfolios"
                        placeholder="Name, skill, or tool"
                        value={query}
                        showLabel
                    />
                    <SelectField
                        label="Skill"
                        name="focus"
                        value={focus}
                        options={[
                            { value: "", label: "Any skill" },
                            ...data.topFocusAreas.map((area) => ({
                                value: area,
                                label: area,
                            })),
                        ]}
                    />
                    <SelectField
                        label="Sort by"
                        name="sort"
                        value={sort}
                        options={[
                            { value: "", label: "Newest first" },
                            { value: "rated", label: "Highest deal rating" },
                            { value: "liked", label: "Most likes" },
                        ]}
                    />
                    <FilterSubmit className="vd-primary min-h-(--vd-target) px-4 text-sm font-semibold">
                        Search
                    </FilterSubmit>
                </FilterForm>
                <section
                    aria-labelledby="portfolio-results"
                    className="grid gap-4"
                >
                    <div className="vd-results-heading">
                        <h2 id="portfolio-results">Portfolios</h2>
                        <span>
                            {portfolios.length}{" "}
                            {portfolios.length === 1
                                ? "portfolio"
                                : "portfolios"}
                        </span>
                        {(query || focus || sort) && (
                            <AppLink
                                href={path}
                                className="vd-results-heading__reset"
                            >
                                Clear filters
                            </AppLink>
                        )}
                    </div>
                    {portfolios.length ? (
                        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                            {portfolios.map((portfolio) => {
                                const image = mediaUrl(portfolio.thumbnailUrl);
                                return (
                                    <li
                                        key={portfolio.id}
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
                                            {portfolio.focusAreas.length >
                                                0 && (
                                                <p className="vd-gallery-card__meta break-anywhere">
                                                    {portfolio.focusAreas
                                                        .slice(0, 3)
                                                        .join(" · ")}
                                                </p>
                                            )}
                                            <h3>
                                                <AppLink
                                                    href={`/portfolios/${encodeURIComponent(portfolio.slug)}`}
                                                >
                                                    {portfolio.title}
                                                </AppLink>
                                            </h3>
                                            {(portfolio.tagline ||
                                                portfolio.bio) && (
                                                <p className="line-clamp-2 break-anywhere text-sm">
                                                    {portfolio.tagline ||
                                                        portfolio.bio}
                                                </p>
                                            )}
                                            {portfolio.availability && (
                                                <p className="break-anywhere text-sm">
                                                    {portfolio.availability}
                                                </p>
                                            )}
                                        </div>
                                        {(portfolio.moonAverage !== null ||
                                            shell.sessionUser) && (
                                            <div className="vd-gallery-card__footer">
                                                {portfolio.moonAverage !==
                                                    null && (
                                                    <p className="text-sm text-ink-muted">
                                                        {portfolio.moonAverage}/
                                                        {data.ratingScale} from{" "}
                                                        {portfolio.moonCount}{" "}
                                                        {portfolio.moonCount ===
                                                        1
                                                            ? "finished deal"
                                                            : "finished deals"}
                                                    </p>
                                                )}
                                                {shell.sessionUser && (
                                                    <SaveButton
                                                        id={portfolio.id}
                                                        likes={portfolio.likes}
                                                        initial={
                                                            portfolio.liked
                                                        }
                                                        csrfToken={
                                                            data.csrfToken
                                                        }
                                                    />
                                                )}
                                            </div>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <EmptyState
                            title={
                                query || focus
                                    ? "No matching portfolios"
                                    : "No portfolios published yet"
                            }
                        >
                            {query || focus
                                ? "Try another name or skill, or clear the filters."
                                : "Creator work appears here after staff review it."}
                        </EmptyState>
                    )}
                </section>
                <a
                    href="/portfolios/terms"
                    className="inline-flex min-h-(--vd-target) w-fit items-center text-sm underline underline-offset-4"
                >
                    Read the portfolio rules
                </a>
            </main>
        </>
    );
}
