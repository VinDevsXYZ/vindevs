"use client";

import { PageError } from "../../components/page-error";

export default function MarketplaceError({ reset }: { reset: () => void }) {
    return <PageError title="Marketplace unavailable" reset={reset} />;
}
