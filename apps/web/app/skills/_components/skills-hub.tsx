"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type { SkillsDirectoryData } from "@contracts/skills";
import type { SkillRoleCard, SkillsGuildViewData } from "@contracts/skills-guild";
import { AppLink } from "../../../components/app-link";
import { VdIcon, type VdIconName } from "../../../components/icons";
import { ModelCommenter } from "../../../components/model-commenter";
import {
    MODEL_ACCEPT,
    PHOTO_ACCEPT,
    uploadStandardFile,
} from "../../../lib/media-upload";

type QuestionType = "number" | "rating" | "textarea" | "text" | "select";

interface SkillQuestion {
    id: string;
    label: string;
    prompt: string;
    type: QuestionType;
    required: boolean;
    placeholder?: string;
    help?: string;
    options?: string[];
    min?: number;
    max?: number;
    minLength?: number;
}

interface SkillQuestionnaire {
    version: number;
    skillKey: string;
    roleLabel: string;
    intro: string;
    practicalPrompt: string;
    practicalMode: "written" | "drawing";
    questions: SkillQuestion[];
}

interface SampleEntry {
    url: string;
    notes: string;
}

type DrawingLayerKey = "sketch" | "lineart" | "shading";

const DRAWING_LAYERS: { key: DrawingLayerKey; label: string; hint: string }[] = [
    { key: "sketch", label: "1. Sketch", hint: "Rough silhouette & proportions" },
    { key: "lineart", label: "2. Lineart", hint: "Clean contours & edges" },
    { key: "shading", label: "3. Shading", hint: "Light, shadow & values" },
];

const DRAWING_COLORS = ["#f8fafc", "#38bdf8", "#a855f7", "#f59e0b", "#ef4444", "#0f172a"];

function roleIconForKey(role: SkillRoleCard): VdIconName {
    const key = role.key.toLowerCase();
    const fam = role.family.key.toLowerCase();
    if (key.includes("model") || key.includes("rig") || key.includes("char")) return "model3d";
    if (key.includes("build") || key.includes("env") || key.includes("map")) return "cube";
    if (key.includes("ui") || key.includes("art") || key.includes("gfx") || key.includes("tex")) return "palette";
    if (key.includes("vfx") || key.includes("anim")) return "sparkles";
    if (key.includes("sound") || key.includes("music") || key.includes("audio")) return "mic";
    if (key.includes("scripter") || key.includes("prog") || key.includes("eng") || fam.includes("code") || fam.includes("eng")) return "code";
    if (fam.includes("design") || fam.includes("product")) return "compass";
    if (fam.includes("lead") || fam.includes("manage") || fam.includes("prod")) return "users";
    return "skills";
}

function statusPillClasses(statusLabel: string): string {
    switch (statusLabel) {
        case "Approved":
            return "border-emerald-500/35 bg-emerald-500/15 text-emerald-300";
        case "Pending Review":
            return "border-amber-500/35 bg-amber-500/15 text-amber-300";
        case "Denied":
            return "border-rose-500/35 bg-rose-500/15 text-rose-300";
        case "Setup Required":
            return "border-line-subtle bg-canvas-subtle text-ink-muted";
        default:
            return "border-sky-500/30 bg-sky-500/12 text-sky-300";
    }
}

function statusIcon(statusLabel: string): VdIconName | null {
    switch (statusLabel) {
        case "Approved":
            return "check";
        case "Pending Review":
            return "calendar";
        case "Denied":
            return "alert";
        default:
            return null;
    }
}

function isImageSample(url: string): boolean {
    if (!url) return false;
    const clean = url.split("?")[0]?.toLowerCase() ?? "";
    return (
        url.startsWith("/api/media/images") ||
        clean.endsWith(".png") ||
        clean.endsWith(".jpg") ||
        clean.endsWith(".jpeg") ||
        clean.endsWith(".webp") ||
        clean.endsWith(".gif")
    );
}

function isModelSample(url: string): boolean {
    if (!url) return false;
    const clean = url.split("?")[0]?.toLowerCase() ?? "";
    return (
        clean.endsWith(".glb") ||
        clean.endsWith(".gltf") ||
        clean.endsWith(".obj") ||
        clean.endsWith(".fbx") ||
        clean.endsWith(".stl") ||
        clean.endsWith(".ply")
    );
}

