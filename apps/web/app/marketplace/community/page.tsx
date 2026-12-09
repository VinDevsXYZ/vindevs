import type { PageQuery } from "../../../lib/query";
import { MarketplaceBrowse } from "../_components/browse";

export const metadata = { title: "Community marketplace" };

export default function CommunityPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    return (
        <MarketplaceBrowse searchParams={searchParams} segment="community" />
    );
}
