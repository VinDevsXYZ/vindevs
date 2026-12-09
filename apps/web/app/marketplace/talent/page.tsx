import type { PageQuery } from "../../../lib/query";
import { MarketplaceBrowse } from "../_components/browse";

export const metadata = { title: "Freelance jobs" };

export default function TalentPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    return <MarketplaceBrowse searchParams={searchParams} segment="talent" />;
}
