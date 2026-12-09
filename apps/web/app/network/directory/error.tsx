"use client";

import { ViewRetryButton } from "../../../components/view-retry-button";

export default function DirectoryError({ reset }: { reset: () => void }) {
    return (
        <main className="mx-auto flex max-w-prose flex-col items-start gap-4 px-4 py-12">
            <h1>Community directory unavailable</h1>
            <p>
                VinDevs couldn’t load the current listings. Try again to check
                the directory.
            </p>
            <ViewRetryButton reset={reset} />
        </main>
    );
}
