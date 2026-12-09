"use client";

import { PageError } from "../../components/page-error";

export default function VinAuthError({ reset }: { reset: () => void }) {
    return <PageError title="Sign-in unavailable" reset={reset} />;
}
