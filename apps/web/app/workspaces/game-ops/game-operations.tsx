"use client";

import type { GameOperationsView } from "@contracts/game-projects";
import { AppLink } from "../../../components/app-link";
import { SelectField } from "../../../components/select-field";
import { ProjectFinding } from "./project-finding";

import { useRef, useState, type FormEvent } from "react";
import {
    gameImportLimits,
    type ExperienceReading,
    type GameOperationsReading,
    type PrivateGameReading,
} from "@contracts/game-operations";
import { ChartImport } from "./chart-import";
import { ActionButton } from "../../../components/action-button";
import { makePrivateTemplate, parsePrivateReading } from "./analysis";
import { Monetization, PrivateMetrics, PublicActivity } from "./metrics";

const field =
    "auth-field min-h-(--vd-target) w-full min-w-0 border border-control-line bg-canvas px-3 text-base";
const ghost =
    "legal-link inline-flex min-h-(--vd-target) w-fit items-center border border-control-line px-3 text-sm font-medium";
type GameDraft = { id: number; experience: string };

function ReadingImport({
    game,
    onRead,
}: {
    game: ExperienceReading;
    onRead: (report: PrivateGameReading) => void;
}) {
    const [error, setError] = useState("");
    const [imported, setImported] = useState(false);
    const [pending, setPending] = useState(false);
    const text = useRef<HTMLTextAreaElement>(null);

    async function read(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending) return;
        const fields = new FormData(event.currentTarget);
        const file = fields.get("reportFile");
        const pasted = String(fields.get("report") ?? "").trim();
        setPending(true);
        setError("");
        setImported(false);
        try {
            if (pasted && file instanceof File && file.size)
                throw new Error("Choose one report: a file or pasted JSON.");
            if (file instanceof File && file.size > 100_000)
                throw new Error("Choose a game report smaller than 100 KB.");
            const input =
                pasted ||
                (file instanceof File && file.size ? await file.text() : "");
            if (!input.trim())
                throw new Error("Choose a report file or paste the JSON.");
            onRead(parsePrivateReading(input, game.universeId));
            setImported(true);
        } catch (cause) {
            setError(
                cause instanceof Error
                    ? cause.message
                    : "Couldn’t read that file.",
            );
        } finally {
            setPending(false);
        }
    }

    return (
        <details className="min-w-0 rounded-lg border border-line bg-surface p-4">
            <summary className="legal-contents-summary flex min-h-(--vd-target) cursor-pointer items-center justify-between gap-2 font-semibold">
                Import your own readings
            </summary>
            <form
                onSubmit={read}
                className="grid gap-3 pt-2"
                aria-label="Import your own readings"
            >
                <p className="text-sm text-ink-muted">
                    Use the template for your Creator Dashboard totals,
                    first-session and purchase counts, or security review. Use
                    the same dates and players within each set of counts. The
                    file is read in this tab.
                </p>
                <label className="grid min-w-0 gap-2 text-sm font-medium">
                    JSON report file
                    <input
                        name="reportFile"
                        type="file"
                        accept=".json,application/json"
                        className="w-full min-w-0 text-sm file:mr-3 file:min-h-(--vd-target) file:rounded-md file:border file:border-control-line file:bg-canvas file:px-3 file:text-ink"
                    />
                </label>
                <label className="grid min-w-0 gap-2 text-sm font-medium">
                    Or paste report JSON
                    <textarea
                        ref={text}
                        name="report"
                        rows={4}
                        maxLength={100_000}
                        className={field + " py-2 font-mono"}
                    />
                </label>
                <details className="grid gap-2 text-sm text-ink-muted">
                    <summary className="flex min-h-(--vd-target) cursor-pointer items-center font-medium text-ink">
                        Report fields and examples
                    </summary>
                    <ul className="list-disc space-y-2 pl-4">
                        <li>
                            Use dates like <code>2026-11-01</code>. Replace{" "}
                            <code>null</code> with a count or leave it for a
                            reading you don’t have.
                        </li>
                        <li>
                            <code className="break-anywhere">
                                "nextDay": {"{"}"newPlayers": 200, "returned":
                                51{"}"}
                            </code>{" "}
                            uses players who had a full next day to return.
                        </li>
                        <li>
                            <code className="break-anywhere">
                                "firstSession": {"{"}"joined": 200,
                                "firstAction": 120, "firstReward": 70{"}"}
                            </code>{" "}
                            uses the same first-time players across all three
                            steps.
                        </li>
                        <li>
                            <code className="break-anywhere">
                                "passFunnel": [{"{"}"passId": "12345", "shown":
                                200, "prompted": 40, "purchased": 8{"}"}]
                            </code>{" "}
                            uses distinct players at each step.
                        </li>
                        <li>
                            For a security check use <code>pass</code>,{" "}
                            <code>needs-review</code>, or{" "}
                            <code>unverified</code>.
                        </li>
                    </ul>
                </details>
                <div className="flex flex-wrap gap-2">
                    <ActionButton
                        type="submit"
                        busy={pending}
                        pendingLabel="Reading report…"
                        className={ghost}
                    >
                        Load report
                    </ActionButton>
                    <button
                        type="button"
                        className={ghost}
                        onClick={() => {
                            const area = text.current;
                            if (!area) return;
                            if (!area.value.trim())
                                area.value = makePrivateTemplate(
                                    game.universeId,
                                );
                            area.focus();
                        }}
                    >
                        Insert report template
                    </button>
                </div>
                {error && (
                    <p role="alert" className="text-sm text-(--vd-danger-text)">
                        {error}
                    </p>
                )}
                {imported && (
                    <p role="status" className="text-sm text-ink-muted">
                        Report loaded. Your readings appear below.
                    </p>
                )}
            </form>
        </details>
    );
}

