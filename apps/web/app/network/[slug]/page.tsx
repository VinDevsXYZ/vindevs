import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { PublicNetworkViewData } from "@contracts/network";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";

type Props = { params: Promise<{ slug: string }> };

const memberPath = (slug: string) => `/network/${encodeURIComponent(slug)}`;
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });
const numberFormat = new Intl.NumberFormat("en-GB");

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { slug } = await params;
    const { data, shell } = await getView<PublicNetworkViewData>(
        memberPath(slug),
        "",
        true,
    );
    if (data.state !== "listed") notFound();
    return {
        title: `${data.member.name} - Guild & Partner Network`,
        description: shell.description,
    };
}

export default async function NetworkCommunityPage({ params }: Props) {
    const { slug } = await params;
    const path = memberPath(slug);
    const { data, shell } = await getView<PublicNetworkViewData>(
        path,
        "",
        true,
    );
    if (data.state !== "listed") notFound();
    const { member } = data;
    return (
        <>
            <SiteHeader returnTo={path} signedIn={Boolean(shell.sessionUser)} />
            <main className="mx-auto flex w-full max-w-[72rem] flex-col gap-8 px-4 py-8 sm:px-8 sm:py-12">
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,21rem)]">
                    <header className="flex min-w-0 flex-col items-start gap-4">
                        <a
                            className="text-sm underline underline-offset-4"
                            href="/network/directory"
                        >
                            Community directory
                        </a>
                        <div className="grid gap-2">
                            <h1 className="break-anywhere">{member.name}</h1>
                            <p className="flex flex-wrap gap-1 text-xs">
                                <span className="rounded-sm bg-surface px-2 py-1 text-ink-muted">
                                    {member.tierLabel}
                                </span>
                                {member.verified && (
                                    <span className="rounded-sm bg-accent-surface px-2 py-1 text-accent-text">
                                        Verified
                                    </span>
                                )}
                            </p>
                        </div>
                        {member.tagline && (
                            <p className="break-anywhere">{member.tagline}</p>
                        )}
                        {member.focusAreas.length > 0 && (
                            <ul
                                aria-label="Community focus areas"
                                className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-ink-muted"
                            >
                                {member.focusAreas.map((area, index) => (
                                    <li className="break-anywhere" key={index}>
                                        {area}
                                    </li>
                                ))}
                            </ul>
                        )}
                        {member.joinUrl ? (
                            <a
                                className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                                href={member.joinUrl}
                                target="_blank"
                                rel="noopener nofollow"
                            >
                                Join the Discord server
                            </a>
                        ) : (
                            <p className="rounded-lg border border-line bg-surface p-4 text-sm">
                                The Discord invite is unavailable. The community
                                has been asked to refresh it.
                            </p>
                        )}
                    </header>
                    <aside className="grid gap-4 rounded-lg border border-line bg-surface p-4">
                        <h2 className="!text-lg">Listing details</h2>
                        <dl className="grid gap-3 text-sm [&_dd]:text-ink-muted [&_dt]:font-semibold">
                            {member.inviteMemberCount !== null && (
                                <div>
                                    <dt>Discord members</dt>
                                    <dd>
                                        {numberFormat.format(
                                            member.inviteMemberCount,
                                        )}
                                    </dd>
                                </div>
                            )}
                            <div>
                                <dt>In the network since</dt>
                                <dd>
                                    {dateFormat.format(
                                        new Date(member.createdAt),
                                    )}
                                </dd>
                            </div>
                            <div>
                                <dt>Network tier</dt>
                                <dd>{member.tierLabel}</dd>
                            </div>
                            <div>
                                <dt>Verification</dt>
                                <dd>
                                    {member.verified
                                        ? "Verified by VinDevs"
                                        : "Unverified"}
                                    {member.verified && member.verifiedAt
                                        ? `, ${dateFormat.format(new Date(member.verifiedAt))}`
                                        : ""}
                                </dd>
                            </div>
                        </dl>
                        {member.inviteMemberCount !== null && (
                            <p className="text-sm text-ink-muted">
                                Discord reported the member count at the last
                                invitation check.
                            </p>
                        )}
                    </aside>
                </div>
                <div className="grid gap-2 rounded-lg border border-line bg-surface p-4 text-sm">
                    <p>
                        Each community runs its own Discord server, moderates
                        its members, and is responsible for work arranged there.
                    </p>
                    {member.tier === "PARTNER" && (
                        <p>
                            Partner status indicates a subscription to VinDevs
                            infrastructure.
                        </p>
                    )}
                    {member.verified && (
                        <p>
                            VinDevs verified the organization and the people who
                            lead it. Verification covers their identity.
                        </p>
                    )}
                </div>
                <section className="grid gap-3 border-t border-line pt-6">
                    <h2>About this community</h2>
                    <p className="max-w-prose break-anywhere whitespace-pre-wrap">
                        {member.about ||
                            "The community hasn’t published a description yet."}
                    </p>
                </section>
                {member.highlights.length > 0 && (
                    <section className="grid gap-3 border-t border-line pt-6">
                        <h2>Community highlights</h2>
                        <ul className="grid list-disc gap-2 pl-6">
                            {member.highlights.map((highlight, index) => (
                                <li className="break-anywhere" key={index}>
                                    {highlight}
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                {member.links.length > 0 && (
                    <section className="grid gap-3 border-t border-line pt-6">
                        <h2>Community links</h2>
                        <ul className="grid gap-1">
                            {member.links.map(({ label, url }, index) => (
                                <li key={index}>
                                    <a
                                        className="inline-flex min-h-(--vd-target) items-center break-anywhere underline underline-offset-4"
                                        href={url}
                                        target="_blank"
                                        rel="noopener nofollow"
                                    >
                                        {label}
                                    </a>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                <section className="grid justify-items-start gap-3 border-t border-line pt-6">
                    <h2>Rules and moderation</h2>
                    <p className="max-w-prose break-anywhere whitespace-pre-wrap">
                        {member.rulesSummary ||
                            "Ask the community about its moderation practices before joining."}
                    </p>
                    {member.rulesUrl && (
                        <a
                            className="inline-flex min-h-(--vd-target) items-center underline underline-offset-4"
                            href={member.rulesUrl}
                            target="_blank"
                            rel="noopener nofollow"
                        >
                            Read the community rules
                        </a>
                    )}
                </section>
            </main>
        </>
    );
}
