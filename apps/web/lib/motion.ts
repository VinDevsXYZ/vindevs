import { flushSync } from "react-dom";

let current: ViewTransition | undefined;
if (typeof window !== "undefined") {
    window.addEventListener("resize", () => current?.skipTransition());
}

/** Native shared-element transitions keep task cards continuous when changing lanes. */
export function moveWork(update: () => void) {
    current?.skipTransition();
    if (
        typeof document === "undefined" ||
        !document.startViewTransition ||
        matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
        update();
        return;
    }
    const transition = document.startViewTransition(() => {
        flushSync(update);
    });
    current = transition;
    // Rapid updates and viewport changes intentionally skip stale snapshots.
    // The state update still completes; ready rejects for this normal case.
    void transition.ready.catch(() => {});
    void transition.finished
        .catch(() => {})
        .finally(() => {
            if (current === transition) current = undefined;
        });
}
