import type { ComponentProps, ReactNode } from "react";

export function ActionButton({
    busy,
    pendingLabel,
    children,
    className,
    disabled,
    ...props
}: ComponentProps<"button"> & {
    busy: boolean;
    pendingLabel: ReactNode;
}) {
    return (
        <button
            {...props}
            className={`vd-action ${className ?? ""}`}
            disabled={disabled || busy}
            aria-busy={busy}
        >
            <span aria-hidden={busy} className={busy ? "invisible" : undefined}>
                {children}
            </span>
            <span
                aria-hidden={!busy}
                className={busy ? undefined : "invisible"}
            >
                {pendingLabel}
            </span>
        </button>
    );
}
