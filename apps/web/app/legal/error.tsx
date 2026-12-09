"use client";

import { PageError } from "../../components/page-error";

export default function LegalError({ reset }: { reset: () => void }) {
    return <PageError title="Document unavailable" reset={reset} />;
}
