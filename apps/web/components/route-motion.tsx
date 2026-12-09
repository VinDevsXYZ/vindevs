"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

export function RouteMotion() {
    const path = usePathname(),
        query = useSearchParams().toString();
    const previous = useRef(`${path}?${query}`);
    useEffect(() => {
        const next = `${path}?${query}`;
        if (previous.current === next) return;
        previous.current = next;
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const target = document.querySelector("main");
        const animation = target?.animate(
            [
                { opacity: 0.35, transform: "translateY(8px)" },
                { opacity: 1, transform: "none" },
            ],
            { duration: 240, easing: "cubic-bezier(.22,1,.36,1)" },
        );
        return () => animation?.cancel();
    }, [path, query]);
    return null;
}