export function GameOperations({
    csrfToken,
    projects,
    selectedId,
    initialGames,
    initialSnapshot,
}: GameOperationsView) {
    const nextId = useRef(Math.max(initialGames.length, 1));
    const running = useRef(false);
    const [drafts, setDrafts] = useState<GameDraft[]>(() =>
        initialGames.length
            ? initialGames.map(({ experience }, id) => ({ id, experience }))
            : [{ id: 0, experience: "" }],
    );
    const [snapshot, setSnapshot] = useState<GameOperationsReading | null>(
        initialSnapshot?.reading ?? null,
    );
    const [report, setReport] = useState<PrivateGameReading | null>(null);
    const [error, setError] = useState("");
    const [pending, setPending] = useState(false);
    const [saved, setSaved] = useState(false);
    const change = (id: number, patch: Partial<GameDraft>) => {
        setDrafts((entries) =>
            entries.map((entry) =>
                entry.id === id ? { ...entry, ...patch } : entry,
            ),
        );
    };

    async function importGames(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (running.current) return;
        const games = drafts.map(({ experience }) => ({
            experience: experience.trim(),
        }));
        const projectId = new FormData(event.currentTarget).get("saveProject");
        running.current = true;
        setSaved(false);
        setPending(true);
        setError("");
        try {
            const response = await fetch("/api/workspaces/game-ops", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": csrfToken,
                },
                body: JSON.stringify({ games, projectId }),
            });
            const payload: GameOperationsReading | { error: string } =
                await response.json();
            if (!response.ok || "error" in payload) {
                setError(
                    "error" in payload
                        ? payload.error
                        : "Couldn’t import these games. Try again.",
                );
                return;
            }
            const main = payload.games[0];
            setReport((previous) =>
                previous &&
                main &&
                "universeId" in main &&
                previous.universeId === main.universeId
                    ? previous
                    : null,
            );
            setSnapshot(payload);
            setSaved(Boolean(projectId));
        } catch {
            setError(
                "Couldn’t load the game readings. Check your connection and try again.",
            );
        } finally {
            running.current = false;
            setPending(false);
        }
    }

    const main = snapshot?.games[0];
    const own = main && "universeId" in main ? main : null;
    const found =
        snapshot?.games.filter(
            (game): game is ExperienceReading => "universeId" in game,
        ) ?? [];
    const games = found.filter(
        (game, index) =>
            found.findIndex((item) => item.universeId === game.universeId) ===
            index,
    );
    const failures =
        snapshot?.games.flatMap((game, index) =>
            "error" in game
                ? [
                      {
                          ...game,
                          label:
                              index === 0 ? "Your game" : `Comparison ${index}`,
                          index,
                      },
                  ]
                : [],
        ) ?? [];

    return (
        <div className="grid min-w-0 gap-6">
            <form
                onSubmit={importGames}
                aria-label="Import Roblox games"
                className="min-w-0"
            >
                <fieldset
                    disabled={pending}
                    className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border border-line bg-surface p-4"
                >
                    <div className="grid gap-1">
                        <h2>Import Roblox games</h2>
                        <p className="text-sm text-ink-muted">
                            Paste your Roblox game link, then add games with a
                            similar audience. Every pass each game sells, and
                            what it charges, is read for you.
                        </p>
                    </div>
                    {drafts.map(({ id, experience }, index) => {
                        const label =
                            index === 0 ? "Your game" : `Comparison ${index}`;
                        return (
                            <div
                                key={id}
                                className="grid min-w-0 gap-2 border-t border-line pt-3"
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="!text-base">{label}</h3>
                                    {index > 0 && (
                                        <button
                                            type="button"
                                            className="legal-link min-h-(--vd-target) px-2 text-sm"
                                            aria-label={`Remove ${label.toLowerCase()}`}
                                            onClick={() =>
                                                setDrafts((entries) =>
                                                    entries.filter(
                                                        (entry) =>
                                                            entry.id !== id,
                                                    ),
                                                )
                                            }
                                        >
                                            Remove
                                        </button>
                                    )}
                                </div>
                                <div className="grid min-w-0 gap-3">
                                    <label className="grid min-w-0 gap-2 text-sm font-medium">
                                        {label} link or place ID
                                        <input
                                            name={`experience-${id}`}
                                            type="text"
                                            required
                                            className={field}
                                            placeholder="roblox.com/games/…"
                                            maxLength={
                                                gameImportLimits.referenceLength
                                            }
                                            value={experience}
                                            onChange={(event) =>
                                                change(id, {
                                                    experience:
                                                        event.target.value,
                                                })
                                            }
                                        />
                                    </label>
                                </div>
                            </div>
                        );
                    })}
                    {projects.length > 0 && (
                        <SelectField
                            name="saveProject"
                            label="Save this comparison to a game project"
                            options={[
                                { value: "", label: "View only" },
                                ...projects.map(({ id, name }) => ({
                                    value: id,
                                    label: name,
                                })),
                            ]}
                            value={selectedId}
                        />
                    )}
                    <div className="flex flex-wrap gap-2">
                        <ActionButton
                            type="submit"
                            busy={pending}
                            pendingLabel="Reading Roblox…"
                            className="vd-primary min-h-(--vd-target) px-4 text-sm font-semibold"
                        >
                            Import games
                        </ActionButton>
                        {drafts.length <= gameImportLimits.peers && (
                            <button
                                type="button"
                                className={ghost}
                                onClick={() => {
                                    const id = nextId.current++;
                                    setDrafts((entries) => [
                                        ...entries,
                                        { id, experience: "" },
                                    ]);
                                }}
                            >
                                Add a comparison game
                            </button>
                        )}
                    </div>
                </fieldset>
            </form>
            <div className="sr-only" role="status">
                {pending
                    ? "Reading Roblox…"
                    : snapshot
                      ? `${games.length} games imported.`
                      : ""}
            </div>
            {error && (
                <p
                    role="alert"
                    className="rounded-lg border border-line bg-surface p-4 text-(--vd-danger-text)"
                >
                    {error}
                </p>
            )}
            {saved && (
                <p role="status" className="text-sm text-ink-muted">
                    Comparison saved to the project history.
                </p>
            )}
            {found.length > games.length && (
                <p className="text-sm text-ink-muted">
                    The same Roblox experience was entered more than once. It
                    appears once in the comparison.
                </p>
            )}
            {failures.length > 0 && (
                <ul
                    className="grid gap-2 rounded-lg border border-line bg-surface p-4"
                    aria-label="Imports that need attention"
                >
                    {failures.map(({ index, label, error: message }) => (
                        <li key={index} className="text-sm">
                            <strong>{label}</strong> - {message}
                        </li>
                    ))}
                </ul>
            )}
            {snapshot && games.length > 0 && (
                <div
                    key={snapshot.checkedAt}
                    className="vd-pane-enter grid min-w-0 grid-cols-1 gap-6"
                >
                    <PublicActivity
                        games={games}
                        checkedAt={snapshot.checkedAt}
                        ownUniverseId={own?.universeId}
                    />
                    {own && (
                        <Monetization
                            games={[
                                own,
                                ...games.filter(
                                    (game) =>
                                        game.universeId !== own.universeId,
                                ),
                            ]}
                        />
                    )}
                </div>
            )}
            {own && snapshot && (
                <>
                    <ProjectFinding
                        own={own}
                        peers={games.filter(
                            (game) => game.universeId !== own.universeId,
                        )}
                        checkedAt={snapshot.checkedAt}
                        report={report}
                        projects={projects}
                        selectedId={selectedId}
                        token={csrfToken}
                    />
                    <ChartImport key={own.universeId + "-chart"} />
                    <ReadingImport
                        key={own.universeId}
                        game={own}
                        onRead={setReport}
                    />
                    <PrivateMetrics
                        game={own}
                        report={
                            report?.universeId === own.universeId
                                ? report
                                : null
                        }
                    />
                </>
            )}
            <section
                aria-labelledby="consultation-heading"
                className="vd-card grid gap-3 p-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
            >
                <div className="grid gap-1">
                    <h2 id="consultation-heading" className="!text-lg">
                        Game Performance & Monetization Consultation
                    </h2>
                    <p className="text-sm text-ink-muted">
                        Need help understanding why retention, onboarding, or
                        game pass revenue is lagging? Book a paid 1-on-1 studio
                        audit covering your funnel, competitor benchmarks,
                        pricing tiers, and LiveOps roadmap.
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <AppLink
                        href="/workspaces/consultation"
                        className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                    >
                        Book consultation
                    </AppLink>
                    <a
                        href="/workspaces/game-projects"
                        className="vd-quiet-button"
                    >
                        Open Studio Hub
                    </a>
                </div>
            </section>
        </div>
    );
}
