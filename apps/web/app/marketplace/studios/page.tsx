import type { PageQuery } from "../../../lib/query";
import { MarketplaceBrowse } from "../_components/browse";

export const metadata = { title: "Studio work" };

export default function StudioPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    return <MarketplaceBrowse searchParams={searchParams} segment="studios" />;
}
