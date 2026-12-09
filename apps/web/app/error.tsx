"use client";

// The last boundary inside the root layout. Without it an error thrown by the
// home page has nowhere to land and Next falls through to its own global
// screen, which carries none of the product's chrome and no way back.
import { PageError } from "../components/page-error";

export default function HomeError({ reset }: { reset: () => void }) {
    return <PageError title="VinDevs is unavailable" reset={reset} />;
}
