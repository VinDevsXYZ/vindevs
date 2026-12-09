"use client";

import { useState, type FormEvent } from "react";
import { ActionButton } from "../../components/action-button";

export function ProfileEditor({
    initialHeadline,
    initialAbout,
    portfolioStatus,
}: {
    initialHeadline: string;
    initialAbout: string;
    portfolioStatus: string;
}) {
    const [headline, setHeadline] = useState(initialHeadline);
    const [about, setAbout] = useState(initialAbout);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState("");
    const [error, setError] = useState("");

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        setStatus("");
        try {
            const response = await fetch("/api/profile/identity", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ headline, about }),
            });
            const payload = await response.json();
            if (!response.ok || !payload?.success) {
                throw new Error(payload?.error ?? "Could not save your profile.");
            }
            setStatus("Profile saved.");
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not save your profile.",
            );
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="grid gap-4 lg:grid-cols-2">
            <form
                onSubmit={save}
                className="vd-card grid gap-3 p-4"
                aria-label="Edit your title and bio"
            >
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="!text-lg">Title and bio</h2>
                    <span className="text-xs text-ink-muted">
                        Shown on your feed card and profile
                    </span>
                </div>
                <label className="grid gap-1 text-sm font-medium">
                    Your title or role
                    <input
                        type="text"
                        value={headline}
                        maxLength={120}
                        onChange={(e) => setHeadline(e.target.value)}
                        placeholder="e.g. Lead Scripter, Game Founder, UI Designer"
                        className="auth-field min-h-(--vd-target) w-full px-3 text-base"
                    />
                </label>
                <label className="grid gap-1 text-sm font-medium">
                    About you
                    <textarea
                        rows={4}
                        value={about}
                        maxLength={2000}
                        onChange={(e) => setAbout(e.target.value)}
                        placeholder="Share what games, systems, or experiences you have shipped."
                        className="auth-field w-full px-3 py-2 text-base"
                    />
                </label>
                <div className="flex flex-wrap items-center gap-3">
                    <ActionButton
                        type="submit"
                        busy={busy}
                        pendingLabel="Saving…"
                        className="vd-primary min-h-(--vd-target) px-4 text-sm font-semibold"
                    >
                        Save title and bio
                    </ActionButton>
                    {status && (
                        <span role="status" className="text-sm text-(--vd-success-text)">
                            {status}
                        </span>
                    )}
                </div>
                {error && (
                    <p role="alert" className="text-sm text-(--vd-danger-text)">
                        {error}
                    </p>
                )}
            </form>

            <section
                className="vd-card grid content-start gap-3 p-4"
                aria-labelledby="profile-experiences"
            >
                <h2 id="profile-experiences" className="!text-lg">
                    Experiences and portfolios
                </h2>
                <p className="text-sm text-ink-muted">
                    {portfolioStatus
                        ? `Current portfolio status: ${portfolioStatus}.`
                        : "Publish your shipped Steam, Epic Games, Roblox, or indie studio work as a portfolio."}
                </p>
                <div className="flex flex-wrap gap-2">
                    <a
                        href="/portfolios/create"
                        className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                    >
                        Create or edit portfolio
                    </a>
                    <a href="/portfolios" className="vd-quiet-button">
                        Browse portfolios
                    </a>
                    <a href="/marketplace/create" className="vd-quiet-button">
                        Post a listing
                    </a>
                </div>
            </section>
        </div>
    );
}
