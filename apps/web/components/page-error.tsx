/**
 * The one error boundary body.
 *
 * Every segment that fetches needs an `error.tsx`, or a thrown read takes down
 * the nearest ancestor boundary instead — at worst the root, which replaces
 * the whole app with a blank error page for a failure in one pane.
 *
 * `reset` re-runs the segment's render rather than reloading the document, so
 * recovering from a transient failure costs the user nothing they had on
 * screen elsewhere.
 */

"use client";

import { ViewRetryButton } from "./view-retry-button";

export function PageError({
    title,
    body = "We couldn’t load this page. Try again in a moment.",
    reset,
}: {
    title: string;
    body?: string;
    reset: () => void;
}) {
    return (
        <main className="mx-auto grid max-w-prose justify-items-start gap-4 px-4 py-12">
            <h1>{title}</h1>
            <p>{body}</p>
            <ViewRetryButton reset={reset} />
        </main>
    );
}
