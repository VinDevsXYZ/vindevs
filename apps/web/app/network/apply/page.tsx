import type { Metadata } from "next";
import type { NetworkApplyData } from "@contracts/network";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";
import { ApplicationForm } from "./application-form";

const path = "/network/apply";

export const metadata: Metadata = {
    title: "Apply to join the Guild & Partner Network",
    description:
        "Apply for free Guild membership or Partner qualification. Bring a Discord invitation and describe how your community is moderated.",
};

export default async function NetworkApplyPage({
    searchParams,
}: {
    searchParams: Promise<{ kind?: string | string[] }>;
}) {
    const { kind } = await searchParams;
    const query = kind === "partner" ? "?kind=partner" : "";
    const { data, shell } = await getView<NetworkApplyData>(path, query);
    const permalink = path + query;
    return (
        <>
            <SiteHeader
                returnTo={permalink}
                signedIn={Boolean(shell.sessionUser)}
            />
            <main className="mx-auto flex w-full max-w-[72rem] flex-col gap-8 px-4 py-8 sm:px-8 sm:py-12">
                <header className="grid justify-items-start gap-3">
                    <a
                        className="inline-flex min-h-(--vd-target) items-center text-sm underline underline-offset-4"
                        href="/network"
                    >
                        Guild &amp; Partner Network
                    </a>
                    <h1>Apply to join the network</h1>
                    <p className="max-w-prose">
                        A VinDevs superuser reviews each application and replies
                        in writing. Guild membership and Partner review are
                        free. Communities that qualify for Partner can subscribe
                        after approval.
                    </p>
                    {data.hasOpenApplication && (
                        <p className="rounded-lg border border-line bg-surface p-4 text-sm">
                            You already have an application under review.{" "}
                            <a
                                className="underline underline-offset-4"
                                href="/network/directory"
                            >
                                View your application status.
                            </a>
                        </p>
                    )}
                </header>
                <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,21rem)]">
                    <ApplicationForm data={data} permalink={permalink} />
                    <aside className="grid gap-3 rounded-lg border border-line bg-surface p-4">
                        <h2 className="!text-lg">Partner review standards</h2>
                        <ul className="grid gap-3 text-sm">
                            {data.partnerStandards.map(
                                ({ key, title, detail }) => (
                                    <li key={key}>
                                        <h3 className="!text-sm">{title}</h3>
                                        <p>{detail}</p>
                                    </li>
                                ),
                            )}
                        </ul>
                        <p className="border-t border-line pt-3 text-sm">
                            Guild review assesses legitimacy and safety.
                        </p>
                    </aside>
                </div>
                <section className="grid gap-4 border-t border-line pt-6">
                    <h2>VinDevs commitments</h2>
                    <ul className="grid gap-4 sm:grid-cols-2">
                        {data.commitments.map(({ key, title, detail }) => (
                            <li key={key} className="grid content-start gap-1">
                                <h3 className="!text-base">{title}</h3>
                                <p className="text-sm">{detail}</p>
                            </li>
                        ))}
                    </ul>
                </section>
            </main>
        </>
    );
}
