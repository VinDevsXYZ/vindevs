import type { Metadata } from "next";
import { portfolioTerms } from "@contracts/legal";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";

const path = "/portfolios/terms";

export const metadata: Metadata = {
    title: "Portfolio terms",
    description: portfolioTerms.intro,
};

export default async function PortfolioTermsPage() {
    const { shell } = await getView<null>(path);
    return (
        <>
            <SiteHeader returnTo={path} signedIn={Boolean(shell.sessionUser)} />
            <main className="legal-article mx-auto flex w-full max-w-(--vd-measure) flex-col gap-8 px-4 py-8 sm:px-8 sm:py-12">
                <header className="grid justify-items-start gap-3">
                    <a
                        className="inline-flex min-h-(--vd-target) items-center text-sm underline underline-offset-4"
                        href="/portfolios"
                    >
                        Portfolios
                    </a>
                    <h1>{portfolioTerms.heading}</h1>
                    <p>{portfolioTerms.intro}</p>
                </header>
                <ol className="grid list-decimal gap-4 border-t border-line pt-6 pl-6 marker:text-ink-muted">
                    {portfolioTerms.clauses.map((clause) => (
                        <li key={clause}>{clause}</li>
                    ))}
                </ol>
                <p className="border-t border-line pt-4 text-sm text-ink-muted">
                    {portfolioTerms.footer}
                </p>
            </main>
        </>
    );
}
