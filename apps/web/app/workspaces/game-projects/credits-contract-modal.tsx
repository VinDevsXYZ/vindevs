"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
    GameStudioEscrowContract,
    GameStudioEscrowTask,
    GameStudioHub,
    GameStudioMember,
} from "@contracts/game-projects";
import { FeedAvatar } from "../../../components/feed-avatar";
import { VdIcon } from "../../../components/icons";

const PRESET_CREDITS = [25, 50, 100, 250, 500] as const;

function makeDocRef(prefix: "VD-CTR" | "VD-INV") {
    const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
    return `${prefix}-${new Date().getFullYear()}-${rand}`;
}

function SignaturePad({
    label,
    value,
    onChange,
}: {
    label: string;
    value: string;
    onChange: (next: string) => void;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const drawingRef = useRef(false);
    const lastRef = useRef<{ x: number; y: number } | null>(null);
    const [mode, setMode] = useState<"draw" | "type">(
        value && !value.startsWith("data:image/") ? "type" : "draw",
    );

    const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const canvas = e.currentTarget;
        const rect = canvas.getBoundingClientRect();
        return {
            x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
            y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
        };
    };

    const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drawingRef.current = true;
        lastRef.current = getPoint(e);
    };

    const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!drawingRef.current) return;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        const prev = lastRef.current;
        if (!canvas || !ctx || !prev) return;
        const next = getPoint(e);
        ctx.strokeStyle = "#f8fafc";
        ctx.lineWidth = 2.4;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(next.x, next.y);
        ctx.stroke();
        lastRef.current = next;
    };

    const handleUp = () => {
        if (!drawingRef.current) return;
        drawingRef.current = false;
        lastRef.current = null;
        const canvas = canvasRef.current;
        if (canvas) {
            onChange(canvas.toDataURL("image/png"));
        }
    };

    const clearCanvas = () => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (canvas && ctx) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
        onChange("");
    };

    return (
        <div className="grid gap-2 rounded-2xl border border-line-subtle bg-canvas-subtle p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">{label}</span>
                <div className="flex items-center gap-1 rounded-full border border-line-subtle bg-surface p-0.5">
                    <button
                        type="button"
                        onClick={() => setMode("draw")}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                            mode === "draw"
                                ? "bg-accent text-white"
                                : "text-ink-muted hover:text-ink"
                        }`}
                    >
                        Draw
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setMode("type");
                            if (value.startsWith("data:image/")) onChange("");
                        }}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                            mode === "type"
                                ? "bg-accent text-white"
                                : "text-ink-muted hover:text-ink"
                        }`}
                    >
                        Type
                    </button>
                </div>
            </div>

            {mode === "draw" ? (
                <div className="grid gap-1.5">
                    <div className="relative h-24 w-full overflow-hidden rounded-xl border border-line-subtle bg-[#0d1117] touch-none">
                        <canvas
                            ref={canvasRef}
                            width={420}
                            height={120}
                            onPointerDown={handleDown}
                            onPointerMove={handleMove}
                            onPointerUp={handleUp}
                            onPointerCancel={handleUp}
                            className="h-full w-full cursor-crosshair"
                        />
                        {!value.startsWith("data:image/") && (
                            <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-ink-muted/70">
                                Draw signature here
                            </span>
                        )}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-ink-muted">
                        <span>
                            {value.startsWith("data:image/")
                                ? "Drawn signature captured"
                                : "Use mouse, trackpad, or touch"}
                        </span>
                        <button
                            type="button"
                            onClick={clearCanvas}
                            className="font-medium text-accent-text hover:underline"
                        >
                            Clear
                        </button>
                    </div>
                </div>
            ) : (
                <input
                    type="text"
                    maxLength={120}
                    value={value.startsWith("data:image/") ? "" : value}
                    onChange={(e) => onChange(e.target.value)}
                    placeholder="Type full legal signature"
                    className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-surface px-3.5 text-base italic text-ink outline-none focus:border-accent"
                />
            )}
        </div>
    );
}

