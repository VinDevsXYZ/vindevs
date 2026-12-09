"use client";

import Link, { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, type ComponentProps } from "react";

// Navigation is meant to feel like opening a Discord channel: the view you are
// looking at stays on screen until the next one is ready, then swaps. Two things
// make that work, and both of them are the absence of something.
//
// 1. No `loading.tsx` anywhere. A loading boundary tells the router to unmount
//    the current page immediately and paint a skeleton, which is the "tiny page
//    load" flash on every click. With no boundary the router holds the current
//    page, fetches, and swaps once.
// 2. No viewport prefetching. `prefetch` is off, so a nav of eleven links does
//    not fire eleven server renders when it scrolls into view. Instead we warm a
//    route the moment the pointer or keyboard focus lands on it, which is far
//    enough ahead of the click that the payload is usually already there.
//
// Feedback moves onto the control itself rather than the page: `useLinkStatus`
// draws a bar under the link that was clicked while its route is in flight.
const warmed = new Set<string>();

function LinkProgress() {
    const { pending } = useLinkStatus();
    return pending ? (
        <span className="vd-link-progress" role="status">
            <span className="sr-only">Loading…</span>
        </span>
    ) : null;
}

export function AppLink({
    children,
    className,
    href,
    prefetch = false,
    onPointerEnter,
    onFocus,
    ...props
}: ComponentProps<typeof Link>) {
    const router = useRouter();

    // router.prefetch is a no-op on the server and throws on a malformed href,
    // so a bad link should still navigate rather than break the hover handler.
    const warm = useCallback(() => {
        const target = typeof href === "string" ? href : null;
        if (!target || target.startsWith("#") || warmed.has(target)) return;
        warmed.add(target);
        try {
            router.prefetch(target);
        } catch {
            warmed.delete(target);
        }
    }, [href, router]);

    return (
        <Link
            className={`vd-app-link ${className ?? ""}`}
            href={href}
            prefetch={prefetch}
            onPointerEnter={(event) => {
                warm();
                onPointerEnter?.(event);
            }}
            onFocus={(event) => {
                warm();
                onFocus?.(event);
            }}
            {...props}
        >
            {children}
            <LinkProgress />
        </Link>
    );
}
