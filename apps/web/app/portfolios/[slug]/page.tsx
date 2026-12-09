import type { Metadata } from "next";
import type { PortfolioViewData } from "@contracts/portfolios";
import { SaveButton } from "../../../components/save-button";
import { SiteHeader } from "../../../components/site-header";
import { mediaUrl } from "../../../lib/media-url";
import { queryString, type PageQuery } from "../../../lib/query";
import { getView } from "../../../lib/view-api";
import { ExportCvButton } from "./export-cv-button";
import { PortfolioModelViewer } from "./portfolio-model-viewer";

type Props = {
    params: Promise<{ slug: string }>;
    searchParams: Promise<PageQuery>;
};

async function readPortfolio({ params, searchParams }: Props) {
    const { slug } = await params;
    const preview = queryString(await searchParams, ["preview"]);
    const path = `/portfolios/${encodeURIComponent(slug)}`;
    return {
        ...(await getView<PortfolioViewData>(
            path,
            preview.size ? `?${preview}` : "",
            true,
        )),
        path,
        preview,
    };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
    const { shell, data } = await readPortfolio(props);
    return {
        title: data.title,
        description: shell.description,
        alternates: { canonical: shell.seo?.url },
        robots: { index: data.isPublic, follow: data.isPublic },
    };
}

const mediaLabels: Record<string, string> = {
    IMAGE: "Image",
    VIDEO: "Video",
    AUDIO: "Audio",
    MODEL: "3D model",
    DOCUMENT: "Document",
};

