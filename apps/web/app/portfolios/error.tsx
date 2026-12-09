"use client";

import { PageError } from "../../components/page-error";

export default function PortfoliosError({ reset }: { reset: () => void }) {
    return <PageError title="Portfolios unavailable" reset={reset} />;
}
