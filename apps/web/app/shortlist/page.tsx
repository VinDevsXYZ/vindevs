import type { Metadata } from "next";
import { AppLink } from "../../components/app-link";
import { VdIcon } from "../../components/icons";
import { PageHeading } from "../../components/page-structure";
import { SiteHeader } from "../../components/site-header";
import { getView } from "../../lib/view-api";
import { queryString, type PageQuery } from "../../lib/query";

type ShortlistEntry = {
    postId: string;
    note?: string | null;
    post?: {
        id: string;
        slug?: string | null;
        title?: string | null;
        roleLabel?: string | null;
        paymentSummary?: string | null;
        authorTag?: string | null;
        status?: string | null;
    } | null;
};

type ShortlistData =
    | { state: "signed-out" }
    | { state: "locked" }
    | { state: "empty" }
    | {
          state: "compare";
          requestedIds: string[];
          matrix: {
              rows?: { label: string; values: string[] }[];
              entries?: ShortlistEntry[];
          };
      }
    | {
          state: "ready";
          entries: ShortlistEntry[];
          changes: { postId: string; summary: string }[];
          market?: {
              ok: boolean;
              basisLabel?: string;
              medianUsd?: number | null;
              sampleSize?: number;
          };
      };

export const metadata: Metadata = {
    title: "Saved listings shortlist",
    description:
        "Compare saved marketplace listings side by side and track changes since you saved them.",
};

export default async function ShortlistPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const params = queryString(await searchParams, ["compare"]);
    const { shell, data } = await getView<ShortlistData>(
        "/shortlist",
        params.size ? `?${params}` : "",
    );

    return (
        <>
            <SiteHeader
                returnTo="/shortlist"
                signedIn={Boolean(shell.sessionUser)}
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <PageHeading
                    title="Saved listings"
                    description="Compare shortlisted builders and open roles side by side."
                    actions={
                        <AppLink href="/marketplace" className="vd-quiet-button">
                            <VdIcon name="marketplace" size={16} />
                            <span>Browse marketplace</span>
                        </AppLink>
                    }
                />

                {data.state === "signed-out" && (
                    <section className="vd-card grid gap-3 p-6">
                        <h2>Sign in to view your shortlist</h2>
                        <p className="text-sm text-ink-muted">
                            Save marketplace listings while browsing, then
                            compare rates and changes here.
                        </p>
                        <a
                            href="/login?redirect=%2Fshortlist"
                            className="vd-primary inline-flex min-h-(--vd-target) w-fit items-center px-4 text-sm font-semibold"
                        >
                            Sign in
                        </a>
                    </section>
                )}

                {data.state === "locked" && (
                    <section className="vd-card grid gap-3 p-6">
                        <div className="flex items-center gap-2 text-(--vd-premium-text)">
                            <VdIcon name="sparkles" size={20} />
                            <h2 className="!text-lg">Shortlist comparison</h2>
                        </div>
                        <p className="text-sm text-ink-muted">
                            Side-by-side listing comparison, rate medians, and
                            price-change tracking are included with VinDevs
                            Premium.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <AppLink
                                href="/marketplace"
                                className="vd-quiet-button"
                            >
                                Back to marketplace
                            </AppLink>
                            <AppLink
                                href="/profile/transactions"
                                className="vd-quiet-button"
                            >
                                View account status
                            </AppLink>
                        </div>
                    </section>
                )}

                {data.state === "empty" && (
                    <section className="vd-card grid gap-3 p-6">
                        <h2>Your shortlist is empty</h2>
                        <p className="text-sm text-ink-muted">
                            Save at least 2 listings in the Marketplace to
                            compare pricing, verification status, and replies
                            side by side.
                        </p>
                        <AppLink
                            href="/marketplace"
                            className="vd-primary inline-flex min-h-(--vd-target) w-fit items-center gap-2 px-4 text-sm font-semibold"
                        >
                            <VdIcon name="marketplace" size={16} />
                            <span>Browse listings</span>
                        </AppLink>
                    </section>
                )}

                {data.state === "compare" && (
                    <section className="vd-card grid gap-3 overflow-x-auto p-4">
                        <div className="flex items-center justify-between gap-2">
                            <h2 className="!text-lg">Side-by-side comparison</h2>
                            <AppLink
                                href="/shortlist"
                                className="vd-quiet-button !min-h-9 !px-3 text-xs"
                            >
                                Back to list
                            </AppLink>
                        </div>
                        <table className="w-full text-left text-sm">
                            <tbody className="divide-y divide-line-subtle">
                                {(data.matrix.rows ?? []).map((row) => (
                                    <tr key={row.label}>
                                        <th className="py-2.5 pr-4 font-medium text-ink-muted">
                                            {row.label}
                                        </th>
                                        {row.values.map((val, idx) => (
                                            <td
                                                key={idx}
                                                className="py-2.5 pr-4"
                                            >
                                                {val}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </section>
                )}

                {data.state === "ready" && (
                    <div className="grid gap-4">
                        {data.market?.ok && data.market.medianUsd !== null && (
                            <section className="vd-card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                                <span>
                                    Market median ({data.market.basisLabel}):{" "}
                                    <strong className="tabular-nums">
                                        ${data.market.medianUsd}
                                    </strong>
                                </span>
                                <span className="text-xs text-ink-muted">
                                    Based on {data.market.sampleSize} active
                                    listings
                                </span>
                            </section>
                        )}
                        <ul className="vd-card divide-y divide-line-subtle px-4">
                            {data.entries.map((entry) => {
                                const title =
                                    entry.post?.title || "Saved listing";
                                const href = entry.post?.slug
                                    ? `/marketplace/listing/${encodeURIComponent(entry.post.slug)}`
                                    : `/marketplace/listing/${encodeURIComponent(entry.postId)}`;
                                return (
                                    <li
                                        key={entry.postId}
                                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                                    >
                                        <div className="grid gap-0.5">
                                            <AppLink
                                                href={href}
                                                className="font-semibold text-ink hover:underline"
                                            >
                                                {title}
                                            </AppLink>
                                            <span className="text-xs text-ink-muted">
                                                {[
                                                    entry.post?.roleLabel,
                                                    entry.post?.paymentSummary,
                                                ]
                                                    .filter(Boolean)
                                                    .join(" · ")}
                                            </span>
                                        </div>
                                        <AppLink
                                            href={href}
                                            className="vd-quiet-button !min-h-9 !px-3 text-xs"
                                        >
                                            Open listing
                                        </AppLink>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                )}
            </main>
        </>
    );
}
