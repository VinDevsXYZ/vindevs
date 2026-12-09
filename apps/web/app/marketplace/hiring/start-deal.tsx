"use client";

import { ActionButton } from "../../../components/action-button";

import { useRef, useState } from "react";

export function StartDeal({
    listingId,
    token,
}: {
    listingId: string;
    token: string;
}) {
    const busy = useRef(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    async function start() {
        if (busy.current) return;
        busy.current = true;
        setPending(true);
        setError("");
        try {
            const response = await fetch("/api/marketplace/apply", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": token,
                },
                body: JSON.stringify({ postId: listingId }),
            });
            const reply: { caseId?: string; error?: string } =
                await response.json();
            if (response.status === 401) {
                window.location.assign(
                    `/login/start?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`,
                );
                return;
            }
            if (!response.ok || !reply.caseId) {
                setError(
                    reply.error || "Couldn’t open the project. Try again.",
                );
                return;
            }
            window.location.assign(
                `/cases/${encodeURIComponent(reply.caseId)}`,
            );
        } catch {
            setError("Couldn’t reach VinDevs. Try again.");
        } finally {
            busy.current = false;
            setPending(false);
        }
    }

    return (
        <div className="grid gap-2">
            <ActionButton
                type="button"
                busy={pending}
                pendingLabel={"Opening project…"}
                onClick={start}
                className="vd-primary min-h-(--vd-target) w-fit px-4 text-sm font-semibold disabled:opacity-75"
            >
                Start a protected project
            </ActionButton>
            {error && (
                <p role="alert" className="text-sm text-(--vd-danger-text)">
                    {error}
                </p>
            )}
        </div>
    );
}