export default async function PortfolioPage(props: Props) {
    const { data, shell, path } = await readPortfolio(props);
    const gallery = data.media.flatMap((item) => {
        const url = mediaUrl(item.url);
        return url ? [{ ...item, url }] : [];
    });
    const cover = mediaUrl(data.thumbnailUrl);
    const reel = mediaUrl(data.highlightVideoUrl);

    return (
        <>
            <SiteHeader returnTo={path} signedIn={Boolean(shell.sessionUser)} />
            <main className="vd-shell-width vd-page">
                <a
                    href="/portfolios"
                    className="inline-flex min-h-(--vd-target) w-fit items-center text-sm underline underline-offset-4"
                >
                    Back to portfolios
                </a>
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
                    <article className="grid min-w-0 gap-6">
                        <header className="grid gap-2">
                            {!data.isPublic && (
                                <p className="text-sm text-(--vd-warning-text)">
                                    Private preview
                                </p>
                            )}
                            <h1 className="break-anywhere">{data.title}</h1>
                            {data.tagline && (
                                <p className="break-anywhere">{data.tagline}</p>
                            )}
                        </header>
                        {cover && (
                            <div className="vd-frame">
                                <img src={cover} alt="Portfolio cover" />
                            </div>
                        )}
                        {data.about && (
                            <section className="grid gap-3 border-t border-line pt-4">
                                <h2>About</h2>
                                <p className="max-w-prose break-anywhere whitespace-pre-wrap">
                                    {data.about}
                                </p>
                            </section>
                        )}
                        {(gallery.length > 0 || reel) && (
                            <section className="grid gap-3 border-t border-line pt-4">
                                <h2>Work samples</h2>
                                {reel && (
                                    <a
                                        href={reel}
                                        className="inline-flex min-h-(--vd-target) w-fit items-center text-sm underline underline-offset-4"
                                    >
                                        Watch the highlight video
                                    </a>
                                )}
                                <ul className="grid gap-4 sm:grid-cols-2">
                                    {gallery.map(
                                        ({ id, kind, url, caption }) => (
                                            <li
                                                className={`grid min-w-0 content-start gap-2 rounded-lg border border-line bg-surface p-3 ${kind === "MODEL" ? "sm:col-span-2" : ""}`}
                                                key={id}
                                            >
                                                {kind === "IMAGE" ? (
                                                    <a
                                                        href={url}
                                                        className="vd-frame block"
                                                    >
                                                        <img
                                                            src={url}
                                                            alt={
                                                                caption ||
                                                                "Portfolio work sample"
                                                            }
                                                            loading="lazy"
                                                        />
                                                    </a>
                                                ) : kind === "MODEL" ? (
                                                    <PortfolioModelViewer
                                                        url={url}
                                                    />
                                                ) : (
                                                    <a
                                                        href={url}
                                                        className="inline-flex min-h-(--vd-target) items-center underline underline-offset-4"
                                                    >
                                                        Open{" "}
                                                        {mediaLabels[
                                                            kind
                                                        ]?.toLowerCase() ??
                                                            "work sample"}
                                                    </a>
                                                )}
                                                {caption && (
                                                    <p className="break-anywhere text-sm text-ink-muted">
                                                        {caption}
                                                    </p>
                                                )}
                                            </li>
                                        ),
                                    )}
                                </ul>
                            </section>
                        )}
                    </article>
                    <aside className="grid min-w-0 gap-4 rounded-lg border border-line bg-surface p-4 sm:p-6">
                        <h2 className="!text-lg">Working together</h2>
                        <dl className="grid gap-3 text-sm [&_dt]:font-semibold [&_dd]:break-anywhere [&_dd]:text-ink-muted">
                            {data.availability && (
                                <div>
                                    <dt>Availability</dt>
                                    <dd>{data.availability}</dd>
                                </div>
                            )}
                            {data.rateCard && (
                                <div>
                                    <dt>Rates</dt>
                                    <dd className="whitespace-pre-wrap">
                                        {data.rateCard}
                                    </dd>
                                </div>
                            )}
                            {data.focusAreas.length > 0 && (
                                <div>
                                    <dt>Skills</dt>
                                    <dd>{data.focusAreas.join(", ")}</dd>
                                </div>
                            )}
                            {data.primaryTools.length > 0 && (
                                <div>
                                    <dt>Tools</dt>
                                    <dd>{data.primaryTools.join(", ")}</dd>
                                </div>
                            )}
                        </dl>
                        {data.listings.length > 0 && (
                            <div className="grid gap-2">
                                <h3 className="!text-sm">
                                    Available in the marketplace
                                </h3>
                                <ul className="grid gap-1">
                                    {data.listings.map(
                                        ({ id, title, href }) => (
                                            <li key={id}>
                                                <a
                                                    href={href}
                                                    className="inline-flex min-h-(--vd-target) items-center break-anywhere text-sm underline underline-offset-4"
                                                >
                                                    {title}
                                                </a>
                                            </li>
                                        ),
                                    )}
                                </ul>
                            </div>
                        )}
                        {data.links.length > 0 && (
                            <ul className="grid gap-1">
                                {data.links.map(({ label, url }, index) => {
                                    const href = mediaUrl(url);
                                    return href ? (
                                        <li key={index}>
                                            <a
                                                href={href}
                                                className="inline-flex min-h-(--vd-target) items-center break-anywhere text-sm underline underline-offset-4"
                                            >
                                                {label || "Visit link"}
                                            </a>
                                        </li>
                                    ) : null;
                                })}
                            </ul>
                        )}
                        {data.isOwner && (
                            <a
                                className="vd-primary inline-flex min-h-(--vd-target) items-center justify-center px-3 text-sm font-semibold"
                                href="/portfolios/create"
                            >
                                Edit your portfolio
                            </a>
                        )}
                        {(shell.sessionUser || data.allowCvExport || data.isOwner) && (
                            <div className="flex flex-wrap items-center gap-2 border-t border-line-subtle pt-4">
                                {shell.sessionUser && (
                                    <SaveButton
                                        id={data.id}
                                        likes={data.likes}
                                        initial={data.liked}
                                        csrfToken={data.csrfToken}
                                    />
                                )}
                                {(data.allowCvExport || data.isOwner) && (
                                    <ExportCvButton
                                        portfolio={data}
                                        ownerOnly={!data.allowCvExport && data.isOwner}
                                    />
                                )}
                            </div>
                        )}
                    </aside>
                </div>
            </main>
        </>
    );
}
