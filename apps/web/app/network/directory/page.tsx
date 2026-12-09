import type { Metadata } from "next";
import type {
    NetworkDirectoryEntry,
    NetworkDirectoryViewData,
} from "@contracts/network";
import { SelectField } from "../../../components/select-field";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";

const path = "/network/directory";
export const metadata: Metadata = {
    title: "Guild & Partner Network directory",
    description:
        "Independent communities participating in the VinDevs Guild & Partner Network.",
};

const dateFormat = new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
});
const numberFormat = new Intl.NumberFormat("en-US");

function Community({ member }: { member: NetworkDirectoryEntry }) {
    const initials = member.name
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => word[0])
        .join("")
        .toUpperCase();
    const facts = [
        member.inviteMemberCount === null
            ? null
            : `${numberFormat.format(member.inviteMemberCount)} members`,
        ...member.focusAreas,
        `Joined ${dateFormat.format(new Date(member.createdAt))}`,
    ];
    return (
        <li className="grid content-start gap-3 rounded-lg border border-line bg-surface p-4">
            <div className="flex items-start gap-3">
                {member.logoUrl &&
                (/^https?:\/\//i.test(member.logoUrl) ||
                    /^\/[^/]/.test(member.logoUrl)) ? (
                    <img
                        src={member.logoUrl}
                        width={44}
                        height={44}
                        loading="lazy"
                        className="size-(--vd-target) shrink-0 rounded-full object-cover"
                        alt=""
                    />
                ) : (
                    <span
                        aria-hidden="true"
                        className="grid size-(--vd-target) shrink-0 place-items-center rounded-full border border-line bg-canvas-subtle text-sm font-semibold"
                    >
                        {initials}
                    </span>
                )}
                <div className="min-w-0">
                    <h3>
                        <a
                            className="inline-flex min-h-(--vd-target) items-center break-anywhere underline-offset-4 hover:underline"
                            href={`/network/${encodeURIComponent(member.slug)}`}
                        >
                            {member.name}
                        </a>
                    </h3>
                    <p className="flex flex-wrap gap-1 text-xs">
                        {member.verified && (
                            <span className="rounded-sm bg-accent-surface px-2 py-1 text-accent-text">
                                Verified
                            </span>
                        )}
                        <span className="rounded-sm bg-canvas-subtle px-2 py-1 text-ink-muted">
                            {member.tier === "PARTNER" ? "Partner" : "Guild"}
                        </span>
                    </p>
                </div>
            </div>
            {member.tagline && (
                <p className="break-anywhere text-sm">{member.tagline}</p>
            )}
            <ul className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-muted">
                {facts.filter(Boolean).map((fact, index) => (
                    <li key={index}>{fact}</li>
                ))}
            </ul>
        </li>
    );
}

export default async function NetworkDirectoryPage({
    searchParams,
}: {
    searchParams: Promise<{ q?: string | string[]; tier?: string | string[] }>;
}) {
    const { q, tier } = await searchParams;
    const search = new URLSearchParams();
    for (const value of [q].flat())
        if (value !== undefined) search.append("q", value);
    for (const value of [tier].flat())
        if (value !== undefined) search.append("tier", value);
    const { data, shell } = await getView<NetworkDirectoryViewData>(
        path,
        search.size ? `?${search}` : "",
    );
    const {
        members,
        filters,
        tierLabels,
        query,
        queryLimit,
        tierKey,
        filtered,
    } = data;
    return (
        <>
            <SiteHeader returnTo={path} signedIn={Boolean(shell.sessionUser)} />
            <main className="mx-auto flex w-full max-w-[72rem] flex-col gap-8 px-4 py-8 sm:px-8 sm:py-12">
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,21rem)]">
                    <header className="flex flex-col items-start gap-4">
                        <a
                            href="/network"
                            className="inline-flex min-h-(--vd-target) items-center text-sm text-accent-text underline underline-offset-4"
                        >
                            Guild &amp; Partner Network
                        </a>
                        <h1>Community directory</h1>
                        <p>
                            Find the independent communities in the VinDevs
                            network. Each community keeps its own owners, staff,
                            branding, and rules.
                        </p>
                        <a
                            href="/network/apply"
                            className="legal-link inline-flex min-h-(--vd-target) items-center border border-control-line px-4 text-sm font-semibold"
                        >
                            Apply to join the network
                        </a>
                    </header>
                    <aside className="grid gap-3 rounded-lg border border-line bg-surface p-4">
                        <h2 className="!text-lg">What the marks mean</h2>
                        <dl className="grid gap-2 text-sm text-ink-muted">
                            <div>
                                <dt className="inline font-semibold text-ink">
                                    {tierLabels.GUILD}.{" "}
                                </dt>
                                <dd className="inline">
                                    Participates in the network for free.
                                </dd>
                            </div>
                            <div>
                                <dt className="inline font-semibold text-ink">
                                    Verified.{" "}
                                </dt>
                                <dd className="inline">
                                    VinDevs checked the organization and the
                                    people leading it.
                                </dd>
                            </div>
                            <div>
                                <dt className="inline font-semibold text-ink">
                                    {tierLabels.PARTNER}.{" "}
                                </dt>
                                <dd className="inline">
                                    Qualified on review and subscribes to
                                    Partner infrastructure. Partners appear
                                    first.
                                </dd>
                            </div>
                        </dl>
                        <p className="text-sm text-ink-muted">
                            A listing indicates participation in the network.
                            Each community is responsible for its own work and
                            moderation.
                        </p>
                    </aside>
                </div>
                <section
                    className="flex flex-col gap-4 border-t border-line pt-6"
                    aria-labelledby="communities"
                >
                    <h2 id="communities">Communities in the network</h2>
                    <form
                        action={path}
                        method="get"
                        aria-label="Directory filters"
                        className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,13rem)_auto]"
                    >
                        <label className="grid gap-2 text-sm font-medium">
                            Search communities
                            <input
                                name="q"
                                type="search"
                                placeholder="Search by name"
                                defaultValue={query}
                                maxLength={queryLimit}
                                className="auth-field min-h-(--vd-target) w-full border border-control-line bg-surface px-3 text-base"
                            />
                        </label>
                        <SelectField
                            label="Tier"
                            name="tier"
                            value={tierKey}
                            options={filters.map(({ key, label }) => ({
                                value: key,
                                label,
                            }))}
                        />
                        <button
                            className="vd-primary min-h-(--vd-target) px-4 text-sm font-semibold"
                            type="submit"
                        >
                            Apply filters
                        </button>
                    </form>
                    {filtered && (
                        <a
                            href={path}
                            className="legal-link inline-flex min-h-(--vd-target) self-start items-center px-2 text-sm"
                        >
                            Clear filters
                        </a>
                    )}
                    {members.length ? (
                        <>
                            <p className="text-sm text-ink-muted">
                                Showing {members.length}{" "}
                                {members.length === 1
                                    ? "community"
                                    : "communities"}
                                {filtered ? " matching this filter." : "."}
                            </p>
                            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                                {members.map((member) => (
                                    <Community
                                        key={member.slug}
                                        member={member}
                                    />
                                ))}
                            </ul>
                        </>
                    ) : (
                        <div className="grid gap-2 rounded-lg border border-line bg-surface p-4">
                            <h3>
                                {filtered
                                    ? "Nothing matches that filter"
                                    : "The directory is empty"}
                            </h3>
                            <p className="text-sm text-ink-muted">
                                {filtered
                                    ? "Clear the filters to see every participating community."
                                    : "Approved communities will appear here once they join the network."}
                            </p>
                        </div>
                    )}
                </section>
            </main>
        </>
    );
}
