"use client";

import { useState, type FormEvent } from "react";
import { ActionButton } from "../../../components/action-button";

type Point = { timestamp: string; value: number };
type Series = { metric: string; points: Point[]; percentage: boolean };

function readRows(text: string) {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let quoted = false;

    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if (char === '"') {
            if (quoted && text[index + 1] === '"') {
                field += '"';
                index += 1;
            } else quoted = !quoted;
        } else if (!quoted && char === ",") {
            row.push(field.trim());
            field = "";
        } else if (!quoted && (char === "\n" || char === "\r")) {
            row.push(field.trim());
            if (row.some(Boolean)) rows.push(row);
            row = [];
            field = "";
            if (char === "\r" && text[index + 1] === "\n") index += 1;
        } else {
            field += char;
        }
    }
    if (quoted) throw new Error("A CSV field has a missing closing quote.");
    row.push(field.trim());
    if (row.some(Boolean)) rows.push(row);
    return rows;
}

export function readMetricSeries(contents: string): Series {
    const [header, ...rows] = readRows(contents.replace(/^\uFEFF/, ""));
    if (!header || header.length !== 2 || !header[1] || !rows.length) {
        throw new Error(
            "Export one chart series with two columns: timestamp and value.",
        );
    }
    const points = new Map<string, Point>();
    const units = new Set<boolean>();
    for (const [index, row] of rows.entries()) {
        if (row.length !== 2)
            throw new Error(`Row ${index + 2} needs exactly two columns.`);
        const [stamp, raw] = row;
        // Roblox chart exports may use ISO strings or epoch timestamps. A
        // timezone-less ISO date-time is read as UTC, like the chart display.
        const localIso =
            /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(
                stamp,
            );
        const date = new Date(
            /^\d{10}$/.test(stamp)
                ? Number(stamp) * 1000
                : /^\d{13}$/.test(stamp)
                  ? Number(stamp)
                  : localIso
                    ? stamp.replace(" ", "T") + "Z"
                    : stamp,
        );
        if (!Number.isFinite(date.getTime()))
            throw new Error(`Row ${index + 2} needs a valid timestamp.`);
        // An empty value is a gap in coverage, not a zero.
        if (!raw) continue;
        const percentageValue = raw.endsWith("%");
        const number = raw.replace(/%$/, "").trim();
        if (
            !/^-?(?:\d+(?:\.\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?)$/.test(number)
        ) {
            throw new Error(`Row ${index + 2} needs a numeric value.`);
        }
        const value = Number(number.replace(/,/g, ""));
        if (!Number.isFinite(value))
            throw new Error(
                `Row ${index + 2} contains a value outside the supported range.`,
            );
        units.add(percentageValue);
        const timestamp = date.toISOString();
        if (points.has(timestamp))
            throw new Error(
                `Row ${index + 2} repeats a timestamp. Export one point per timestamp.`,
            );
        points.set(timestamp, { timestamp, value });
    }
    if (!points.size || units.size > 1)
        throw new Error(
            "Use one chart series with a consistent unit and at least one value.",
        );
    return {
        metric: header[1].slice(0, 100),
        points: [...points.values()].sort((a, b) =>
            a.timestamp.localeCompare(b.timestamp),
        ),
        percentage: units.has(true),
    };
}

const position = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
});
const values = new Intl.NumberFormat("en", { maximumFractionDigits: 4 });

export function ChartImport() {
    const [series, setSeries] = useState<Series | null>(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    async function read(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending) return;
        const file = new FormData(event.currentTarget).get("data");
        if (!(file instanceof File) || !file.size) return;
        setPending(true);
        setError("");
        try {
            if (file.size > 512_000)
                throw new Error("Choose a CSV smaller than 512 KB.");
            setSeries(readMetricSeries(await file.text()));
        } catch (cause) {
            setError(
                cause instanceof Error
                    ? cause.message
                    : "Couldn’t read the chart export.",
            );
        } finally {
            setPending(false);
        }
    }

    return (
        <details className="min-w-0 rounded-lg border border-line bg-surface p-4">
            <summary className="legal-contents-summary flex min-h-(--vd-target) cursor-pointer items-center justify-between gap-2 font-semibold">
                Import a LiveOps chart
            </summary>
            <form
                className="grid gap-3 pt-2"
                onSubmit={read}
                aria-label="Import LiveOps chart"
            >
                <p className="text-sm text-ink-muted">
                    Export a chart from Roblox Creator Dashboard. Pick a CSV
                    with one timestamp column and one metric. The file stays in
                    this tab.
                </p>
                <label className="grid gap-2 text-sm font-medium">
                    Analytics chart CSV
                    <input
                        name="data"
                        type="file"
                        accept=".csv,text/csv"
                        required
                        className="w-full min-w-0 text-sm file:mr-3 file:min-h-(--vd-target) file:rounded-md file:border file:border-control-line file:bg-canvas file:px-3 file:text-ink"
                    />
                </label>
                <ActionButton
                    type="submit"
                    busy={pending}
                    pendingLabel="Reading chart…"
                    className="legal-link min-h-(--vd-target) w-fit border border-control-line px-3 text-sm font-medium"
                >
                    Load chart
                </ActionButton>
                {error && (
                    <p role="alert" className="text-sm text-(--vd-danger-text)">
                        {error}
                    </p>
                )}
            </form>
            {series && (
                <section
                    className="mt-4 grid min-w-0 gap-2 border-t border-line pt-4"
                    aria-label="Imported chart"
                >
                    <h3 className="break-anywhere !text-lg">{series.metric}</h3>
                    <p role="status" className="text-sm text-ink-muted">
                        Showing the latest {Math.min(series.points.length, 7)}{" "}
                        of {series.points.length} imported readings. Times are
                        UTC.
                    </p>
                    <dl className="divide-y divide-line">
                        {series.points
                            .slice(-7)
                            .reverse()
                            .map(({ timestamp, value }) => (
                                <div
                                    key={timestamp}
                                    className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 py-2 text-sm"
                                >
                                    <dt>
                                        <time dateTime={timestamp}>
                                            {position.format(
                                                new Date(timestamp),
                                            )}
                                        </time>
                                    </dt>
                                    <dd className="font-semibold tabular-nums">
                                        {values.format(value)}
                                        {series.percentage ? "%" : ""}
                                    </dd>
                                </div>
                            ))}
                    </dl>
                </section>
            )}
        </details>
    );
}
