"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { FeedReplyView } from "@contracts/home";
import { VdIcon } from "./icons";

export type ModelPin = {
    id: string;
    x: number;
    y: number;
    author: string;
    text: string;
};

const PIN_PATTERN = /^\[3D Pin (\d{1,3})%,(\d{1,3})%\]\s*(.+)$/s;

export function parseSingleModelPin(
    body: string,
): { x: number; y: number; text: string } | null {
    const match = body.match(PIN_PATTERN);
    if (!match) return null;
    return {
        x: Math.max(4, Math.min(96, Number(match[1]))),
        y: Math.max(4, Math.min(96, Number(match[2]))),
        text: match[3]?.trim() || "",
    };
}

export function parseModelPins(replies: FeedReplyView[]): ModelPin[] {
    const pins: ModelPin[] = [];
    for (const reply of replies) {
        const parsed = parseSingleModelPin(reply.body);
        if (!parsed) continue;
        pins.push({
            id: reply.id,
            x: parsed.x,
            y: parsed.y,
            author: reply.author.name,
            text: parsed.text,
        });
    }
    return pins;
}

export function ModelCommenter({
    modelUrl,
    pins,
    canComment,
    onAddPinComment,
    focusedPinId,
    onClearFocus,
    transparent = false,
}: {
    modelUrl: string;
    pins: ModelPin[];
    canComment: boolean;
    onAddPinComment: (formattedBody: string) => Promise<void>;
    focusedPinId?: string | null;
    onClearFocus?: () => void;
    transparent?: boolean;
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const rotRef = useRef({ rx: 0.35, ry: 0.5 });
    const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
    const [zoom, setZoom] = useState(1);
    const [draftPin, setDraftPin] = useState<{ x: number; y: number } | null>(null);
    const [comment, setComment] = useState("");
    const [busy, setBusy] = useState(false);
    const [activePin, setActivePin] = useState<string | null>(null);
    const [showAllPins, setShowAllPins] = useState(false);

    const visiblePins = useMemo(() => {
        if (showAllPins) return pins;
        const targetId = focusedPinId || activePin;
        return targetId ? pins.filter((p) => p.id === targetId) : [];
    }, [showAllPins, pins, focusedPinId, activePin]);

    const displayedPin = useMemo(() => {
        const targetId = activePin || focusedPinId;
        return targetId ? (pins.find((p) => p.id === targetId) ?? null) : null;
    }, [pins, activePin, focusedPinId]);

    const fileName = useMemo(() => {
        try {
            const url = new URL(modelUrl, "https://vindevs.local");
            return decodeURIComponent(url.pathname.split("/").pop() || "model.glb");
        } catch {
            return "3D Model";
        }
    }, [modelUrl]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        let frame = 0;
        const vertices: [number, number, number][] = [
            [-1, -1, -1],
            [1, -1, -1],
            [1, 1, -1],
            [-1, 1, -1],
            [-1, -1, 1],
            [1, -1, 1],
            [1, 1, 1],
            [-1, 1, 1],
            [0, 1.55, 0],
        ];
        const edges: [number, number][] = [
            [0, 1], [1, 2], [2, 3], [3, 0],
            [4, 5], [5, 6], [6, 7], [7, 4],
            [0, 4], [1, 5], [2, 6], [3, 7],
            [2, 8], [3, 8], [6, 8], [7, 8],
        ];

        const draw = () => {
            const rect = canvas.getBoundingClientRect();
            const dpr = window.devicePixelRatio || 1;
            const w = Math.max(260, Math.floor(rect.width));
            const h = Math.max(200, Math.floor(rect.height));
            if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
                canvas.width = w * dpr;
                canvas.height = h * dpr;
            }
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, w, h);

            if (!dragRef.current && !draftPin) {
                rotRef.current.ry += 0.004;
            }

            const { rx, ry } = rotRef.current;
            const cosX = Math.cos(rx);
            const sinX = Math.sin(rx);
            const cosY = Math.cos(ry);
            const sinY = Math.sin(ry);
            const cx = w / 2;
            const cy = h / 2 + 6;
            const scale = 52 * zoom;

            // Studio floor ring
            ctx.strokeStyle = "rgba(59, 130, 246, 0.22)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.ellipse(cx, cy + 56 * zoom, 92 * zoom, 22 * zoom, 0, 0, Math.PI * 2);
            ctx.stroke();

            const projected = vertices.map(([vx, vy, vz]) => {
                const x1 = vx * cosY - vz * sinY;
                const z1 = vz * cosY + vx * sinY;
                const y2 = vy * cosX - z1 * sinX;
                const z2 = z1 * cosX + vy * sinX;
                const p = 3.2 / Math.max(1.4, 3.2 + z2 * 0.6);
                return { sx: cx + x1 * scale * p, sy: cy - y2 * scale * p };
            });

            ctx.strokeStyle = "rgba(96, 165, 250, 0.85)";
            ctx.lineWidth = 1.8;
            for (const [a, b] of edges) {
                const p1 = projected[a]!;
                const p2 = projected[b]!;
                ctx.beginPath();
                ctx.moveTo(p1.sx, p1.sy);
                ctx.lineTo(p2.sx, p2.sy);
                ctx.stroke();
            }

            ctx.fillStyle = "#93c5fd";
            for (const p of projected) {
                ctx.beginPath();
                ctx.arc(p.sx, p.sy, 3, 0, Math.PI * 2);
                ctx.fill();
            }

            frame = requestAnimationFrame(draw);
        };

        frame = requestAnimationFrame(draw);
        return () => cancelAnimationFrame(frame);
    }, [zoom, draftPin]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const onWheel = (event: WheelEvent) => {
            event.preventDefault();
            event.stopPropagation();
            if (event.ctrlKey || event.metaKey) {
                setZoom((z) =>
                    Math.max(0.7, Math.min(1.6, z - event.deltaY * 0.005)),
                );
                return;
            }
            rotRef.current.ry -= event.deltaX * 0.008;
            rotRef.current.rx = Math.max(
                -1.2,
                Math.min(1.2, rotRef.current.rx - event.deltaY * 0.008),
            );
        };
        canvas.addEventListener("wheel", onWheel, { passive: false });
        return () => canvas.removeEventListener("wheel", onWheel);
    }, []);

    async function submitPin(event: FormEvent) {
        event.preventDefault();
        if (!draftPin || !comment.trim() || busy) return;
        setBusy(true);
        try {
            await onAddPinComment(
                `[3D Pin ${draftPin.x}%,${draftPin.y}%] ${comment.trim()}`,
            );
            setComment("");
            setDraftPin(null);
        } finally {
            setBusy(false);
        }
    }

    return (
        <div
            className={`grid min-w-0 gap-2 ${
                transparent
                    ? "border-transparent bg-transparent p-0"
                    : "rounded-md border border-line-subtle bg-canvas-subtle p-3"
            }`}
        >
            <div
                className={`flex flex-wrap items-center justify-between gap-2 text-xs ${
                    transparent
                        ? "opacity-0 transition-opacity duration-150 group-hover/model:opacity-100 focus-within:opacity-100"
                        : ""
                }`}
            >
                <span className="flex min-w-0 items-center gap-2 font-medium text-ink">
                    <VdIcon name="model3d" size={16} />
                    <span className="max-w-[12rem] truncate">{fileName}</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                    {pins.length > 0 && (
                        <button
                            type="button"
                            onClick={() => {
                                setShowAllPins((v) => !v);
                                if (showAllPins) {
                                    setActivePin(null);
                                    onClearFocus?.();
                                }
                            }}
                            className="vd-quiet-button !min-h-(--vd-target) !px-3 text-xs"
                        >
                            {showAllPins
                                ? "Hide pins"
                                : `All pins (${pins.length})`}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => setZoom((z) => Math.min(1.6, z + 0.15))}
                        className="vd-quiet-button !min-h-(--vd-target) !min-w-(--vd-target) !px-2.5 text-sm font-medium"
                        aria-label="Zoom in 3D view"
                    >
                        +
                    </button>
                    <button
                        type="button"
                        onClick={() => setZoom((z) => Math.max(0.7, z - 0.15))}
                        className="vd-quiet-button !min-h-(--vd-target) !min-w-(--vd-target) !px-2.5 text-sm font-medium"
                        aria-label="Zoom out 3D view"
                    >
                        -
                    </button>
                    <a
                        href={modelUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="vd-quiet-button !min-h-(--vd-target) !px-3 text-xs"
                    >
                        <VdIcon name="external" size={13} />
                        <span>Open file</span>
                    </a>
                </div>
            </div>

            <div
                className={`relative overflow-hidden rounded-md ${
                    transparent
                        ? "border border-transparent bg-transparent"
                        : "border border-line-subtle bg-canvas"
                }`}
            >
                <canvas
                    ref={canvasRef}
                    className="block h-56 w-full cursor-crosshair"
                    onPointerDown={(e) => {
                        dragRef.current = { x: e.clientX, y: e.clientY, moved: false };
                    }}
                    onPointerMove={(e) => {
                        if (!dragRef.current) return;
                        const dx = e.clientX - dragRef.current.x;
                        const dy = e.clientY - dragRef.current.y;
                        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                            dragRef.current.moved = true;
                        }
                        rotRef.current.ry += dx * 0.01;
                        rotRef.current.rx = Math.max(
                            -1.2,
                            Math.min(1.2, rotRef.current.rx + dy * 0.01),
                        );
                        dragRef.current.x = e.clientX;
                        dragRef.current.y = e.clientY;
                    }}
                    onPointerUp={(e) => {
                        const moved = dragRef.current?.moved;
                        dragRef.current = null;
                        if (!moved && canComment) {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const x = Math.round(
                                ((e.clientX - rect.left) / rect.width) * 100,
                            );
                            const y = Math.round(
                                ((e.clientY - rect.top) / rect.height) * 100,
                            );
                            setDraftPin({
                                x: Math.max(6, Math.min(94, x)),
                                y: Math.max(8, Math.min(92, y)),
                            });
                        }
                    }}
                    onPointerLeave={() => {
                        dragRef.current = null;
                    }}
                />
                {visiblePins.map((pin) => {
                    const idx = pins.findIndex((p) => p.id === pin.id);
                    return (
                        <button
                            key={pin.id}
                            type="button"
                            onClick={() =>
                                setActivePin((cur) =>
                                    cur === pin.id ? null : pin.id,
                                )
                            }
                            style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
                            className="absolute -translate-x-1/2 -translate-y-1/2 grid size-6 place-items-center rounded-full border border-white/40 bg-accent text-xs font-bold text-(--vd-accent-on-solid) shadow-md"
                            title={`${pin.author}: ${pin.text}`}
                        >
                            {idx + 1}
                        </button>
                    );
                })}
                {draftPin && (
                    <span
                        style={{ left: `${draftPin.x}%`, top: `${draftPin.y}%` }}
                        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 grid size-6 place-items-center rounded-full border-2 border-white bg-(--vd-warning-solid) text-xs font-bold text-black shadow-md"
                    >
                        +
                    </span>
                )}
                <span className="pointer-events-none absolute bottom-2 left-2.5 rounded-full bg-black/50 px-2.5 py-0.5 text-[11px] text-ink-muted">
                    Drag to orbit{canComment ? " · Click to pin" : ""}
                </span>
            </div>

            {displayedPin && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-line-subtle bg-surface px-3 py-2 text-xs">
                    <div className="min-w-0">
                        <strong className="text-ink">
                            {displayedPin.author}:{" "}
                        </strong>
                        <span className="break-anywhere text-ink-muted">
                            {displayedPin.text}
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            setActivePin(null);
                            onClearFocus?.();
                        }}
                        className="text-xs text-ink-muted hover:text-ink"
                    >
                        Hide
                    </button>
                </div>
            )}

            {draftPin && canComment && (
                <form onSubmit={submitPin} className="flex flex-wrap gap-2">
                    <input
                        type="text"
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        placeholder={`Pin note at ${draftPin.x}%, ${draftPin.y}%`}
                        maxLength={400}
                        required
                        className="auth-field min-w-0 flex-1 px-3 text-sm"
                    />
                    <button
                        type="submit"
                        disabled={busy || !comment.trim()}
                        className="vd-primary min-h-(--vd-target) px-4 text-xs font-semibold"
                    >
                        {busy ? "Pinning…" : "Pin comment"}
                    </button>
                    <button
                        type="button"
                        onClick={() => setDraftPin(null)}
                        className="vd-quiet-button text-xs"
                    >
                        Cancel
                    </button>
                </form>
            )}
        </div>
    );
}
