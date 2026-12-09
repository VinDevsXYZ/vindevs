"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { mediaUrl } from "../../../lib/media-url";

type GraphNode = {
    id: string;
    type: string;
    label: string;
    href: string | null;
};

type Point3D = GraphNode & {
    x: number;
    y: number;
    z: number;
    color: string;
};

type ProjectedNode = Point3D & {
    sx: number;
    sy: number;
    scale: number;
    depth: number;
};

const TYPE_COLORS: Record<string, string> = {
    workspace: "#3b82f6",
    person: "#1fd8a4",
    document: "#a78bfa",
    task: "#f59e0b",
    project: "#60a5fa",
    listing: "#ec4899",
    skill: "#38bdf8",
};

const TYPE_LABELS: Record<string, string> = {
    workspace: "Workspaces",
    person: "People",
    document: "Documents",
    task: "Tasks",
    project: "Projects",
    listing: "Listings",
    skill: "Skills",
};

export function KnowledgeMap({ nodes }: { nodes: GraphNode[] }) {
    const router = useRouter();
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [hovered, setHovered] = useState<ProjectedNode | null>(null);
    const [zoom, setZoom] = useState(1);
    const [autoRotate, setAutoRotate] = useState(true);
    const rotRef = useRef({ rx: 0.28, ry: 0.45 });
    const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
    const projectedRef = useRef<ProjectedNode[]>([]);

    // Distribute nodes deterministically on a 3D Fibonacci sphere so clusters read cleanly.
    const points = useMemo<Point3D[]>(() => {
        const count = Math.max(nodes.length, 1);
        const goldenAngle = Math.PI * (3 - Math.sqrt(5));
        return nodes.map((node, index) => {
            const y = 1 - (index / Math.max(count - 1, 1)) * 2;
            const radius = Math.sqrt(Math.max(0, 1 - y * y));
            const theta = goldenAngle * index;
            const ringScale = 140 + (index % 3) * 28;
            return {
                ...node,
                x: Math.cos(theta) * radius * ringScale,
                y: y * ringScale * 0.85,
                z: Math.sin(theta) * radius * ringScale,
                color: TYPE_COLORS[node.type] ?? "#60a5fa",
            };
        });
    }, [nodes]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        let frame = 0;
        const draw = () => {
            const rect = canvas.getBoundingClientRect();
            const dpr = window.devicePixelRatio || 1;
            const width = Math.max(300, Math.floor(rect.width));
            const height = Math.max(360, Math.floor(rect.height));
            if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
                canvas.width = width * dpr;
                canvas.height = height * dpr;
            }
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, width, height);

            if (autoRotate && !dragRef.current) {
                rotRef.current.ry += 0.0025;
            }

            const { rx, ry } = rotRef.current;
            const cosX = Math.cos(rx);
            const sinX = Math.sin(rx);
            const cosY = Math.cos(ry);
            const sinY = Math.sin(ry);
            const cx = width / 2;
            const cy = height / 2;
            const fov = 460 * zoom;

            // Subtle orbital ring guide
            ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.ellipse(
                cx,
                cy,
                165 * zoom,
                52 * zoom,
                0,
                0,
                Math.PI * 2,
            );
            ctx.stroke();

            const nextProjected: ProjectedNode[] = points.map((p) => {
                const x1 = p.x * cosY - p.z * sinY;
                const z1 = p.z * cosY + p.x * sinY;
                const y2 = p.y * cosX - z1 * sinX;
                const z2 = z1 * cosX + p.y * sinX;
                const perspective = fov / Math.max(120, fov + z2);
                return {
                    ...p,
                    sx: cx + x1 * perspective,
                    sy: cy + y2 * perspective,
                    scale: perspective,
                    depth: z2,
                };
            });

            // Connect nearby nodes softly to convey relationship structure
            ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
            ctx.lineWidth = 1;
            for (let i = 0; i < nextProjected.length; i += 1) {
                const a = nextProjected[i]!;
                for (let j = i + 1; j < nextProjected.length; j += 1) {
                    const b = nextProjected[j]!;
                    if (a.type !== b.type && (i + j) % 7 !== 0) continue;
                    const dx = a.sx - b.sx;
                    const dy = a.sy - b.sy;
                    if (dx * dx + dy * dy < 110 * 110) {
                        ctx.beginPath();
                        ctx.moveTo(a.sx, a.sy);
                        ctx.lineTo(b.sx, b.sy);
                        ctx.stroke();
                    }
                }
            }

            nextProjected.sort((a, b) => b.depth - a.depth);
            projectedRef.current = nextProjected;

            for (const node of nextProjected) {
                const isHovered = hovered?.id === node.id;
                const radius = (isHovered ? 8.5 : 5.5) * Math.max(0.7, node.scale);
                const alpha = Math.max(0.32, Math.min(1, 0.78 - node.depth / 450));

                ctx.globalAlpha = alpha;
                ctx.fillStyle = node.color;
                ctx.beginPath();
                ctx.arc(node.sx, node.sy, radius, 0, Math.PI * 2);
                ctx.fill();

                if (isHovered || node.scale > 0.96) {
                    ctx.font = `${isHovered ? "600 13px" : "500 11px"} -apple-system, BlinkMacSystemFont, sans-serif`;
                    ctx.fillStyle = isHovered ? "#ffffff" : "rgba(237, 238, 240, 0.85)";
                    ctx.fillText(
                        node.label.slice(0, 26),
                        node.sx + radius + 6,
                        node.sy + 4,
                    );
                }
            }
            ctx.globalAlpha = 1;
            frame = requestAnimationFrame(draw);
        };

        frame = requestAnimationFrame(draw);
        return () => cancelAnimationFrame(frame);
    }, [points, zoom, autoRotate, hovered]);

    function pickNode(clientX: number, clientY: number) {
        const canvas = canvasRef.current;
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        const mx = clientX - rect.left;
        const my = clientY - rect.top;
        for (let i = projectedRef.current.length - 1; i >= 0; i -= 1) {
            const node = projectedRef.current[i]!;
            const dx = node.sx - mx;
            const dy = node.sy - my;
            if (dx * dx + dy * dy <= 16 * 16) return node;
        }
        return null;
    }

    const legendTypes = useMemo(
        () => [...new Set(nodes.map((n) => n.type))],
        [nodes],
    );

    return (
        <section
            aria-label="Interactive 3D knowledge map"
            className="vd-card grid gap-3 p-4"
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3 text-xs text-ink-muted">
                    <span>Drag to orbit · Click any node to open</span>
                    {legendTypes.map((type) => (
                        <span key={type} className="inline-flex items-center gap-1.5">
                            <span
                                className="inline-block size-2.5 rounded-full"
                                style={{
                                    backgroundColor:
                                        TYPE_COLORS[type] ?? "#60a5fa",
                                }}
                                aria-hidden="true"
                            />
                            {TYPE_LABELS[type] ?? type}
                        </span>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setAutoRotate((v) => !v)}
                        className="vd-quiet-button"
                    >
                        {autoRotate ? "Pause orbit" : "Resume orbit"}
                    </button>
                    <button
                        type="button"
                        onClick={() => setZoom((z) => Math.min(1.6, z + 0.15))}
                        className="vd-quiet-button"
                        aria-label="Zoom in"
                    >
                        +
                    </button>
                    <button
                        type="button"
                        onClick={() => setZoom((z) => Math.max(0.65, z - 0.15))}
                        className="vd-quiet-button"
                        aria-label="Zoom out"
                    >
                        -
                    </button>
                </div>
            </div>
            <div className="relative overflow-hidden rounded-lg border border-line-subtle bg-canvas">
                <canvas
                    ref={canvasRef}
                    className="block h-[26rem] w-full cursor-grab active:cursor-grabbing"
                    onPointerDown={(e) => {
                        dragRef.current = {
                            x: e.clientX,
                            y: e.clientY,
                            moved: false,
                        };
                    }}
                    onPointerMove={(e) => {
                        if (dragRef.current) {
                            const dx = e.clientX - dragRef.current.x;
                            const dy = e.clientY - dragRef.current.y;
                            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                                dragRef.current.moved = true;
                            }
                            rotRef.current.ry += dx * 0.008;
                            rotRef.current.rx = Math.max(
                                -1.2,
                                Math.min(1.2, rotRef.current.rx + dy * 0.008),
                            );
                            dragRef.current.x = e.clientX;
                            dragRef.current.y = e.clientY;
                        } else {
                            setHovered(pickNode(e.clientX, e.clientY));
                        }
                    }}
                    onPointerUp={(e) => {
                        const wasMoved = dragRef.current?.moved;
                        dragRef.current = null;
                        if (!wasMoved) {
                            const hit = pickNode(e.clientX, e.clientY);
                            const href = hit ? mediaUrl(hit.href) : null;
                            if (href) router.push(href);
                        }
                    }}
                    onPointerLeave={() => {
                        dragRef.current = null;
                        setHovered(null);
                    }}
                />
                {hovered && (
                    <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-line-subtle bg-surface px-3 py-2 text-xs shadow-lg">
                        <strong className="block text-ink">{hovered.label}</strong>
                        <span className="text-ink-muted">
                            {TYPE_LABELS[hovered.type] ?? hovered.type}
                            {hovered.href ? " · Click to open" : ""}
                        </span>
                    </div>
                )}
            </div>
        </section>
    );
}
