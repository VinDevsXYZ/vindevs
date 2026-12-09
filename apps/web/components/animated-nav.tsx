"use client";

import { useLayoutEffect, useRef, type ComponentProps } from "react";

/** A shared selection plate moves between controls without moving their labels. */
export function AnimatedNav({
    children,
    className = "",
    ...props
}: ComponentProps<"nav">) {
    const root = useRef<HTMLElement>(null);
    const plate = useRef<HTMLSpanElement>(null);
    useLayoutEffect(() => {
        const nav = root.current,
            el = plate.current;
        if (!nav || !el) return;
        let previous: {
            x: number;
            y: number;
            width: number;
            height: number;
        } | null = null;
        let animation: Animation | undefined;
        const preference = matchMedia("(prefers-reduced-motion: reduce)");
        const stopMotion = () => {
            if (preference.matches) animation?.cancel();
        };
        preference.addEventListener("change", stopMotion);
        const update = () => {
            const selected = nav.querySelector<HTMLElement>(
                '[aria-current="page"], [aria-pressed="true"], [aria-selected="true"]',
            );
            if (!selected) {
                el.style.opacity = "0";
                return;
            }
            const box = selected.getBoundingClientRect(),
                parent = nav.getBoundingClientRect();
            const next = {
                x: box.left - parent.left + nav.scrollLeft,
                y: box.top - parent.top + nav.scrollTop,
                width: box.width,
                height: box.height,
            };
            if (
                previous &&
                Object.keys(next).every(
                    (key) =>
                        next[key as keyof typeof next] ===
                        previous![key as keyof typeof next],
                )
            )
                return;
            animation?.cancel();
            Object.assign(el.style, {
                left: `${next.x}px`,
                top: `${next.y}px`,
                width: `${next.width}px`,
                height: `${next.height}px`,
                opacity: "1",
            });
            if (previous && !preference.matches) {
                animation = el.animate(
                    [
                        {
                            transform: `translate(${previous.x - next.x}px,${previous.y - next.y}px) scale(${previous.width / next.width},${previous.height / next.height})`,
                        },
                        { transform: "none" },
                    ],
                    { duration: 240, easing: "cubic-bezier(.22,1,.36,1)" },
                );
            }
            previous = next;
        };
        update();
        const observer = new MutationObserver(update);
        observer.observe(nav, {
            subtree: true,
            attributes: true,
            attributeFilter: ["aria-current", "aria-selected", "aria-pressed"],
            childList: true,
        });
        const resize = new ResizeObserver(update);
        resize.observe(nav);
        return () => {
            preference.removeEventListener("change", stopMotion);
            observer.disconnect();
            resize.disconnect();
            animation?.cancel();
        };
    }, []);
    return (
        <nav ref={root} className={`vd-animated-nav ${className}`} {...props}>
            <span
                ref={plate}
                className="vd-selection-plate"
                aria-hidden="true"
            />
            {children}
        </nav>
    );
}
