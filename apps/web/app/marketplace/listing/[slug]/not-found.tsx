export default function ListingNotFound() {
    return (
        <main className="mx-auto grid max-w-prose justify-items-start gap-4 px-4 py-12">
            <h1>Listing unavailable</h1>
            <p>
                The listing may have been removed or may still be under review.
            </p>
            <a
                className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                href="/marketplace"
            >
                Browse other listings
            </a>
        </main>
    );
}