export function ChargeCreditsModal({
    projectId,
    projectName,
    currentBalance,
    csrfToken,
    onClose,
}: {
    projectId: string;
    projectName: string;
    currentBalance: number;
    csrfToken: string;
    onClose: () => void;
}) {
    const [mounted, setMounted] = useState(false);
    const [amountUsd, setAmountUsd] = useState(100);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        setMounted(true);
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !busy) onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [busy, onClose]);

    async function startCheckout() {
        if (busy) return;
        const cleanAmount = Math.round(Number(amountUsd) || 0);
        if (cleanAmount < 10 || cleanAmount > 25_000) {
            setError("Enter a live charge amount between $10 and $25,000 USD.");
            return;
        }
        setBusy(true);
        setError("");
        try {
            const response = await fetch(
                "/api/workspaces/game-projects/credits-checkout",
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "x-csrf-token": csrfToken,
                    },
                    body: JSON.stringify({ projectId, amountUsd: cleanAmount }),
                },
            );
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.ok || !payload?.url) {
                throw new Error(
                    payload?.error ??
                        "Could not open live Stripe payment checkout.",
                );
            }
            window.location.assign(payload.url);
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Unable to start live checkout.",
            );
            setBusy(false);
        }
    }

    if (!mounted) return null;

    return createPortal(
        <div
            className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="charge-credits-title"
            onClick={(e) => {
                if (e.target === e.currentTarget && !busy) onClose();
            }}
        >
            <div className="grid w-full max-w-md gap-5 rounded-3xl border border-line-subtle bg-surface p-6 shadow-2xl">
                <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl border border-line-subtle bg-canvas-subtle text-accent-text">
                            <VdIcon name="budget" size={18} />
                        </span>
                        <div className="grid gap-0.5">
                            <h2
                                id="charge-credits-title"
                                className="text-lg font-semibold text-ink"
                            >
                                Charge VinDevs Credits
                            </h2>
                            <span className="text-xs text-ink-muted">
                                {projectName} · Balance $
                                {currentBalance.toLocaleString("en-US")}
                            </span>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={busy}
                        aria-label="Close modal"
                        className="flex size-9 shrink-0 items-center justify-center rounded-full border border-line-subtle bg-canvas-subtle text-ink-muted transition hover:text-ink"
                    >
                        <svg
                            width="15"
                            height="15"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                        >
                            <path d="M18 6 6 18M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <p className="text-sm leading-relaxed text-ink-muted">
                    VinDevs Credits require live Stripe payment. Once charged,
                    click <strong className="text-ink">+</strong> next to any
                    member on the right sidebar to allocate funds into their
                    pending balance.
                </p>

                <div className="grid gap-2">
                    <span className="text-xs font-medium text-ink-muted">
                        Choose top-up amount
                    </span>
                    <div className="grid grid-cols-5 gap-1.5">
                        {PRESET_CREDITS.map((preset) => (
                            <button
                                key={preset}
                                type="button"
                                onClick={() => setAmountUsd(preset)}
                                className={`inline-flex min-h-9 items-center justify-center rounded-full border text-xs font-semibold transition ${
                                    amountUsd === preset
                                        ? "border-accent bg-accent text-white"
                                        : "border-line-subtle bg-canvas-subtle text-ink-muted hover:text-ink"
                                }`}
                            >
                                ${preset}
                            </button>
                        ))}
                    </div>
                    <label className="mt-1 grid gap-1 text-xs font-medium text-ink-muted">
                        Custom USD ($10 – $25,000)
                        <input
                            type="number"
                            min={10}
                            max={25_000}
                            value={amountUsd}
                            onChange={(e) =>
                                setAmountUsd(Math.round(Number(e.target.value) || 0))
                            }
                            className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-canvas-subtle px-3.5 text-sm text-ink outline-none focus:border-accent"
                        />
                    </label>
                </div>

                {error && (
                    <div
                        role="alert"
                        className="flex items-start gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/12 px-3.5 py-2.5 text-xs leading-relaxed text-rose-200"
                    >
                        <VdIcon name="alert" size={15} />
                        <span>{error}</span>
                    </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={busy}
                        className="inline-flex min-h-(--vd-target) items-center justify-center rounded-full border border-line-subtle px-4 text-sm font-medium text-ink-muted hover:text-ink"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={startCheckout}
                        disabled={busy}
                        className="vd-primary inline-flex min-h-(--vd-target) items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-60"
                    >
                        {busy
                            ? "Opening Stripe…"
                            : `Pay $${(Number(amountUsd) || 0).toLocaleString("en-US")} via Stripe`}
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

export function AppointCreditsContractModal({
    projectId,
    projectName,
    clientDefaultName,
    hub,
    member,
    existingEscrow,
    csrfToken,
    url,
    onSavedHub,
    onRequestChargeCredits,
    onClose,
}: {
    projectId: string;
    projectName: string;
    clientDefaultName: string;
    hub: GameStudioHub;
    member?: GameStudioMember | null;
    existingEscrow?: GameStudioEscrowTask | null;
    csrfToken: string;
    url: string;
    onSavedHub: (nextHub: GameStudioHub, message: string) => void;
    onRequestChargeCredits: () => void;
    onClose: () => void;
}) {
    const [mounted, setMounted] = useState(false);
    const [activeEscrow, setActiveEscrow] = useState<GameStudioEscrowTask | null>(
        existingEscrow ?? null,
    );
    const [step, setStep] = useState<1 | 2>(existingEscrow ? 2 : 1);

    // Step 1 state
    const targetName =
        activeEscrow?.developerName || member?.name || "Team Contributor";
    const [taskTitle, setTaskTitle] = useState(
        existingEscrow?.taskTitle ?? "",
    );
    const [amountUsd, setAmountUsd] = useState(
        existingEscrow?.amountUsd ? String(existingEscrow.amountUsd) : "50",
    );
    const [scopeSummary, setScopeSummary] = useState(
        existingEscrow?.contract?.scopeSummary ?? "",
    );

    // Step 2 E-contract state
    const [clientLegalName, setClientLegalName] = useState(
        existingEscrow?.contract?.clientLegalName ?? clientDefaultName,
    );
    const [developerLegalName, setDeveloperLegalName] = useState(
        existingEscrow?.contract?.developerLegalName ?? targetName,
    );
    const [clientSignature, setClientSignature] = useState(
        existingEscrow?.contract?.clientSignature ?? "",
    );
    const [developerSignature, setDeveloperSignature] = useState(
        existingEscrow?.contract?.developerSignature ?? "",
    );
    const [adultsConfirmed, setAdultsConfirmed] = useState(
        Boolean(existingEscrow?.contract?.adultsConfirmed),
    );
    const [platformDisclaimerConfirmed, setPlatformDisclaimerConfirmed] =
        useState(Boolean(existingEscrow?.contract?.platformDisclaimerConfirmed));

    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    useEffect(() => {
        setMounted(true);
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !busy) onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [busy, onClose]);

    const pendingForMember = (hub.escrowTasks ?? [])
        .filter(
            (t) =>
                (t.status === "escrow" || t.status === "mod_review") &&
                (member?.id
                    ? t.memberId === member.id ||
                      t.developerName.toLowerCase() === member.name.toLowerCase()
                    : t.developerName.toLowerCase() === targetName.toLowerCase()),
        )
        .reduce((sum, t) => sum + (t.amountUsd || 0), 0);

    async function saveHubUpdate(nextHub: GameStudioHub, message: string) {
        setBusy(true);
        setError("");
        try {
            const response = await fetch(url, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": csrfToken,
                },
                body: JSON.stringify({
                    action: "update-studio-hub",
                    hub: nextHub,
                }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.ok) {
                throw new Error(
                    payload?.error ?? "Could not save credit allocation.",
                );
            }
            onSavedHub(nextHub, message);
            setNotice(message);
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : "Could not save changes.",
            );
            throw err;
        } finally {
            setBusy(false);
        }
    }

    async function handleAllocate() {
        const cleanTitle = taskTitle.trim();
        const cleanAmount = Math.max(0, Math.round(Number(amountUsd) || 0));
        const available = hub.creditsUsd ?? 0;

        if (!cleanTitle) {
            setError("Enter a milestone or task title for this payout.");
            return;
        }
        if (cleanAmount <= 0) {
            setError("Enter a valid credit amount in USD.");
            return;
        }
        if (cleanAmount > available) {
            setError(
                `Insufficient VinDevs Credits ($${available.toLocaleString("en-US")} available). Charge Credits first.`,
            );
            return;
        }

        const nowIso = new Date().toISOString();
        const contractDraft: GameStudioEscrowContract = {
            contractNumber: makeDocRef("VD-CTR"),
            invoiceNumber: makeDocRef("VD-INV"),
            clientLegalName: clientLegalName.trim() || clientDefaultName,
            developerLegalName: developerLegalName.trim() || targetName,
            scopeSummary:
                scopeSummary.trim() ||
                `Milestone "${cleanTitle}" on project ${projectName}. Funds remain in pending balance until both parties confirm completion.`,
            clientSignature: "",
            developerSignature: "",
            adultsConfirmed: false,
            platformDisclaimerConfirmed: false,
            signedAt: null,
        };

        const created: GameStudioEscrowTask = {
            id: crypto.randomUUID(),
            taskTitle: cleanTitle,
            developerName: targetName,
            ...(member?.id ? { memberId: member.id } : {}),
            amountUsd: cleanAmount,
            status: "escrow",
            founderApproved: false,
            developerApproved: false,
            createdAt: nowIso,
            contract: contractDraft,
        };

        const nextHub: GameStudioHub = {
            ...hub,
            creditsUsd: available - cleanAmount,
            escrowTasks: [...(hub.escrowTasks ?? []), created],
        };

        await saveHubUpdate(
            nextHub,
            `Appointed $${cleanAmount.toLocaleString("en-US")} into ${targetName}'s pending balance.`,
        );
        setActiveEscrow(created);
        setStep(2);
    }

    async function handleSignContract() {
        if (!activeEscrow) return;
        if (clientLegalName.trim().length < 2 || developerLegalName.trim().length < 2) {
            setError("Enter legal full names for both the Client and Contributor.");
            return;
        }
        if (!clientSignature.trim() || !developerSignature.trim()) {
            setError("Both parties must add their electronic signatures (draw or type).");
            return;
        }
        if (!adultsConfirmed) {
            setError(
                "Both parties must confirm they are legal adults or validly represented by a parent, guardian, or authorized representative.",
            );
            return;
        }
        if (!platformDisclaimerConfirmed) {
            setError(
                "Confirm the VinDevs XYZ LLC non-responsibility and zero asset ownership disclosure.",
            );
            return;
        }

        const updatedContract: GameStudioEscrowContract = {
            contractNumber:
                activeEscrow.contract?.contractNumber || makeDocRef("VD-CTR"),
            invoiceNumber:
                activeEscrow.contract?.invoiceNumber || makeDocRef("VD-INV"),
            clientLegalName: clientLegalName.trim(),
            developerLegalName: developerLegalName.trim(),
            scopeSummary:
                scopeSummary.trim() ||
                activeEscrow.contract?.scopeSummary ||
                activeEscrow.taskTitle,
            clientSignature: clientSignature.trim(),
            developerSignature: developerSignature.trim(),
            adultsConfirmed: true,
            platformDisclaimerConfirmed: true,
            signedAt: new Date().toISOString(),
        };

        const updatedTask: GameStudioEscrowTask = {
            ...activeEscrow,
            contract: updatedContract,
        };

        const nextHub: GameStudioHub = {
            ...hub,
            escrowTasks: (hub.escrowTasks ?? []).map((item) =>
                item.id === activeEscrow.id ? updatedTask : item,
            ),
        };

        await saveHubUpdate(
            nextHub,
            `E-Contract ${updatedContract.contractNumber} signed cleanly. Branded PDFs are ready to export.`,
        );
        setActiveEscrow(updatedTask);
    }

    if (!mounted) return null;

    const pdfQueryBase = activeEscrow
        ? `/api/workspaces/game-projects/document-pdf?projectId=${encodeURIComponent(projectId)}&escrowId=${encodeURIComponent(activeEscrow.id)}`
        : "";

    return createPortal(
        <div
            className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/75 p-3 backdrop-blur-sm sm:items-center sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="appoint-credits-title"
            onClick={(e) => {
                if (e.target === e.currentTarget && !busy) onClose();
            }}
        >
            <div className="my-auto grid w-full max-w-2xl gap-5 rounded-3xl border border-line-subtle bg-surface p-5 shadow-2xl sm:p-7">
                <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3">
                        <FeedAvatar name={targetName} size={40} />
                        <div className="grid min-w-0 gap-0.5">
                            <span className="text-xs font-medium text-ink-muted">
                                {member?.role || "Contributor"} · Pending balance $
                                {pendingForMember.toLocaleString("en-US")}
                            </span>
                            <h2
                                id="appoint-credits-title"
                                className="truncate text-lg font-semibold text-ink"
                            >
                                {activeEscrow
                                    ? `Deal & E-Contract · ${targetName}`
                                    : `Appoint Credits to ${targetName}`}
                            </h2>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={busy}
                        aria-label="Close modal"
                        className="flex size-9 shrink-0 items-center justify-center rounded-full border border-line-subtle bg-canvas-subtle text-ink-muted transition hover:text-ink"
                    >
                        <svg
                            width="15"
                            height="15"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                        >
                            <path d="M18 6 6 18M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                {/* Join-style stepper bar */}
                <div className="grid grid-cols-2 gap-2 rounded-full border border-line-subtle bg-canvas-subtle p-1">
                    <button
                        type="button"
                        disabled={Boolean(activeEscrow)}
                        onClick={() => setStep(1)}
                        className={`inline-flex min-h-9 items-center justify-center rounded-full px-3 text-xs font-semibold transition ${
                            step === 1
                                ? "bg-surface text-ink shadow-sm"
                                : "text-ink-muted"
                        }`}
                    >
                        1. Appoint Credits {activeEscrow ? "✓" : ""}
                    </button>
                    <button
                        type="button"
                        disabled={!activeEscrow}
                        onClick={() => activeEscrow && setStep(2)}
                        className={`inline-flex min-h-9 items-center justify-center rounded-full px-3 text-xs font-semibold transition ${
                            step === 2
                                ? "bg-surface text-ink shadow-sm"
                                : "text-ink-muted disabled:opacity-50"
                        }`}
                    >
                        2. E-Contract & Branded PDFs
                    </button>
                </div>

                {error && (
                    <div
                        role="alert"
                        className="flex items-start gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-xs leading-relaxed text-rose-200"
                    >
                        <VdIcon name="alert" size={15} />
                        <span>{error}</span>
                    </div>
                )}

                {notice && (
                    <div
                        role="status"
                        className="flex items-center gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/12 px-4 py-2.5 text-xs text-emerald-200"
                    >
                        <VdIcon name="check" size={15} />
                        <span>{notice}</span>
                    </div>
                )}

                {step === 1 ? (
                    <div className="grid gap-4">
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-subtle bg-canvas-subtle px-4 py-3">
                            <div className="grid gap-0.5">
                                <span className="text-xs text-ink-muted">
                                    Available VinDevs Credits
                                </span>
                                <strong className="text-lg font-semibold text-emerald-300 tabular-nums">
                                    ${(hub.creditsUsd ?? 0).toLocaleString("en-US")}
                                </strong>
                            </div>
                            <button
                                type="button"
                                onClick={onRequestChargeCredits}
                                className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full border border-accent/40 bg-accent/15 px-3.5 text-xs font-semibold text-accent-text hover:bg-accent/25"
                            >
                                <VdIcon name="plus" size={13} />
                                <span>Charge live credits</span>
                            </button>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-[1.4fr_0.8fr]">
                            <label className="grid gap-1 text-xs font-medium text-ink">
                                Milestone / Work Deliverable
                                <input
                                    type="text"
                                    maxLength={140}
                                    value={taskTitle}
                                    onChange={(e) => setTaskTitle(e.target.value)}
                                    placeholder="e.g. Combat inventory system v1"
                                    className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-canvas-subtle px-3.5 text-sm text-ink outline-none focus:border-accent"
                                />
                            </label>
                            <label className="grid gap-1 text-xs font-medium text-ink">
                                Appoint Amount ($ USD)
                                <input
                                    type="number"
                                    min={1}
                                    value={amountUsd}
                                    onChange={(e) => setAmountUsd(e.target.value)}
                                    className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-canvas-subtle px-3.5 text-sm text-ink outline-none focus:border-accent"
                                />
                            </label>
                        </div>

                        <label className="grid gap-1 text-xs font-medium text-ink">
                            Scope & Release Terms
                            <textarea
                                rows={3}
                                maxLength={1600}
                                value={scopeSummary}
                                onChange={(e) => setScopeSummary(e.target.value)}
                                placeholder="Describe what will be delivered before mutual completion approval releases this pending balance…"
                                className="rounded-xl border border-line-subtle bg-canvas-subtle p-3.5 text-sm text-ink outline-none focus:border-accent"
                            />
                        </label>

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                            <button
                                type="button"
                                onClick={onClose}
                                disabled={busy}
                                className="inline-flex min-h-(--vd-target) items-center justify-center rounded-full border border-line-subtle px-4 text-sm font-medium text-ink-muted hover:text-ink"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    void handleAllocate().catch(() => {});
                                }}
                                disabled={busy}
                                className="vd-primary inline-flex min-h-(--vd-target) items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-60"
                            >
                                {busy
                                    ? "Appointing…"
                                    : "Confirm & Move to Pending Balance"}
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="grid max-h-[68vh] gap-4 overflow-y-auto pr-1">
                        {activeEscrow && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line-subtle bg-canvas-subtle px-4 py-3 text-xs">
                                <div className="grid gap-0.5">
                                    <strong className="text-sm text-ink">
                                        {activeEscrow.taskTitle}
                                    </strong>
                                    <span className="text-ink-muted">
                                        Pending balance: $
                                        {activeEscrow.amountUsd.toLocaleString("en-US")}{" "}
                                        ·{" "}
                                        {activeEscrow.contract?.signedAt
                                            ? "Signed & Locked"
                                            : "Awaiting Signatures"}
                                    </span>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <a
                                        href={`${pdfQueryBase}&kind=contract`}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full border border-line-subtle bg-surface px-3.5 text-xs font-medium text-ink hover:border-accent/50"
                                    >
                                        <VdIcon name="external" size={13} />
                                        <span>Contract PDF</span>
                                    </a>
                                    <a
                                        href={`${pdfQueryBase}&kind=invoice`}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full border border-line-subtle bg-surface px-3.5 text-xs font-medium text-ink hover:border-accent/50"
                                    >
                                        <VdIcon name="external" size={13} />
                                        <span>Invoice PDF</span>
                                    </a>
                                </div>
                            </div>
                        )}

                        <div className="grid gap-3 sm:grid-cols-2">
                            <label className="grid gap-1 text-xs font-medium text-ink">
                                Client Full Legal Name
                                <input
                                    type="text"
                                    maxLength={120}
                                    value={clientLegalName}
                                    onChange={(e) =>
                                        setClientLegalName(e.target.value)
                                    }
                                    className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-canvas-subtle px-3.5 text-sm text-ink outline-none focus:border-accent"
                                />
                            </label>
                            <label className="grid gap-1 text-xs font-medium text-ink">
                                Contributor Full Legal Name
                                <input
                                    type="text"
                                    maxLength={120}
                                    value={developerLegalName}
                                    onChange={(e) =>
                                        setDeveloperLegalName(e.target.value)
                                    }
                                    className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-canvas-subtle px-3.5 text-sm text-ink outline-none focus:border-accent"
                                />
                            </label>
                        </div>

                        <label className="grid gap-1 text-xs font-medium text-ink">
                            Deliverables & Agreement Summary
                            <textarea
                                rows={2}
                                maxLength={1600}
                                value={scopeSummary}
                                onChange={(e) => setScopeSummary(e.target.value)}
                                className="rounded-xl border border-line-subtle bg-canvas-subtle p-3.5 text-sm text-ink outline-none focus:border-accent"
                            />
                        </label>

                        <div className="grid gap-3 sm:grid-cols-2">
                            <SignaturePad
                                label="Client Signature"
                                value={clientSignature}
                                onChange={setClientSignature}
                            />
                            <SignaturePad
                                label="Contributor Signature"
                                value={developerSignature}
                                onChange={setDeveloperSignature}
                            />
                        </div>

                        <div className="grid gap-2.5 rounded-2xl border border-line-subtle bg-canvas-subtle p-4 text-xs leading-relaxed text-ink">
                            <label className="flex cursor-pointer items-start gap-2.5">
                                <input
                                    type="checkbox"
                                    checked={adultsConfirmed}
                                    onChange={(e) =>
                                        setAdultsConfirmed(e.target.checked)
                                    }
                                    className="mt-0.5 size-4 accent-accent"
                                />
                                <span>
                                    We both confirm we are legal adults (18+) or
                                    are legally represented by an authorized
                                    parent, guardian, or business representative.
                                </span>
                            </label>
                            <label className="flex cursor-pointer items-start gap-2.5">
                                <input
                                    type="checkbox"
                                    checked={platformDisclaimerConfirmed}
                                    onChange={(e) =>
                                        setPlatformDisclaimerConfirmed(
                                            e.target.checked,
                                        )
                                    }
                                    className="mt-0.5 size-4 accent-accent"
                                />
                                <span>
                                    We acknowledge that{" "}
                                    <strong>VinDevs XYZ LLC</strong> (19901 Dover,
                                    The Green STE B, Delaware, USA) is not a party
                                    to this agreement, is not responsible for
                                    deliverables or disputes, and owns{" "}
                                    <strong>zero assets</strong> exchanged under
                                    this deal.
                                </span>
                            </label>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                            <button
                                type="button"
                                onClick={onClose}
                                disabled={busy}
                                className="inline-flex min-h-(--vd-target) items-center justify-center rounded-full border border-line-subtle px-4 text-sm font-medium text-ink-muted hover:text-ink"
                            >
                                Done
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    void handleSignContract().catch(() => {});
                                }}
                                disabled={busy}
                                className="vd-primary inline-flex min-h-(--vd-target) items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-60"
                            >
                                {busy ? "Signing…" : "Sign & Lock E-Contract"}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
}
