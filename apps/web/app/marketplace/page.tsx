import type { Metadata } from "next";
import type { PageQuery } from "../../lib/query";
import { MarketplaceBrowse } from "./_components/browse";

export async function generateMetadata({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}): Promise<Metadata> {
    const query = await searchParams;
    return {
        title: "Game Dev Marketplace",
        robots: { index: Object.keys(query).length === 0, follow: true },
    };
}

export default function MarketplacePage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    return <MarketplaceBrowse searchParams={searchParams} />;
}
