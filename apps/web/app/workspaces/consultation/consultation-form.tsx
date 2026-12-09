"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { GameProject } from "@contracts/game-projects";
import { ActionButton } from "../../../components/action-button";
import { AppLink } from "../../../components/app-link";
import { VdIcon, type VdIconName } from "../../../components/icons";

type FocusKey = "liveops" | "secops" | "monetization" | "other";

const FOCUS_OPTIONS: Array<{
    key: FocusKey;
    label: string;
    icon: VdIconName;
    detail: string;
}> = [
    {
        key: "liveops",
        label: "LiveOps",
        icon: "sparkles",
        detail: "Update cadence, events, retention loops, and player engagement.",
    },
    {
        key: "secops",
        label: "SecOps",
        icon: "shield",
        detail: "Exploit surface, remote validation, anti-cheat, and datastore safety.",
    },
    {
        key: "monetization",
        label: "Monetization",
        icon: "budget",
        detail: "Game passes, pricing tiers, onboarding conversion, and ARPPU.",
    },
    {
        key: "other",
        label: "Other",
        icon: "cpu",
        detail: "Architecture, studio workflow, performance profiling, or launch review.",
    },
];

export function ConsultationForm({
    projects,
    csrfToken,
}: {
    projects: GameProject[];
    csrfToken: string;
}) {
    const router = useRouter();
    const [focus, setFocus] = useState<FocusKey>("liveops");
    const [projectId, setProjectId] = useState(projects[0]?.id ?? "__new__");
    const [newProjectName, setNewProjectName] = useState("");
    const [nature, setNature] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            const response = await fetch("/api/workspaces/consultation", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": csrfToken,
                },
                body: JSON.stringify({
                    focus,
                    projectId: projectId === "__new__" ? "" : projectId,
                    projectName:
                        projectId === "__new__"
                            ? newProjectName.trim()
                            : undefined,
                    nature: nature.trim(),
                }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.ok || !payload?.projectId) {
                throw new Error(
                    payload?.error ?? "Could not book consultation. Try again.",
                );
            }
            router.push(
                `/workspaces/game-projects?project=${encodeURIComponent(payload.projectId)}`,
            );
            router.refresh();
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not book consultation.",
            );
            setBusy(false);
        }
    }

    return (
        <form onSubmit={submit} className="vd-card grid max-w-3xl gap-5 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-4">
                <div className="flex items-center gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-md border border-line-subtle bg-canvas-subtle">
                        <img
                            src="/vindevs-mark.svg"
                            alt=""
                            width={20}
                            height={20}
                        />
                    </span>
                    <div className="grid gap-0.5">
                        <strong className="text-base text-ink">
                            VinDevs Advisory Team
                        </strong>
                        <span className="text-xs text-ink-muted">
                            You are booking directly with VinDevs — we join your project once booked.
                        </span>
                    </div>
                </div>
                <span className="inline-flex h-7 items-center rounded-full border border-(--vd-success-border) bg-(--vd-success-surface) px-3 text-xs font-semibold text-(--vd-success-text)">
                    Direct booking
                </span>
            </div>

            <div className="grid gap-2">
                <span className="text-sm font-medium">
                    What is this consultation for?
                </span>
                <div className="grid gap-2.5 sm:grid-cols-2">
                    {FOCUS_OPTIONS.map((item) => {
                        const active = focus === item.key;
                        return (
                            <button
                                key={item.key}
                                type="button"
                                aria-pressed={active}
                                onClick={() => setFocus(item.key)}
                                className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition ${
                                    active
                                        ? "border-accent bg-accent-surface/35"
                                        : "border-line-subtle bg-canvas-subtle hover:border-line"
                                }`}
                            >
                                <span className="grid size-8 shrink-0 place-items-center rounded-md bg-surface text-accent-text">
                                    <VdIcon name={item.icon} size={16} />
                                </span>
                                <div className="grid gap-0.5">
                                    <strong className="text-sm text-ink">
                                        {item.label}
                                    </strong>
                                    <span className="text-xs text-ink-muted">
                                        {item.detail}
                                    </span>
                                </div>
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm font-medium">
                    <span>Which Game Project should we join?</span>
                    <select
                        value={projectId}
                        onChange={(e) => setProjectId(e.target.value)}
                        className="auth-field min-h-(--vd-target) px-3 text-sm"
                    >
                        {projects.map((proj) => (
                            <option key={proj.id} value={proj.id}>
                                {proj.name}
                            </option>
                        ))}
                        <option value="__new__">
                            + Create a new Game Project
                        </option>
                    </select>
                </label>

                {projectId === "__new__" && (
                    <label className="grid gap-1.5 text-sm font-medium">
                        <span>New project name</span>
                        <input
                            type="text"
                            required
                            maxLength={100}
                            value={newProjectName}
                            onChange={(e) => setNewProjectName(e.target.value)}
                            placeholder="e.g. Anime Arena RPG"
                            className="auth-field px-3 text-sm"
                        />
                    </label>
                )}
            </div>

            <label className="grid gap-1.5 text-sm font-medium">
                <span>Nature of the consultation</span>
                <textarea
                    required
                    rows={4}
                    maxLength={2000}
                    value={nature}
                    onChange={(e) => setNature(e.target.value)}
                    placeholder="Tell us what is happening with your game, which metrics or passes feel stuck, and what you want our team to inspect."
                    className="auth-field px-3 py-2 text-base"
                />
            </label>

            {error && (
                <p role="alert" className="text-sm text-(--vd-danger-text)">
                    {error}
                </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-4">
                <AppLink href="/workspaces/game-ops" className="vd-quiet-button">
                    Back to Game Ops
                </AppLink>
                <ActionButton
                    type="submit"
                    busy={busy}
                    pendingLabel="Booking…"
                    className="vd-primary min-h-(--vd-target) px-5 text-sm font-semibold"
                >
                    Book consultation &amp; add VinDevs to project
                </ActionButton>
            </div>
        </form>
    );
}
