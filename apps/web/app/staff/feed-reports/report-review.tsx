"use client";

import type { FeedReportView } from "@contracts/home";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionButton } from "../../../components/action-button";

const date = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: "UTC",
});
const control =
    "legal-link min-h-(--vd-target) w-fit border border-control-line px-3 text-sm";

export function ReportReview({
    report,
    csrfToken,
}: {
    report: FeedReportView;
    csrfToken: string;
}) {
    const router = useRouter();
    const [busy, setBusy] = useState<"dismiss" | "remove" | null>(null);
    const [error, setError] = useState("");

    async function review(decision: "dismiss" | "remove") {
        if (busy) return;
        setBusy(decision);
        setError("");
        try {
            const response = await fetch("/api/staff/feed-reports", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": csrfToken,
                },
                body: JSON.stringify({ id: report.id, decision }),
            });
            const result = await response.json().catch(() => null);
            if (!response.ok || !result?.ok) {
                throw new Error(
                    result?.error ?? "Couldn’t review this report. Try again.",
                );
            }
            router.refresh();
        } catch (cause) {
            setError(
                cause instanceof Error
                    ? cause.message
                    : "Couldn’t save the review.",
            );
            setBusy(null);
        }
    }

    return (
        <article className="grid min-w-0 gap-3 rounded-lg border border-line bg-surface p-4">
            <time
                className="text-sm text-ink-muted"
                dateTime={report.createdAt}
            >
                {date.format(new Date(report.createdAt))}
            </time>
            <dl className="grid gap-1 text-sm">
                <dt className="font-semibold">Reason for report</dt>
                <dd className="whitespace-pre-wrap break-anywhere">
                    {report.reason}
                </dd>
                <dt className="mt-2 font-semibold">Reported post</dt>
                <dd className="whitespace-pre-wrap break-anywhere">
                    {report.postBody}
                </dd>
            </dl>
            <div className="flex flex-wrap items-start gap-2">
                <ActionButton
                    className={control}
                    type="button"
                    busy={busy === "dismiss"}
                    disabled={busy !== null}
                    pendingLabel="Saving…"
                    onClick={() => void review("dismiss")}
                >
                    Keep post and close report
                </ActionButton>
                <details>
                    <summary
                        className={`${control} legal-contents-summary cursor-pointer content-center`}
                    >
                        Remove post
                    </summary>
                    <p className="my-2 text-sm text-ink-muted">
                        This hides the post and its replies from the feed.
                    </p>
                    <ActionButton
                        className={`${control} text-(--vd-danger-text)`}
                        type="button"
                        busy={busy === "remove"}
                        disabled={busy !== null}
                        pendingLabel="Removing…"
                        onClick={() => void review("remove")}
                    >
                        Confirm removal
                    </ActionButton>
                </details>
            </div>
            {error && (
                <p role="alert" className="text-sm text-(--vd-danger-text)">
                    {error}
                </p>
            )}
        </article>
    );
}
