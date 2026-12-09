"use client";

import { useRef, useState, type FormEvent } from "react";
import type {
    ExperienceReading,
    PrivateGameReading,
} from "@contracts/game-operations";
import { securityChecks } from "@contracts/game-operations";
import type {
    GameProject,
    GameTaskObservation,
} from "@contracts/game-projects";
import { ActionButton } from "../../../components/action-button";
import { AppLink } from "../../../components/app-link";
import { SelectField } from "../../../components/select-field";
import { writeGameProject } from "../game-projects/project-editor";
import { priceFindings } from "./analysis";

export function ProjectFinding({
    own,
    peers,
    checkedAt,
    report,
    projects,
    selectedId,
    token,
}: {
    own: ExperienceReading;
    peers: ExperienceReading[];
    checkedAt: string;
    report: PrivateGameReading | null;
    projects: GameProject[];
    selectedId: string;
    token: string;
}) {
    const matching = projects.filter(
        (item) => !item.universeId || item.universeId === own.universeId,
    );
    const compare = priceFindings(own, peers)
        .map(({ title, detail }) => `${title}. ${detail}`)
        .join("\n")
        .slice(0, 1800);
    const base = { universeId: own.universeId, experience: own.name };
    const findings: GameTaskObservation[] = [
        {
            ...base,
            kind: "Price comparison",
            detail: compare,
            observedAt: checkedAt,
        },
        {
            ...base,
            kind: "LiveOps",
            detail: report?.nextDay
                ? `${report.nextDay.returned} of ${report.nextDay.newPlayers} eligible players returned the next day (${report.startDate} to ${report.endDate}).`
                : `Roblox public snapshot: ${own.playing ?? "unavailable"} playing now and ${own.visits ?? "unavailable"} lifetime visits.`,
            observedAt: report?.nextDay
                ? `${report.endDate}T00:00:00Z`
                : checkedAt,
        },
    ];
    if (report?.security) {
        const issues = Object.entries(securityChecks).flatMap(
            ([key, label]) => {
                const state =
                    report.security?.checks[key as keyof typeof securityChecks];
                return state === "needs-review" ||
                    !state ||
                    state === "unverified"
                    ? [label]
                    : [];
            },
        );
        findings.push({
            ...base,
            kind: "SecOps",
            detail: issues.length
                ? `Checks still needing review: ${issues.join("; ")}.`
                : "The imported security review recorded all four checks as passed.",
            observedAt: `${report.security.reviewedOn}T00:00:00Z`,
        });
    }

    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [savedTo, setSavedTo] = useState("");
    const running = useRef(false);
    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (running.current) return;
        const data = new FormData(event.currentTarget);
        const project = matching.find(({ id }) => id === data.get("project"));
        const source = findings.find(
            ({ kind }) => kind === data.get("finding"),
        );
        if (!project || !source) return;
        running.current = true;
        setBusy(true);
        setError("");
        setSavedTo("");
        try {
            await writeGameProject(
                `/api/workspaces/game-projects/${encodeURIComponent(project.id)}`,
                token,
                {
                    action: "create-task",
                    title: `Review ${source.kind.toLowerCase()} for ${own.name}`.slice(
                        0,
                        160,
                    ),
                    observation: source,
                    checks: "Record what you investigated and the evidence for the outcome.",
                },
            );
            setSavedTo(project.id);
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Couldn’t save the finding.",
            );
        } finally {
            running.current = false;
            setBusy(false);
        }
    }

    return (
        <details className="min-w-0 rounded-lg border border-line bg-surface p-4">
            <summary className="legal-contents-summary flex min-h-(--vd-target) cursor-pointer items-center justify-between font-semibold">
                Turn a finding into a task
            </summary>
            {matching.length ? (
                <form className="grid gap-3 pt-2" onSubmit={save}>
                    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                        <SelectField
                            name="project"
                            label="Game project"
                            value={selectedId}
                            options={matching.map(({ id, name }) => ({
                                value: id,
                                label: name,
                            }))}
                        />
                        <SelectField
                            name="finding"
                            label="Finding"
                            options={findings.map(({ kind }) => ({
                                value: kind,
                                label: kind,
                            }))}
                        />
                    </div>
                    <ActionButton
                        busy={busy}
                        pendingLabel="Saving task…"
                        type="submit"
                        className="legal-link min-h-(--vd-target) w-fit border border-control-line px-3 text-sm font-medium"
                    >
                        Save as task
                    </ActionButton>
                    {error && (
                        <p
                            role="alert"
                            className="text-sm text-(--vd-danger-text)"
                        >
                            {error}
                        </p>
                    )}
                    {savedTo && (
                        <p role="status" className="text-sm">
                            Task saved.{" "}
                            <AppLink
                                href={`/workspaces/game-projects?project=${encodeURIComponent(savedTo)}`}
                                className="underline underline-offset-4"
                            >
                                Open project
                            </AppLink>
                        </p>
                    )}
                </form>
            ) : (
                <p className="text-sm text-ink-muted">
                    <AppLink
                        href="/workspaces/game-projects"
                        className="underline underline-offset-4"
                    >
                        Create a matching game project
                    </AppLink>{" "}
                    to save this finding.
                </p>
            )}
        </details>
    );
}
