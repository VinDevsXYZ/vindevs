"use client";

import { PageError } from "../../components/page-error";

export default function NetworkError({ reset }: { reset: () => void }) {
    return <PageError title="Network unavailable" reset={reset} />;
}
