"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

export function NavigationProgress() {
    const pathname = usePathname();
    const search = useSearchParams().toString();
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        setLoading(false);
    }, [pathname, search]);

    useEffect(() => {
        function handleClick(event: MouseEvent) {
            if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
            ) {
                return;
            }
            const target =
                event.target instanceof Element
                    ? event.target.closest("a[href]")
                    : null;
            if (!target) return;
            const href = target.getAttribute("href");
            if (!href || href.startsWith("#") || href.startsWith("http")) return;
            const current = `${window.location.pathname}${window.location.search}`;
            if (href === current) return;
            setLoading(true);
        }
        document.addEventListener("click", handleClick, true);
        return () => document.removeEventListener("click", handleClick, true);
    }, []);

    if (!loading) return null;
    return <div className="vd-nav-progress" aria-hidden="true" />;
}
