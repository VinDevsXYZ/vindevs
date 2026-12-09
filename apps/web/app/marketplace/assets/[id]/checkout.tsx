"use client";

import { ActionButton } from "../../../../components/action-button";

import { useRef, useState } from "react";

export function Checkout({ id, csrfToken }: { id: string; csrfToken: string }) {
    const running = useRef(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    async function start() {
        if (running.current) return;
        running.current = true;
        setPending(true);
        setError("");
        try {
            const response = await fetch("/api/marketplace/assets/purchase", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": csrfToken,
                },
                body: JSON.stringify({ items: [id] }),
            });
            const reply: { success?: boolean; url?: string; error?: string } =
                await response.json();
            if (!response.ok || !reply.success || !reply.url) {
                setError(reply.error || "Couldn’t open checkout. Try again.");
                return;
            }
            const url = new URL(reply.url);
            if (url.origin !== "https://checkout.stripe.com") {
                setError("Couldn’t open checkout. Try again.");
                return;
            }
            window.location.assign(url.href);
        } catch {
            setError("Couldn’t open checkout. Try again.");
        } finally {
            running.current = false;
            setPending(false);
        }
    }

    return (
        <div className="grid gap-2">
            <ActionButton
                type="button"
                busy={pending}
                pendingLabel={"Opening checkout…"}
                onClick={start}
                className="vd-primary min-h-(--vd-target) w-fit px-4 text-sm font-semibold disabled:opacity-75"
            >
                Continue to checkout
            </ActionButton>
            {error && (
                <p role="alert" className="text-sm text-(--vd-danger-text)">
                    {error}
                </p>
            )}
        </div>
    );
}
