"use client";

import { useRouter } from "next/navigation";
import {
    createContext,
    useContext,
    useState,
    useTransition,
    type ComponentProps,
    type FormEvent,
    type ReactNode,
} from "react";
import { ActionButton } from "./action-button";

const FilterPending = createContext<{ busy: boolean; submitted: string }>({
    busy: false,
    submitted: "search",
});

export function FilterForm({
    action,
    ...props
}: Omit<ComponentProps<"form">, "action" | "onSubmit" | "method"> & {
    action: string;
}) {
    const router = useRouter();
    const [busy, startTransition] = useTransition();
    const [submitted, setSubmitted] = useState("search");

    function apply(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        const button = (event.nativeEvent as SubmitEvent).submitter;
        setSubmitted(button?.getAttribute("data-filter-submit") ?? "search");
        const query = new URLSearchParams();
        for (const [key, value] of new FormData(event.currentTarget)) {
            if (typeof value === "string" && value !== "")
                query.append(key, value);
        }
        startTransition(() =>
            router.push(query.size ? `${action}?${query}` : action, {
                scroll: false,
            }),
        );
    }

    return (
        <FilterPending.Provider value={{ busy, submitted }}>
            <form {...props} action={action} method="get" onSubmit={apply} />
        </FilterPending.Provider>
    );
}

export function FilterSubmit({
    children,
    pendingLabel = "Searching…",
    className,
    operation = "search",
}: {
    children: ReactNode;
    pendingLabel?: string;
    operation?: string;
    className: string;
}) {
    const { busy, submitted } = useContext(FilterPending);
    return (
        <ActionButton
            type="submit"
            busy={busy && operation === submitted}
            disabled={busy}
            data-filter-submit={operation}
            pendingLabel={pendingLabel}
            className={className}
        >
            {children}
        </ActionButton>
    );
}