function PracticalDrawingPad({
    onChange,
}: {
    onChange: (dataUrl: string | null, usedLayers: DrawingLayerKey[]) => void;
}) {
    const sketchRef = useRef<HTMLCanvasElement>(null);
    const lineartRef = useRef<HTMLCanvasElement>(null);
    const shadingRef = useRef<HTMLCanvasElement>(null);
    const [activeLayer, setActiveLayer] = useState<DrawingLayerKey>("sketch");
    const [brushColor, setBrushColor] = useState("#f8fafc");
    const [brushSize, setBrushSize] = useState(4);
    const [usedLayers, setUsedLayers] = useState<Set<DrawingLayerKey>>(() => new Set());
    const drawingRef = useRef(false);
    const lastPosRef = useRef<{ x: number; y: number } | null>(null);

    const canvasFor = (key: DrawingLayerKey) => {
        if (key === "sketch") return sketchRef.current;
        if (key === "lineart") return lineartRef.current;
        return shadingRef.current;
    };

    const exportComposite = (nextUsed: Set<DrawingLayerKey>) => {
        const w = 640;
        const h = 340;
        const out = document.createElement("canvas");
        out.width = w;
        out.height = h;
        const ctx = out.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#11141a";
        ctx.fillRect(0, 0, w, h);
        for (const layer of DRAWING_LAYERS) {
            const src = canvasFor(layer.key);
            if (src) ctx.drawImage(src, 0, 0, w, h);
        }
        onChange(
            nextUsed.size > 0 ? out.toDataURL("image/webp", 0.85) : null,
            Array.from(nextUsed),
        );
    };

    const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
        const canvas = e.currentTarget;
        const rect = canvas.getBoundingClientRect();
        return {
            x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
            y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
        };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drawingRef.current = true;
        lastPosRef.current = getPoint(e);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!drawingRef.current) return;
        const canvas = canvasFor(activeLayer);
        const ctx = canvas?.getContext("2d");
        const prev = lastPosRef.current;
        if (!canvas || !ctx || !prev) return;
        const next = getPoint(e);
        ctx.strokeStyle = brushColor;
        ctx.lineWidth = brushSize;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.globalAlpha = activeLayer === "sketch" ? 0.55 : activeLayer === "shading" ? 0.45 : 1;
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(next.x, next.y);
        ctx.stroke();
        ctx.globalAlpha = 1;
        lastPosRef.current = next;

        if (!usedLayers.has(activeLayer)) {
            const nextUsed = new Set(usedLayers);
            nextUsed.add(activeLayer);
            setUsedLayers(nextUsed);
            exportComposite(nextUsed);
        }
    };

    const handlePointerUp = () => {
        if (!drawingRef.current) return;
        drawingRef.current = false;
        lastPosRef.current = null;
        exportComposite(usedLayers);
    };

    const clearLayer = (key: DrawingLayerKey) => {
        const canvas = canvasFor(key);
        const ctx = canvas?.getContext("2d");
        if (canvas && ctx) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
        const nextUsed = new Set(usedLayers);
        nextUsed.delete(key);
        setUsedLayers(nextUsed);
        exportComposite(nextUsed);
    };

    return (
        <div className="grid gap-3 rounded-2xl border border-line-subtle bg-canvas-subtle p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="grid gap-0.5">
                    <span className="text-sm font-semibold text-ink">
                        Practical Drawing Canvas (3 layers required)
                    </span>
                    <span className="text-xs text-ink-muted">
                        Draw across Sketch, Lineart, and Shading before submitting.
                    </span>
                </div>
                <button
                    type="button"
                    onClick={() => clearLayer(activeLayer)}
                    className="inline-flex min-h-8 items-center justify-center rounded-full border border-line-subtle bg-surface px-3 text-xs font-medium text-ink-muted hover:text-ink"
                >
                    Clear active layer
                </button>
            </div>

            <div className="flex flex-wrap gap-2">
                {DRAWING_LAYERS.map((layer) => {
                    const active = activeLayer === layer.key;
                    const done = usedLayers.has(layer.key);
                    return (
                        <button
                            key={layer.key}
                            type="button"
                            onClick={() => setActiveLayer(layer.key)}
                            className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
                                active
                                    ? "border-accent bg-accent/15 text-ink"
                                    : "border-line-subtle bg-surface text-ink-muted hover:text-ink"
                            }`}
                        >
                            <span>{layer.label}</span>
                            {done && (
                                <span className="text-emerald-400" aria-label="Completed layer">
                                    <VdIcon name="check" size={12} />
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    {DRAWING_COLORS.map((color) => (
                        <button
                            key={color}
                            type="button"
                            onClick={() => setBrushColor(color)}
                            aria-label={`Select color ${color}`}
                            className={`size-6 rounded-full border transition-transform ${
                                brushColor === color
                                    ? "scale-110 border-white ring-2 ring-accent/50"
                                    : "border-line-subtle"
                            }`}
                            style={{ backgroundColor: color }}
                        />
                    ))}
                </div>
                <div className="flex items-center gap-1.5">
                    {[2, 4, 8, 14].map((size) => (
                        <button
                            key={size}
                            type="button"
                            onClick={() => setBrushSize(size)}
                            className={`inline-flex h-7 min-w-8 items-center justify-center rounded-full border px-2 text-xs ${
                                brushSize === size
                                    ? "border-accent bg-accent/15 text-ink"
                                    : "border-line-subtle bg-surface text-ink-muted"
                            }`}
                        >
                            {size}px
                        </button>
                    ))}
                </div>
            </div>

            <div className="relative h-[240px] w-full overflow-hidden rounded-xl border border-line-subtle bg-[#11141a] touch-none sm:h-[280px]">
                <canvas
                    ref={sketchRef}
                    width={640}
                    height={340}
                    className={`absolute inset-0 h-full w-full ${
                        activeLayer === "sketch" ? "z-20 cursor-crosshair" : "pointer-events-none z-10"
                    }`}
                    onPointerDown={activeLayer === "sketch" ? handlePointerDown : undefined}
                    onPointerMove={activeLayer === "sketch" ? handlePointerMove : undefined}
                    onPointerUp={activeLayer === "sketch" ? handlePointerUp : undefined}
                    onPointerCancel={activeLayer === "sketch" ? handlePointerUp : undefined}
                />
                <canvas
                    ref={lineartRef}
                    width={640}
                    height={340}
                    className={`absolute inset-0 h-full w-full ${
                        activeLayer === "lineart" ? "z-20 cursor-crosshair" : "pointer-events-none z-10"
                    }`}
                    onPointerDown={activeLayer === "lineart" ? handlePointerDown : undefined}
                    onPointerMove={activeLayer === "lineart" ? handlePointerMove : undefined}
                    onPointerUp={activeLayer === "lineart" ? handlePointerUp : undefined}
                    onPointerCancel={activeLayer === "lineart" ? handlePointerUp : undefined}
                />
                <canvas
                    ref={shadingRef}
                    width={640}
                    height={340}
                    className={`absolute inset-0 h-full w-full ${
                        activeLayer === "shading" ? "z-20 cursor-crosshair" : "pointer-events-none z-10"
                    }`}
                    onPointerDown={activeLayer === "shading" ? handlePointerDown : undefined}
                    onPointerMove={activeLayer === "shading" ? handlePointerMove : undefined}
                    onPointerUp={activeLayer === "shading" ? handlePointerUp : undefined}
                    onPointerCancel={activeLayer === "shading" ? handlePointerUp : undefined}
                />
            </div>
        </div>
    );
}

function SkillApplyModal({
    role,
    guildId,
    category,
    questionnaire,
    admissionsConfig,
    onClose,
    onSubmitted,
}: {
    role: SkillRoleCard;
    guildId: string;
    category: string;
    questionnaire: SkillQuestionnaire | null;
    admissionsConfig: SkillsGuildViewData["admissionsConfig"];
    onClose: () => void;
    onSubmitted: (roleLabel: string) => void;
}) {
    const [mounted, setMounted] = useState(false);
    const [step, setStep] = useState<1 | 2>(1);
    const [answers, setAnswers] = useState<Record<string, string | number>>({});
    const [error, setError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const requiredSamples =
        role.key === "artist"
            ? 2
            : category === "coding"
              ? Number(admissionsConfig.codeExampleCount ?? 3)
              : category === "modeling"
                ? Number(admissionsConfig.modelExampleCount ?? 3)
                : Number(admissionsConfig.generalExampleCount ?? 2);

    const [samples, setSamples] = useState<SampleEntry[]>(() =>
        Array.from({ length: Math.max(1, requiredSamples) }, () => ({
            url: "",
            notes: "",
        })),
    );
    const [outputVideoUrl, setOutputVideoUrl] = useState("");
    const [outputNotes, setOutputNotes] = useState("");
    const [ensurers, setEnsurers] = useState("");
    const [roleNotes, setRoleNotes] = useState("");
    const [motivation, setMotivation] = useState("");
    const [uploadingIndex, setUploadingIndex] = useState<number | null>(null);
    const [practicalDrawing, setPracticalDrawing] = useState<string | null>(null);
    const [usedLayers, setUsedLayers] = useState<DrawingLayerKey[]>([]);

    useEffect(() => {
        setMounted(true);
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    const validateStepOne = (): boolean => {
        setError(null);
        const questions = questionnaire?.questions ?? [];
        for (const q of questions) {
            const raw = answers[q.id];
            if (q.type === "number" || q.type === "rating") {
                const num = Number(raw);
                if (raw === undefined || raw === "" || !Number.isFinite(num)) {
                    if (q.required) {
                        setError(`Answer "${q.label}" before continuing.`);
                        return false;
                    }
                    continue;
                }
                if (
                    (typeof q.min === "number" && num < q.min) ||
                    (typeof q.max === "number" && num > q.max)
                ) {
                    setError(`"${q.label}" must be between ${q.min} and ${q.max}.`);
                    return false;
                }
                continue;
            }
            const text = typeof raw === "string" ? raw.trim() : "";
            if (q.required && !text) {
                setError(`Answer "${q.label}" before continuing.`);
                return false;
            }
            if (q.minLength && text.length < q.minLength) {
                setError(
                    `"${q.label}" needs at least ${q.minLength} characters (${text.length}/${q.minLength}).`,
                );
                return false;
            }
        }
        return true;
    };

    const handleUpload = async (index: number, file: File | null) => {
        if (!file) return;
        setError(null);
        setUploadingIndex(index);
        try {
            const kind = category === "modeling" ? "model" : "image";
            const uploaded = await uploadStandardFile(file, kind);
            setSamples((prev) =>
                prev.map((item, idx) =>
                    idx === index
                        ? {
                              url: uploaded.url,
                              notes: item.notes || uploaded.originalName,
                          }
                        : item,
                ),
            );
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Could not upload file.",
            );
        } finally {
            setUploadingIndex(null);
        }
    };

    const handleSubmit = async () => {
        setError(null);
        const nonEmptySamples = samples
            .map((s) => ({ url: s.url.trim(), notes: s.notes.trim() }))
            .filter((s) => s.url.length > 0);

        if (nonEmptySamples.length < requiredSamples) {
            setError(
                `Provide at least ${requiredSamples} completed ${category === "modeling" ? "3D model" : category === "coding" ? "code" : "work"} sample(s).`,
            );
            return;
        }

        if (questionnaire?.practicalMode === "drawing") {
            if (!practicalDrawing || usedLayers.length < 3) {
                setError(
                    "Complete the practical drawing test using all three layers (Sketch, Lineart, Shading).",
                );
                return;
            }
        }

        if (category === "coding") {
            if (!outputVideoUrl.trim()) {
                setError("Provide a working video demo link for your coding sample.");
                return;
            }
            if (outputNotes.trim().length < 10) {
                setError("Explain the expected output in at least 10 characters.");
                return;
            }
            if (admissionsConfig.requireEnsurers !== false && ensurers.trim().length < 3) {
                setError("Provide at least one ensurer or client contact.");
                return;
            }
        } else if (roleNotes.trim().length < 6) {
            setError("Add a short note describing your samples (at least 6 characters).");
            return;
        }

        const applicationData: Record<string, unknown> = {
            questionnaireAnswers: answers,
        };
        if (practicalDrawing) {
            applicationData.practicalDrawing = practicalDrawing;
        }
        if (category === "coding") {
            applicationData.codeExamples = nonEmptySamples;
            applicationData.outputVideoUrl = outputVideoUrl.trim();
            applicationData.outputNotes = outputNotes.trim();
            applicationData.ensurers = ensurers.trim();
        } else if (category === "modeling") {
            applicationData.modelExamples = nonEmptySamples;
            applicationData.modelNotes = roleNotes.trim();
        } else {
            applicationData.workSamples = nonEmptySamples;
            applicationData.generalNotes = roleNotes.trim();
        }

        setSubmitting(true);
        try {
            const response = await fetch("/api/skills/apply", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    guildId,
                    skillKey: role.key,
                    motivation: motivation.trim(),
                    applicationData,
                }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.success) {
                setError(
                    payload?.error ??
                        "Could not submit your application. Check your entries and try again.",
                );
                return;
            }
            onSubmitted(role.label);
        } catch {
            setError("Network error while sending your application.");
        } finally {
            setSubmitting(false);
        }
    };

    if (!mounted) return null;

    const modalContent = (
        <div
            className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/75 p-3 backdrop-blur-sm sm:items-center sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="skill-apply-title"
            onClick={(e) => {
                if (e.target === e.currentTarget && !submitting) onClose();
            }}
        >
            <div className="my-auto grid w-full max-w-2xl gap-5 rounded-3xl border border-line-subtle bg-surface p-5 shadow-2xl sm:p-7">
                <div className="flex items-start justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3">
                        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-line-subtle bg-canvas-subtle text-accent-text">
                            <VdIcon name={roleIconForKey(role)} size={20} />
                        </span>
                        <div className="grid min-w-0 gap-0.5">
                            <span className="text-xs font-medium text-ink-muted">
                                {role.family.label} · Step {step} of 2
                            </span>
                            <h2
                                id="skill-apply-title"
                                className="truncate text-lg font-semibold text-ink sm:text-xl"
                            >
                                Apply for {role.label}
                            </h2>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={submitting}
                        aria-label="Close modal"
                        className="flex size-9 shrink-0 items-center justify-center rounded-full border border-line-subtle bg-canvas-subtle text-ink-muted transition-colors hover:text-ink"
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

                <div className="grid grid-cols-2 gap-2 rounded-full border border-line-subtle bg-canvas-subtle p-1">
                    <button
                        type="button"
                        onClick={() => setStep(1)}
                        className={`inline-flex min-h-9 items-center justify-center rounded-full px-3 text-xs font-semibold transition-colors ${
                            step === 1
                                ? "bg-surface text-ink shadow-sm"
                                : "text-ink-muted hover:text-ink"
                        }`}
                    >
                        1. Craft Questions
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            if (validateStepOne()) setStep(2);
                        }}
                        className={`inline-flex min-h-9 items-center justify-center rounded-full px-3 text-xs font-semibold transition-colors ${
                            step === 2
                                ? "bg-surface text-ink shadow-sm"
                                : "text-ink-muted hover:text-ink"
                        }`}
                    >
                        2. Samples & Proof
                    </button>
                </div>

                {error && (
                    <div
                        role="alert"
                        className="flex items-start gap-2.5 rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-sm text-rose-200"
                    >
                        <VdIcon name="alert" size={16} />
                        <span>{error}</span>
                    </div>
                )}

                {step === 1 ? (
                    <div className="grid gap-4">
                        {questionnaire?.intro && (
                            <p className="text-sm text-ink-muted">{questionnaire.intro}</p>
                        )}
                        {questionnaire?.practicalPrompt && (
                            <div className="grid gap-1 rounded-2xl border border-sky-500/25 bg-sky-500/10 p-4">
                                <span className="text-xs font-semibold uppercase tracking-wide text-sky-300">
                                    Practical brief
                                </span>
                                <p className="text-sm text-ink">
                                    {questionnaire.practicalPrompt}
                                </p>
                            </div>
                        )}

                        <div className="grid max-h-[52vh] gap-4 overflow-y-auto pr-1">
                            {(questionnaire?.questions ?? []).map((q) => {
                                const val = answers[q.id];
                                return (
                                    <div key={q.id} className="grid gap-1.5">
                                        <label
                                            htmlFor={`q-${q.id}`}
                                            className="flex flex-wrap items-baseline justify-between gap-2 text-sm font-medium text-ink"
                                        >
                                            <span>
                                                {q.label}
                                                {q.required && (
                                                    <span className="ml-1 text-accent-text">*</span>
                                                )}
                                            </span>
                                            {q.minLength && (
                                                <span className="text-xs text-ink-muted">
                                                    {typeof val === "string" ? val.trim().length : 0}/{q.minLength} min chars
                                                </span>
                                            )}
                                        </label>
                                        <p className="text-xs text-ink-muted">{q.prompt}</p>

                                        {q.type === "rating" ? (
                                            <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10">
                                                {Array.from(
                                                    { length: (q.max ?? 10) - (q.min ?? 1) + 1 },
                                                    (_, idx) => (q.min ?? 1) + idx,
                                                ).map((num) => {
                                                    const selected = Number(val) === num;
                                                    return (
                                                        <button
                                                            key={num}
                                                            type="button"
                                                            onClick={() =>
                                                                setAnswers((prev) => ({
                                                                    ...prev,
                                                                    [q.id]: num,
                                                                }))
                                                            }
                                                            className={`inline-flex min-h-9 items-center justify-center rounded-xl border text-xs font-semibold transition-colors ${
                                                                selected
                                                                    ? "border-accent bg-accent text-white"
                                                                    : "border-line-subtle bg-canvas-subtle text-ink-muted hover:text-ink"
                                                            }`}
                                                        >
                                                            {num}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        ) : q.type === "number" ? (
                                            <input
                                                id={`q-${q.id}`}
                                                type="number"
                                                min={q.min}
                                                max={q.max}
                                                value={val ?? ""}
                                                placeholder={q.placeholder}
                                                onChange={(e) =>
                                                    setAnswers((prev) => ({
                                                        ...prev,
                                                        [q.id]: e.target.value,
                                                    }))
                                                }
                                                className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-canvas-subtle px-3.5 text-sm text-ink outline-none focus:border-accent"
                                            />
                                        ) : q.type === "select" ? (
                                            <select
                                                id={`q-${q.id}`}
                                                value={typeof val === "string" ? val : ""}
                                                onChange={(e) =>
                                                    setAnswers((prev) => ({
                                                        ...prev,
                                                        [q.id]: e.target.value,
                                                    }))
                                                }
                                                className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-canvas-subtle px-3.5 text-sm text-ink outline-none focus:border-accent"
                                            >
                                                <option value="">Choose an option…</option>
                                                {(q.options ?? []).map((opt) => (
                                                    <option key={opt} value={opt}>
                                                        {opt}
                                                    </option>
                                                ))}
                                            </select>
                                        ) : q.type === "text" ? (
                                            <input
                                                id={`q-${q.id}`}
                                                type="text"
                                                value={typeof val === "string" ? val : ""}
                                                placeholder={q.placeholder}
                                                onChange={(e) =>
                                                    setAnswers((prev) => ({
                                                        ...prev,
                                                        [q.id]: e.target.value,
                                                    }))
                                                }
                                                className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-canvas-subtle px-3.5 text-sm text-ink outline-none focus:border-accent"
                                            />
                                        ) : (
                                            <textarea
                                                id={`q-${q.id}`}
                                                rows={3}
                                                value={typeof val === "string" ? val : ""}
                                                placeholder={q.placeholder}
                                                onChange={(e) =>
                                                    setAnswers((prev) => ({
                                                        ...prev,
                                                        [q.id]: e.target.value,
                                                    }))
                                                }
                                                className="rounded-xl border border-line-subtle bg-canvas-subtle p-3.5 text-sm text-ink outline-none focus:border-accent"
                                            />
                                        )}
                                        {q.help && (
                                            <span className="text-xs text-ink-muted">{q.help}</span>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                            <button
                                type="button"
                                onClick={onClose}
                                className="inline-flex min-h-(--vd-target) items-center justify-center rounded-full border border-line-subtle px-4 text-sm font-medium text-ink-muted hover:text-ink"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    if (validateStepOne()) setStep(2);
                                }}
                                className="vd-primary inline-flex min-h-(--vd-target) items-center justify-center rounded-full px-5 text-sm font-semibold"
                            >
                                Continue to samples
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="grid max-h-[65vh] gap-4 overflow-y-auto pr-1">
                        {questionnaire?.practicalMode === "drawing" && (
                            <PracticalDrawingPad
                                onChange={(dataUrl, layers) => {
                                    setPracticalDrawing(dataUrl);
                                    setUsedLayers(layers);
                                }}
                            />
                        )}

                        <div className="grid gap-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="grid gap-0.5">
                                    <span className="text-sm font-semibold text-ink">
                                        {category === "modeling"
                                            ? `3D Model Samples (${requiredSamples} required)`
                                            : category === "coding"
                                              ? `Code & System Samples (${requiredSamples} required)`
                                              : `Work Samples (${requiredSamples} required)`}
                                    </span>
                                    <span className="text-xs text-ink-muted">
                                        {category === "modeling"
                                            ? "Upload .glb/.obj/.fbx up to 10 MB free or paste a direct model link."
                                            : category === "coding"
                                              ? "Paste GitHub, Gist, Pastebin, GitLab, or Google Drive links."
                                              : "Upload photos up to 10 MB free or paste direct artwork / portfolio links."}
                                    </span>
                                </div>
                                {samples.length < 4 && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setSamples((prev) => [
                                                ...prev,
                                                { url: "", notes: "" },
                                            ])
                                        }
                                        className="inline-flex min-h-8 items-center justify-center gap-1 rounded-full border border-line-subtle bg-canvas-subtle px-3 text-xs font-medium text-ink hover:border-accent/50"
                                    >
                                        <VdIcon name="plus" size={12} />
                                        <span>Add slot</span>
                                    </button>
                                )}
                            </div>

                            {samples.map((sample, idx) => (
                                <div
                                    key={idx}
                                    className="grid gap-2.5 rounded-2xl border border-line-subtle bg-canvas-subtle p-3.5"
                                >
                                    <div className="flex flex-wrap items-center gap-2">
                                        <input
                                            type="url"
                                            value={sample.url}
                                            placeholder={
                                                category === "modeling"
                                                    ? "https://...model.glb or upload below"
                                                    : category === "coding"
                                                      ? "https://github.com/..."
                                                      : "https://cdn.discordapp.com/... or upload"
                                            }
                                            onChange={(e) => {
                                                const v = e.target.value;
                                                setSamples((prev) =>
                                                    prev.map((item, i) =>
                                                        i === idx ? { ...item, url: v } : item,
                                                    ),
                                                );
                                            }}
                                            className="min-h-(--vd-target) min-w-0 flex-1 rounded-xl border border-line-subtle bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                                        />
                                        {category !== "coding" && (
                                            <label className="inline-flex min-h-(--vd-target) cursor-pointer items-center justify-center gap-1.5 rounded-full border border-line-subtle bg-surface px-3.5 text-xs font-medium text-ink hover:border-accent/50">
                                                <VdIcon name="upload" size={14} />
                                                <span>
                                                    {uploadingIndex === idx
                                                        ? "Uploading…"
                                                        : category === "modeling"
                                                          ? "Upload 3D (<=10MB)"
                                                          : "Upload photo"}
                                                </span>
                                                <input
                                                    type="file"
                                                    accept={
                                                        category === "modeling"
                                                            ? MODEL_ACCEPT
                                                            : PHOTO_ACCEPT
                                                    }
                                                    disabled={uploadingIndex === idx}
                                                    className="sr-only"
                                                    onChange={(e) =>
                                                        handleUpload(
                                                            idx,
                                                            e.target.files?.[0] ?? null,
                                                        )
                                                    }
                                                />
                                            </label>
                                        )}
                                    </div>
                                    <input
                                        type="text"
                                        value={sample.notes}
                                        placeholder="What did you build or deliver here?"
                                        onChange={(e) => {
                                            const v = e.target.value;
                                            setSamples((prev) =>
                                                prev.map((item, i) =>
                                                    i === idx ? { ...item, notes: v } : item,
                                                ),
                                            );
                                        }}
                                        className="min-h-9 rounded-xl border border-line-subtle bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                                    />
                                    {category === "modeling" && isModelSample(sample.url) && (
                                        <div className="overflow-hidden rounded-xl border border-line-subtle bg-surface">
                                            <ModelCommenter
                                                modelUrl={sample.url}
                                                pins={[]}
                                                canComment={false}
                                                onAddPinComment={async () => {}}
                                            />
                                        </div>
                                    )}
                                    {category !== "modeling" && isImageSample(sample.url) && (
                                        <img
                                            src={sample.url}
                                            alt={sample.notes || `Sample ${idx + 1}`}
                                            className="max-h-40 w-full rounded-xl object-cover"
                                        />
                                    )}
                                </div>
                            ))}
                        </div>

                        {category === "coding" ? (
                            <div className="grid gap-3">
                                <div className="grid gap-1.5">
                                    <label className="text-sm font-medium text-ink">
                                        Working Video Demo Link <span className="text-accent-text">*</span>
                                    </label>
                                    <input
                                        type="url"
                                        value={outputVideoUrl}
                                        placeholder="https://youtube.com/... or https://streamable.com/..."
                                        onChange={(e) => setOutputVideoUrl(e.target.value)}
                                        className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-canvas-subtle px-3.5 text-sm text-ink outline-none focus:border-accent"
                                    />
                                </div>
                                <div className="grid gap-1.5">
                                    <label className="text-sm font-medium text-ink">
                                        Expected Output & Architecture Notes <span className="text-accent-text">*</span>
                                    </label>
                                    <textarea
                                        rows={2}
                                        value={outputNotes}
                                        placeholder="Explain what the video shows and how the system runs cleanly at scale…"
                                        onChange={(e) => setOutputNotes(e.target.value)}
                                        className="rounded-xl border border-line-subtle bg-canvas-subtle p-3.5 text-sm text-ink outline-none focus:border-accent"
                                    />
                                </div>
                                {admissionsConfig.requireEnsurers !== false && (
                                    <div className="grid gap-1.5">
                                        <label className="text-sm font-medium text-ink">
                                            Ensurer / Studio Reference <span className="text-accent-text">*</span>
                                        </label>
                                        <input
                                            type="text"
                                            value={ensurers}
                                            placeholder="Discord handle or studio lead who can vouch for your work"
                                            onChange={(e) => setEnsurers(e.target.value)}
                                            className="min-h-(--vd-target) rounded-xl border border-line-subtle bg-canvas-subtle px-3.5 text-sm text-ink outline-none focus:border-accent"
                                        />
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="grid gap-1.5">
                                <label className="text-sm font-medium text-ink">
                                    Sample Breakdown Notes <span className="text-accent-text">*</span>
                                </label>
                                <textarea
                                    rows={2}
                                    value={roleNotes}
                                    placeholder="Share tools used, polycount/budgets, or what reviewers should focus on…"
                                    onChange={(e) => setRoleNotes(e.target.value)}
                                    className="rounded-xl border border-line-subtle bg-canvas-subtle p-3.5 text-sm text-ink outline-none focus:border-accent"
                                />
                            </div>
                        )}

                        <div className="grid gap-1.5">
                            <label className="text-sm font-medium text-ink">
                                Closing Motivation Note (optional)
                            </label>
                            <textarea
                                rows={2}
                                value={motivation}
                                placeholder="Anything else reviewers should know before verifying your role?"
                                onChange={(e) => setMotivation(e.target.value)}
                                className="rounded-xl border border-line-subtle bg-canvas-subtle p-3.5 text-sm text-ink outline-none focus:border-accent"
                            />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                            <button
                                type="button"
                                onClick={() => setStep(1)}
                                disabled={submitting}
                                className="inline-flex min-h-(--vd-target) items-center justify-center rounded-full border border-line-subtle px-4 text-sm font-medium text-ink-muted hover:text-ink"
                            >
                                Back to questions
                            </button>
                            <button
                                type="button"
                                onClick={handleSubmit}
                                disabled={submitting}
                                className="vd-primary inline-flex min-h-(--vd-target) items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold disabled:opacity-60"
                            >
                                {submitting ? "Submitting…" : "Submit Application"}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );

    return createPortal(modalContent, document.body);
}

export function SkillsHub({
    data,
    servers,
    currentPath,
    activeServerName,
}: {
    data: SkillsGuildViewData;
    servers: SkillsDirectoryData["servers"];
    currentPath: string;
    activeServerName?: string;
}) {
    const router = useRouter();
    const [search, setSearch] = useState("");
    const [activeFamily, setActiveFamily] = useState<string>("all");
    const [activeRole, setActiveRole] = useState<SkillRoleCard | null>(null);
    const [banner, setBanner] = useState<string | null>(null);

    const families = useMemo(() => {
        const map = new Map<string, { key: string; label: string; count: number }>();
        for (const role of data.roles) {
            const existing = map.get(role.family.key);
            if (existing) {
                existing.count += 1;
            } else {
                map.set(role.family.key, {
                    key: role.family.key,
                    label: role.family.label,
                    count: 1,
                });
            }
        }
        return Array.from(map.values());
    }, [data.roles]);

    const counts = useMemo(() => {
        let approved = 0;
        let pending = 0;
        for (const r of data.roles) {
            if (r.statusLabel === "Approved") approved += 1;
            else if (r.statusLabel === "Pending Review") pending += 1;
        }
        return { approved, pending, total: data.roles.length };
    }, [data.roles]);

    const filteredRoles = useMemo(() => {
        const q = search.trim().toLowerCase();
        return data.roles.filter((role) => {
            if (activeFamily !== "all" && role.family.key !== activeFamily) return false;
            if (!q) return true;
            return (
                role.label.toLowerCase().includes(q) ||
                role.description.toLowerCase().includes(q) ||
                role.family.label.toLowerCase().includes(q)
            );
        });
    }, [data.roles, activeFamily, search]);

    const activeQuestionnaire = activeRole
        ? ((data.questionnaires[activeRole.key] as SkillQuestionnaire | undefined) ?? null)
        : null;

    return (
        <div className="grid gap-6">
            {banner && (
                <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/12 px-4 py-3 text-sm text-emerald-200"
                >
                    <div className="flex items-center gap-2">
                        <VdIcon name="check" size={16} />
                        <span>{banner}</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setBanner(null)}
                        className="text-xs font-medium text-emerald-200/80 hover:text-white"
                    >
                        Dismiss
                    </button>
                </div>
            )}

            {/* Stats + Server Switcher */}
            <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                <div className="grid grid-cols-3 gap-3">
                    <div className="vd-card grid gap-0.5 rounded-2xl p-4">
                        <span className="text-xs text-ink-muted">Verified</span>
                        <strong className="text-xl font-semibold text-emerald-300">
                            {counts.approved}
                        </strong>
                    </div>
                    <div className="vd-card grid gap-0.5 rounded-2xl p-4">
                        <span className="text-xs text-ink-muted">Pending</span>
                        <strong className="text-xl font-semibold text-amber-300">
                            {counts.pending}
                        </strong>
                    </div>
                    <div className="vd-card grid gap-0.5 rounded-2xl p-4">
                        <span className="text-xs text-ink-muted">Total roles</span>
                        <strong className="text-xl font-semibold text-ink">
                            {counts.total}
                        </strong>
                    </div>
                </div>

                {servers.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-medium text-ink-muted">
                            Hub:
                        </span>
                        {servers.map((server) => {
                            const isCurrent =
                                currentPath === server.href ||
                                (currentPath === "/skills" && server.isMainServer) ||
                                (activeServerName && server.name === activeServerName);
                            return (
                                <AppLink
                                    key={server.href}
                                    href={server.href}
                                    className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                                        isCurrent
                                            ? "border-accent bg-accent/15 text-ink"
                                            : "border-line-subtle bg-canvas-subtle text-ink-muted hover:text-ink"
                                    }`}
                                >
                                    <VdIcon name="skills" size={13} />
                                    <span>{server.name}</span>
                                </AppLink>
                            );
                        })}
                    </div>
                )}
            </section>

            {/* Search & Craft Family Filters */}
            <section className="grid gap-3">
                <div className="relative">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-muted">
                        <VdIcon name="search" size={16} />
                    </span>
                    <input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search roles by craft, engine discipline, or keyword…"
                        aria-label="Search skill roles"
                        className="min-h-(--vd-target) w-full rounded-full border border-line-subtle bg-surface pl-10 pr-4 text-sm text-ink outline-none transition-colors focus:border-accent"
                    />
                </div>

                <div
                    className="flex flex-wrap items-center gap-2"
                    role="tablist"
                    aria-label="Filter roles by discipline"
                >
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeFamily === "all"}
                        onClick={() => setActiveFamily("all")}
                        className={`inline-flex min-h-9 items-center justify-center rounded-full border px-3.5 text-xs font-medium transition-colors ${
                            activeFamily === "all"
                                ? "border-accent bg-accent text-white"
                                : "border-line-subtle bg-canvas-subtle text-ink-muted hover:text-ink"
                        }`}
                    >
                        All ({data.roles.length})
                    </button>
                    {families.map((fam) => {
                        const selected = activeFamily === fam.key;
                        return (
                            <button
                                key={fam.key}
                                type="button"
                                role="tab"
                                aria-selected={selected}
                                onClick={() => setActiveFamily(fam.key)}
                                className={`inline-flex min-h-9 items-center justify-center rounded-full border px-3.5 text-xs font-medium transition-colors ${
                                    selected
                                        ? "border-accent bg-accent text-white"
                                        : "border-line-subtle bg-canvas-subtle text-ink-muted hover:text-ink"
                                }`}
                            >
                                {fam.label} ({fam.count})
                            </button>
                        );
                    })}
                </div>
            </section>

            {/* Admissions Note */}
            {typeof data.admissionsConfig?.bulletin === "string" &&
                data.admissionsConfig.bulletin.trim().length > 0 && (
                    <div className="flex items-start gap-3 rounded-2xl border border-line-subtle bg-canvas-subtle px-4 py-3 text-xs leading-relaxed text-ink-muted">
                        <span className="mt-0.5 shrink-0 text-accent-text">
                            <VdIcon name="clipboard" size={15} />
                        </span>
                        <p className="whitespace-pre-line">
                            {data.admissionsConfig.bulletin.trim()}
                        </p>
                    </div>
                )}

            {/* Equal-Height Role Cards Grid */}
            {filteredRoles.length > 0 ? (
                <section
                    className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
                    aria-label="Available skill roles"
                >
                    {filteredRoles.map((role) => {
                        const icon = statusIcon(role.statusLabel);
                        return (
                            <article
                                key={role.key}
                                className="vd-card flex flex-col justify-between gap-4 rounded-2xl p-5"
                            >
                                <div className="grid gap-3">
                                    <div className="flex items-center justify-between gap-3">
                                        <div className="flex min-w-0 items-center gap-2.5">
                                            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line-subtle bg-canvas-subtle text-accent-text">
                                                <VdIcon
                                                    name={roleIconForKey(role)}
                                                    size={18}
                                                />
                                            </span>
                                            <span className="truncate text-xs font-medium text-ink-muted">
                                                {role.family.label}
                                            </span>
                                        </div>

                                        <span
                                            className={`inline-flex shrink-0 items-center justify-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${statusPillClasses(role.statusLabel)}`}
                                        >
                                            {icon && <VdIcon name={icon} size={12} />}
                                            <span>{role.statusLabel}</span>
                                        </span>
                                    </div>

                                    <div className="grid gap-1.5">
                                        <h3 className="text-base font-semibold text-ink">
                                            {role.label}
                                        </h3>
                                        <p className="text-sm leading-relaxed text-ink-muted">
                                            {role.description}
                                        </p>
                                    </div>
                                </div>

                                <div className="pt-1">
                                    {!data.signedIn && role.configured ? (
                                        <AppLink
                                            href={`/login?returnTo=${encodeURIComponent(currentPath)}`}
                                            className="inline-flex min-h-(--vd-target) w-full items-center justify-center gap-2 rounded-full border border-line-subtle bg-canvas-subtle px-4 text-sm font-semibold text-ink transition-colors hover:border-accent/50"
                                        >
                                            <span>Sign in to apply</span>
                                        </AppLink>
                                    ) : role.disabled ? (
                                        <button
                                            type="button"
                                            disabled
                                            className="inline-flex min-h-(--vd-target) w-full items-center justify-center gap-2 rounded-full border border-line-subtle bg-canvas-subtle px-4 text-sm font-medium text-ink-muted opacity-75"
                                        >
                                            <span>{role.buttonLabel}</span>
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => setActiveRole(role)}
                                            className="vd-primary inline-flex min-h-(--vd-target) w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold"
                                        >
                                            <span>{role.buttonLabel}</span>
                                        </button>
                                    )}
                                </div>
                            </article>
                        );
                    })}
                </section>
            ) : (
                <div className="vd-card grid justify-items-center gap-2 rounded-2xl p-8 text-center">
                    <VdIcon name="search" size={22} />
                    <h3 className="text-base font-semibold text-ink">
                        No matching skill roles
                    </h3>
                    <p className="text-sm text-ink-muted">
                        Clear your search or choose another craft filter to view all roles.
                    </p>
                </div>
            )}

            {activeRole && (
                <SkillApplyModal
                    role={activeRole}
                    guildId={data.guildId}
                    category={data.roleCategories[activeRole.key] ?? "general"}
                    questionnaire={activeQuestionnaire}
                    admissionsConfig={data.admissionsConfig}
                    onClose={() => setActiveRole(null)}
                    onSubmitted={(roleLabel) => {
                        setActiveRole(null);
                        setBanner(
                            `Application submitted for ${roleLabel}. Reviewers will update your status once verified.`,
                        );
                        router.refresh();
                    }}
                />
            )}
        </div>
    );
}
