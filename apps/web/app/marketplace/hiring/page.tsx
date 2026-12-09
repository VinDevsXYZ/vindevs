import { SiteHeader } from "../../../components/site-header";
import { queryString, type PageQuery } from "../../../lib/query";
import { getView } from "../../../lib/view-api";
import { StartDeal } from "./start-deal";

const path = "/marketplace/hiring";
const primary =
    "vd-primary inline-flex min-h-(--vd-target) w-fit items-center px-4 text-sm font-semibold";
const stages = [
    {
        title: "Agree on the work",
        text: "Write down what the creator will deliver, when it’s due, and how much it costs.",
    },
    {
        title: "Add payment",
        text: "VinDevs holds the money while the creator does the work.",
    },
    {
        title: "Check the delivery",
        text: "Review what the creator sends and ask for changes if it doesn’t match the agreement.",
    },
    {
        title: "Finish the project",
        text: "After approval, there’s a seven-day protection window. Ask VinDevs for help during that time if there’s a problem.",
    },
];

export const metadata = { title: "Protected hiring" };

export default async function HiringPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const query = queryString(await searchParams, ["listing", "action"]);
    const { data, shell } = await getView<{
        canInteract: boolean;
        listingId: string;
        signInRedirect: string;
        csrfToken?: string;
    }>(path, query.size ? `?${query}` : "");
    const original = new URLSearchParams(query);
    original.set("view", "original");

    return (
        <>
            <SiteHeader
                returnTo={data.signInRedirect}
                signedIn={Boolean(shell.sessionUser)}
            />
            <main className="mx-auto grid w-full max-w-[60rem] gap-6 px-4 py-8 sm:px-8 sm:py-12">
                <a
                    href="/marketplace"
                    className="legal-link inline-flex min-h-(--vd-target) w-fit items-center px-2 text-sm"
                >
                    Back to Marketplace
                </a>
                <header className="grid gap-3">
                    <h1>Hire with payment protection</h1>
                    <p>
                        Work directly with a verified game creator. Keep your
                        agreement, messages, files, and payment in one project.
                    </p>
                </header>
                <div className="grid justify-items-start gap-3 rounded-lg border border-line bg-surface p-4 sm:p-6">
                    {data.canInteract && data.listingId && data.csrfToken ? (
                        <>
                            <p>
                                Start from the listing you picked. You can agree
                                on the details in the project room.
                            </p>
                            <StartDeal
                                listingId={data.listingId}
                                token={data.csrfToken}
                            />
                        </>
                    ) : data.canInteract ? (
                        <>
                            <p>
                                Choose a creator from the Marketplace or fill
                                out an offer.
                            </p>
                            <div className="flex flex-wrap gap-2">
                                <a
                                    className={primary}
                                    href="/marketplace?category=for-hire"
                                >
                                    Find a creator
                                </a>
                                <a
                                    className="legal-link inline-flex min-h-(--vd-target) items-center border border-control-line px-3 text-sm"
                                    href={`${path}?${original}`}
                                >
                                    Open the offer form
                                </a>
                            </div>
                        </>
                    ) : (
                        <>
                            <p>
                                Sign in with Discord to start a project or send
                                an offer.
                            </p>
                            <a
                                className={primary}
                                href={`/login/start?redirect=${encodeURIComponent(data.signInRedirect)}`}
                            >
                                Sign in with Discord
                            </a>
                        </>
                    )}
                </div>
                <section className="grid gap-3">
                    <h2>How it works</h2>
                    <ol className="grid gap-3 sm:grid-cols-2">
                        {stages.map(({ title, text }, index) => (
                            <li
                                key={title}
                                className="grid gap-2 rounded-lg border border-line bg-surface p-4"
                            >
                                <h3 className="!text-lg">
                                    {index + 1}. {title}
                                </h3>
                                <p className="text-sm">{text}</p>
                            </li>
                        ))}
                    </ol>
                </section>
                <p className="text-sm text-ink-muted">
                    Pay through the project room to keep your payment protected.
                </p>
            </main>
        </>
    );
}
