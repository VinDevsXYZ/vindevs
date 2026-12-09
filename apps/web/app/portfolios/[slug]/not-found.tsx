export default function PortfolioNotFound() {
    return (
        <main className="mx-auto grid max-w-prose justify-items-start gap-4 px-4 py-12">
            <h1>Portfolio unavailable</h1>
            <p>This portfolio may be private or still under review.</p>
            <a
                href="/portfolios"
                className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
            >
                Browse other portfolios
            </a>
        </main>
    );
}
