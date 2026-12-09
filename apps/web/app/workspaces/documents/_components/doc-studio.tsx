"use client";

import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ChangeEvent,
    type PointerEvent as ReactPointerEvent,
} from "react";
import { useRouter } from "next/navigation";
import { ActionButton } from "../../../../components/action-button";
import { AppLink } from "../../../../components/app-link";
import { VdIcon, type VdIconName } from "../../../../components/icons";
import {
    ModelCommenter,
    parseSingleModelPin,
    type ModelPin,
} from "../../../../components/model-commenter";
import { mediaUrl } from "../../../../lib/media-url";
import {
    MODEL_ACCEPT,
    PHOTO_ACCEPT,
    uploadStandardFile,
} from "../../../../lib/media-upload";

export type DocBlockType =
    | "text"
    | "heading"
    | "sticky"
    | "todo"
    | "image"
    | "embed"
    | "model3d";

export type StudioDocBlock = {
    id: string;
    type: DocBlockType;
    text: string;
    meta: {
        url?: string;
        title?: string;
        category?: string;
        pins?: ModelPin[];
        checked?: boolean;
        color?: number;
    };
    order: number;
    x: number;
    y: number;
    w: number;
};

export type StudioDocEdge = {
    from: string;
    to: string;
    label: string;
};

export type StudioDocInitial = {
    id: string;
    title: string;
    workspaceId?: string | null;
    viewerName: string;
    canEdit: boolean;
    view: "canvas" | "doc";
    camera: { x: number; y: number; z: number };
    blocks: StudioDocBlock[];
    edges: StudioDocEdge[];
};

const BLOCK_TOOLS: {
    type: DocBlockType;
    label: string;
    icon: VdIconName;
    defaultWidth: number;
}[] = [
    { type: "text", label: "Note", icon: "clipboard", defaultWidth: 320 },
    { type: "sticky", label: "Sticky", icon: "sparkles", defaultWidth: 260 },
    { type: "heading", label: "Heading", icon: "code", defaultWidth: 340 },
    { type: "todo", label: "Task", icon: "check", defaultWidth: 290 },
    { type: "image", label: "Art", icon: "image", defaultWidth: 340 },
    { type: "model3d", label: "3D Model", icon: "model3d", defaultWidth: 420 },
    { type: "embed", label: "Link", icon: "link", defaultWidth: 320 },
];

const BLOCK_TOOL_MAP = Object.fromEntries(
    BLOCK_TOOLS.map((tool) => [tool.type, tool]),
) as Record<DocBlockType, (typeof BLOCK_TOOLS)[number]>;

const STICKY_THEMES: Record<
    number,
    { label: string; dot: string; card: string }
> = {
    1: {
        label: "Slate",
        dot: "bg-zinc-400",
        card: "border-zinc-500/45 bg-zinc-900/95",
    },
    2: {
        label: "Amber",
        dot: "bg-amber-400",
        card: "border-amber-500/45 bg-amber-950/92",
    },
    3: {
        label: "Blue",
        dot: "bg-sky-400",
        card: "border-sky-500/45 bg-sky-950/92",
    },
    4: {
        label: "Jade",
        dot: "bg-emerald-400",
        card: "border-emerald-500/45 bg-emerald-950/92",
    },
    5: {
        label: "Rose",
        dot: "bg-rose-400",
        card: "border-rose-500/45 bg-rose-950/92",
    },
};

function CloseGlyph({ size = 12 }: { size?: number }) {
    return (
        <svg
            viewBox="0 0 24 24"
            width={size}
            height={size}
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.25}
            strokeLinecap="round"
            className="block shrink-0"
        >
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
        </svg>
    );
}

function computeEdgeGeometry(
    from: StudioDocBlock,
    to: StudioDocBlock,
    heights: Record<string, number>,
) {
    const fh = heights[from.id] ?? 150;
    const th = heights[to.id] ?? 150;
    const fcx = from.x + from.w / 2;
    const fcy = from.y + fh / 2;
    const tcx = to.x + to.w / 2;
    const tcy = to.y + th / 2;
    const dx = tcx - fcx;
    const dy = tcy - fcy;

    let sx: number;
    let sy: number;
    let tx: number;
    let ty: number;
    let c1x: number;
    let c1y: number;
    let c2x: number;
    let c2y: number;

    if (Math.abs(dx) >= Math.abs(dy)) {
        if (dx >= 0) {
            sx = from.x + from.w;
            tx = to.x;
            const curve = Math.max(32, Math.abs(tx - sx) * 0.45);
            sy = fcy;
            ty = tcy;
            c1x = sx + curve;
            c1y = sy;
            c2x = tx - curve;
            c2y = ty;
        } else {
            sx = from.x;
            tx = to.x + to.w;
            const curve = Math.max(32, Math.abs(tx - sx) * 0.45);
            sy = fcy;
            ty = tcy;
            c1x = sx - curve;
            c1y = sy;
            c2x = tx + curve;
            c2y = ty;
        }
    } else if (dy >= 0) {
        sx = fcx;
        tx = tcx;
        sy = from.y + fh;
        ty = to.y;
        const curve = Math.max(32, Math.abs(ty - sy) * 0.45);
        c1x = sx;
        c1y = sy + curve;
        c2x = tx;
        c2y = ty - curve;
    } else {
        sx = fcx;
        tx = tcx;
        sy = from.y;
        ty = to.y + th;
        const curve = Math.max(32, Math.abs(ty - sy) * 0.45);
        c1x = sx;
        c1y = sy - curve;
        c2x = tx;
        c2y = ty + curve;
    }

    const mx = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * tx;
    const my = 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ty;

    return { sx, sy, tx, ty, c1x, c1y, c2x, c2y, mx, my };
}

function makeBlockId() {
    return `b_${Math.random().toString(36).slice(2, 10)}`;
}

export function htmlToPlainText(html: string): string {
    return html
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(?:p|div|li|h[1-4]|blockquote)>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

function plainTextToHtml(text: string): string {
    const escaped = text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    return escaped
        .split(/\n{2,}/)
        .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
        .join("");
}

function clamp(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value));
}

function extractYoutubeEmbed(raw: string): string | null {
    try {
        const url = new URL(raw.trim());
        const host = url.hostname.toLowerCase();
        if (host === "youtu.be") {
            const id = url.pathname.replace(/^\/+/, "").split("/")[0];
            return id ? `https://www.youtube-nocookie.com/embed/${id}` : null;
        }
        if (host === "www.youtube.com" || host === "youtube.com") {
            const id =
                url.searchParams.get("v") ||
                url.pathname.match(/^\/(?:shorts|embed)\/([A-Za-z0-9_-]+)/)?.[1];
            return id ? `https://www.youtube-nocookie.com/embed/${id}` : null;
        }
        return null;
    } catch {
        return null;
    }
}

export function DocStudio({
    initial,
    csrfToken,
}: {
    initial: StudioDocInitial;
    csrfToken: string;
}) {
    const router = useRouter();
    const [docId, setDocId] = useState(initial.id);
    const [title, setTitle] = useState(initial.title || "Untitled document");
    const [viewMode, setViewMode] = useState<"canvas" | "doc">(
        initial.view || "canvas",
    );
    const [camera, setCamera] = useState(initial.camera);
    const [blocks, setBlocks] = useState<StudioDocBlock[]>(
        initial.blocks.length
            ? initial.blocks
            : [
                  {
                      id: makeBlockId(),
                      type: "text",
                      text: "",
                      meta: {},
                      order: 0,
                      x: 32,
                      y: 44,
                      w: 310,
                  },
              ],
    );
    const [edges, setEdges] = useState<StudioDocEdge[]>(initial.edges);
    const [connectingFromId, setConnectingFromId] = useState<string | null>(
        null,
    );
    const [cardHeights, setCardHeights] = useState<Record<string, number>>({});
    const [saving, setSaving] = useState(false);
    const [uploadingId, setUploadingId] = useState<string | null>(null);
    const [status, setStatus] = useState("");
    const [error, setError] = useState("");

    const boardRef = useRef<HTMLDivElement>(null);
    const cardElsRef = useRef<Map<string, HTMLElement>>(new Map());
    const resizeObserverRef = useRef<ResizeObserver | null>(null);

    useEffect(() => {
        const observer = new ResizeObserver((entries) => {
            setCardHeights((prev) => {
                let next: Record<string, number> | null = null;
                for (const entry of entries) {
                    const id = (entry.target as HTMLElement).dataset.cardId;
                    if (!id) continue;
                    const h = Math.round(
                        (entry.target as HTMLElement).offsetHeight,
                    );
                    if (Math.abs((prev[id] ?? 0) - h) >= 2) {
                        if (!next) next = { ...prev };
                        next[id] = h;
                    }
                }
                return next ?? prev;
            });
        });
        resizeObserverRef.current = observer;
        for (const el of cardElsRef.current.values()) {
            observer.observe(el);
        }
        return () => {
            observer.disconnect();
            resizeObserverRef.current = null;
        };
    }, []);

    const bindCardRef = useCallback(
        (id: string) => (el: HTMLElement | null) => {
            const existing = cardElsRef.current.get(id);
            if (existing && existing !== el) {
                resizeObserverRef.current?.unobserve(existing);
                cardElsRef.current.delete(id);
            }
            if (el) {
                el.dataset.cardId = id;
                cardElsRef.current.set(id, el);
                resizeObserverRef.current?.observe(el);
                const h = Math.round(el.offsetHeight);
                if (h > 0) {
                    setCardHeights((prev) =>
                        Math.abs((prev[id] ?? 0) - h) >= 2
                            ? { ...prev, [id]: h }
                            : prev,
                    );
                }
            }
        },
        [],
    );

    useEffect(() => {
        if (viewMode !== "canvas") return;
        const board = boardRef.current;
        if (!board) return;
        const onWheel = (event: WheelEvent) => {
            event.preventDefault();
            if (event.ctrlKey || event.metaKey) {
                setCamera((c) => ({
                    ...c,
                    z: Number(
                        clamp(c.z - event.deltaY * 0.003, 0.55, 1.5).toFixed(
                            2,
                        ),
                    ),
                }));
                return;
            }
            setCamera((c) => ({
                ...c,
                x: Math.round(c.x - event.deltaX),
                y: Math.round(c.y - event.deltaY),
            }));
        };
        board.addEventListener("wheel", onWheel, { passive: false });
        return () => board.removeEventListener("wheel", onWheel);
    }, [viewMode]);
    const uploadTargetRef = useRef<{
        blockId: string;
        kind: "image" | "model";
    } | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const interactionRef = useRef<
        | { kind: "pan"; startX: number; startY: number; camX: number; camY: number }
        | {
              kind: "drag";
              blockId: string;
              startX: number;
              startY: number;
              origX: number;
              origY: number;
          }
        | { kind: "resize"; blockId: string; startX: number; origW: number }
        | null
    >(null);

    const blocksById = useMemo(
        () => new Map(blocks.map((block) => [block.id, block])),
        [blocks],
    );

    const sortedBlocksForDoc = useMemo(
        () => [...blocks].sort((a, b) => a.order - b.order || a.y - b.y),
        [blocks],
    );

    function updateBlock(id: string, patch: Partial<StudioDocBlock>) {
        setBlocks((prev) =>
            prev.map((b) => (b.id === id ? { ...b, ...patch } : b)),
        );
    }

    function spawnBlock(type: DocBlockType) {
        const tool = BLOCK_TOOL_MAP[type];
        const rect = boardRef.current?.getBoundingClientRect();
        const centerX = rect ? rect.width / 2 : 420;
        const centerY = rect ? rect.height / 2 : 240;
        const stagger = (blocks.length % 5) * 26;
        const nextX = Math.round(
            (centerX - camera.x) / camera.z - tool.defaultWidth / 2 + stagger,
        );
        const nextY = Math.round((centerY - camera.y) / camera.z - 90 + stagger);

        setBlocks((prev) => [
            ...prev,
            {
                id: makeBlockId(),
                type,
                text: "",
                meta:
                    type === "sticky"
                        ? { color: 2 }
                        : type === "embed"
                          ? { category: "Link", title: "", url: "" }
                          : type === "model3d"
                            ? { title: "", url: "", pins: [] }
                            : type === "image"
                              ? { title: "", url: "" }
                              : type === "todo"
                                ? { checked: false }
                                : {},
                order: prev.length,
                x: Math.max(-2000, nextX),
                y: Math.max(-2000, nextY),
                w: tool.defaultWidth,
            },
        ]);
    }

    function removeBlock(id: string) {
        setBlocks((prev) => prev.filter((b) => b.id !== id));
        setEdges((prev) =>
            prev.filter((edge) => edge.from !== id && edge.to !== id),
        );
        if (connectingFromId === id) setConnectingFromId(null);
    }

    function handleConnectToggle(targetId: string) {
        if (!connectingFromId) {
            setConnectingFromId(targetId);
            return;
        }
        if (connectingFromId === targetId) {
            setConnectingFromId(null);
            return;
        }
        setEdges((prev) => {
            const exists = prev.some(
                (edge) =>
                    (edge.from === connectingFromId && edge.to === targetId) ||
                    (edge.from === targetId && edge.to === connectingFromId),
            );
            if (exists) {
                return prev.filter(
                    (edge) =>
                        !(
                            (edge.from === connectingFromId &&
                                edge.to === targetId) ||
                            (edge.from === targetId &&
                                edge.to === connectingFromId)
                        ),
                );
            }
            return [
                ...prev,
                { from: connectingFromId, to: targetId, label: "" },
            ];
        });
        setConnectingFromId(null);
    }

    function removeEdge(from: string, to: string) {
        setEdges((prev) =>
            prev.filter((e) => !(e.from === from && e.to === to)),
        );
    }

    function triggerBlockUpload(blockId: string, kind: "image" | "model") {
        uploadTargetRef.current = { blockId, kind };
        if (fileInputRef.current) {
            fileInputRef.current.accept =
                kind === "image" ? PHOTO_ACCEPT : MODEL_ACCEPT;
            fileInputRef.current.click();
        }
    }

    async function onFilePicked(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        event.target.value = "";
        const target = uploadTargetRef.current;
        if (!file || !target) return;
        setError("");
        setStatus("");
        setUploadingId(target.blockId);
        try {
            const uploaded = await uploadStandardFile(file, target.kind);
            setBlocks((prev) =>
                prev.map((b) =>
                    b.id === target.blockId
                        ? {
                              ...b,
                              meta: {
                                  ...b.meta,
                                  url: uploaded.url,
                                  title:
                                      b.meta.title?.trim() ||
                                      uploaded.originalName,
                              },
                          }
                        : b,
                ),
            );
            setStatus(`Attached ${uploaded.originalName}`);
        } catch (reason) {
            setError(
                reason instanceof Error ? reason.message : "Upload failed.",
            );
        } finally {
            setUploadingId(null);
        }
    }

    function startPan(e: ReactPointerEvent<HTMLDivElement>) {
        const target = e.target as HTMLElement | null;
        if (
            e.target !== boardRef.current &&
            target?.dataset?.canvasBg !== "true"
        ) {
            return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        interactionRef.current = {
            kind: "pan",
            startX: e.clientX,
            startY: e.clientY,
            camX: camera.x,
            camY: camera.y,
        };
    }

    function startDragCard(
        e: ReactPointerEvent<HTMLElement>,
        block: StudioDocBlock,
    ) {
        if (!initial.canEdit) return;
        e.stopPropagation();
        boardRef.current?.setPointerCapture(e.pointerId);
        interactionRef.current = {
            kind: "drag",
            blockId: block.id,
            startX: e.clientX,
            startY: e.clientY,
            origX: block.x,
            origY: block.y,
        };
    }

    function startResizeCard(
        e: ReactPointerEvent<HTMLElement>,
        block: StudioDocBlock,
    ) {
        if (!initial.canEdit) return;
        e.stopPropagation();
        boardRef.current?.setPointerCapture(e.pointerId);
        interactionRef.current = {
            kind: "resize",
            blockId: block.id,
            startX: e.clientX,
            origW: block.w,
        };
    }

    function handleBoardPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
        const active = interactionRef.current;
        if (!active) return;

        if (active.kind === "pan") {
            const dx = e.clientX - active.startX;
            const dy = e.clientY - active.startY;
            setCamera((prev) => ({
                ...prev,
                x: Math.round(active.camX + dx),
                y: Math.round(active.camY + dy),
            }));
            return;
        }

        if (active.kind === "drag") {
            const dx = (e.clientX - active.startX) / camera.z;
            const dy = (e.clientY - active.startY) / camera.z;
            setBlocks((prev) =>
                prev.map((b) =>
                    b.id === active.blockId
                        ? {
                              ...b,
                              x: Math.round(active.origX + dx),
                              y: Math.round(active.origY + dy),
                          }
                        : b,
                ),
            );
            return;
        }

        if (active.kind === "resize") {
            const dx = (e.clientX - active.startX) / camera.z;
            setBlocks((prev) =>
                prev.map((b) =>
                    b.id === active.blockId
                        ? {
                              ...b,
                              w: Math.round(clamp(active.origW + dx, 240, 680)),
                          }
                        : b,
                ),
            );
        }
    }

    function endBoardPointer(e: ReactPointerEvent<HTMLDivElement>) {
        if (!interactionRef.current) return;
        interactionRef.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
        }
    }

    async function saveDocument(overrideBlocks?: StudioDocBlock[]) {
        if (!initial.canEdit || saving) return;
        const activeBlocks = overrideBlocks ?? blocks;
        setSaving(true);
        setError("");
        setStatus("");
        try {
            const worldBlocks = activeBlocks.map((block, index) => ({
                id: /^b_[a-z0-9]{4,16}$/.test(block.id)
                    ? block.id
                    : makeBlockId(),
                type: block.type,
                html: plainTextToHtml(block.text),
                meta: block.meta,
                order: index,
                x: Math.round(block.x),
                y: Math.round(block.y),
                w: Math.round(clamp(block.w, 220, 720)),
            }));

            const response = await fetch("/api/workspaces/documents", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": csrfToken,
                },
                body: JSON.stringify({
                    id: docId || undefined,
                    title: title.trim() || "Untitled document",
                    workspaceId: initial.workspaceId ?? null,
                    docType: "game-design",
                    world: {
                        v: 2,
                        view: viewMode,
                        camera,
                        blocks: worldBlocks,
                        edges,
                        mentions: [],
                    },
                }),
            });
            const payload = await response.json();
            if (!response.ok || !payload?.success || !payload?.doc?.id) {
                throw new Error(payload?.error || "Could not save document.");
            }
            const nextId = String(payload.doc.id);
            setStatus("Saved");
            if (!docId) {
                setDocId(nextId);
                router.replace(
                    `/workspaces/documents/${encodeURIComponent(nextId)}`,
                    { scroll: false },
                );
            }
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not save document.",
            );
        } finally {
            setSaving(false);
        }
    }

    function renderCardBody(block: StudioDocBlock) {
        const previewUrl = block.meta.url
            ? (mediaUrl(block.meta.url) ?? block.meta.url)
            : "";
        const youtubeEmbed =
            block.type === "embed" && block.meta.url
                ? extractYoutubeEmbed(block.meta.url)
                : null;

        if (block.type === "heading") {
            return (
                <input
                    type="text"
                    value={block.text}
                    readOnly={!initial.canEdit}
                    onChange={(e) =>
                        updateBlock(block.id, { text: e.target.value })
                    }
                    placeholder="Section heading…"
                    className="w-full bg-transparent text-lg font-bold tracking-tight text-ink outline-none placeholder:text-ink-muted"
                />
            );
        }

        if (block.type === "todo") {
            return (
                <div className="flex items-start gap-2.5">
                    <input
                        type="checkbox"
                        checked={Boolean(block.meta.checked)}
                        disabled={!initial.canEdit}
                        onChange={(e) =>
                            updateBlock(block.id, {
                                meta: {
                                    ...block.meta,
                                    checked: e.target.checked,
                                },
                            })
                        }
                        aria-label="Toggle task complete"
                        className="mt-1 size-4 accent-(--vd-accent)"
                    />
                    <textarea
                        rows={2}
                        value={block.text}
                        readOnly={!initial.canEdit}
                        onChange={(e) =>
                            updateBlock(block.id, { text: e.target.value })
                        }
                        placeholder="Task or milestone note…"
                        className={`w-full resize-none bg-transparent text-sm leading-relaxed outline-none placeholder:text-ink-muted ${block.meta.checked ? "line-through text-ink-muted" : "text-ink"}`}
                    />
                </div>
            );
        }

        if (block.type === "image") {
            return (
                <div className="grid gap-2.5">
                    <input
                        type="text"
                        value={block.meta.title ?? ""}
                        readOnly={!initial.canEdit}
                        onChange={(e) =>
                            updateBlock(block.id, {
                                meta: { ...block.meta, title: e.target.value },
                            })
                        }
                        placeholder="Art or reference caption…"
                        className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:text-ink-muted"
                    />
                    {initial.canEdit && (
                        <div className="flex items-center gap-1.5">
                            <input
                                type="text"
                                value={block.meta.url ?? ""}
                                onChange={(e) =>
                                    updateBlock(block.id, {
                                        meta: {
                                            ...block.meta,
                                            url: e.target.value,
                                        },
                                    })
                                }
                                placeholder="Paste image URL or upload…"
                                className="auth-field !min-h-9 min-w-0 flex-1 px-2.5 text-xs"
                            />
                            <button
                                type="button"
                                disabled={uploadingId === block.id}
                                onClick={() =>
                                    triggerBlockUpload(block.id, "image")
                                }
                                className="vd-quiet-button !min-h-9 !px-2.5 text-xs"
                            >
                                <VdIcon name="upload" size={14} />
                                <span>
                                    {uploadingId === block.id ? "…" : "Upload"}
                                </span>
                            </button>
                        </div>
                    )}
                    {previewUrl && (
                        <div className="vd-frame overflow-hidden rounded-lg">
                            <img
                                src={previewUrl}
                                alt={block.meta.title || "Concept art"}
                                loading="lazy"
                            />
                        </div>
                    )}
                </div>
            );
        }

        if (block.type === "model3d") {
            const hasModel = Boolean(previewUrl);
            return (
                <div className="grid gap-2.5">
                    <div
                        className={`grid gap-2 ${
                            hasModel
                                ? "opacity-0 transition-opacity duration-150 group-hover/model:opacity-100 focus-within:opacity-100"
                                : ""
                        }`}
                    >
                        <input
                            type="text"
                            value={block.meta.title ?? ""}
                            readOnly={!initial.canEdit}
                            onChange={(e) =>
                                updateBlock(block.id, {
                                    meta: { ...block.meta, title: e.target.value },
                                })
                            }
                            placeholder="3D model name…"
                            className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:text-ink-muted"
                        />
                        {initial.canEdit && (
                            <div className="flex items-center gap-1.5">
                                <input
                                    type="text"
                                    value={block.meta.url ?? ""}
                                    onChange={(e) =>
                                        updateBlock(block.id, {
                                            meta: {
                                                ...block.meta,
                                                url: e.target.value,
                                            },
                                        })
                                    }
                                    placeholder=".glb / .obj / .fbx URL or upload ≤ 10 MB…"
                                    className="auth-field !min-h-9 min-w-0 flex-1 px-2.5 text-xs"
                                />
                                <button
                                    type="button"
                                    disabled={uploadingId === block.id}
                                    onClick={() =>
                                        triggerBlockUpload(block.id, "model")
                                    }
                                    className="vd-quiet-button !min-h-9 !px-2.5 text-xs"
                                >
                                    <VdIcon name="upload" size={14} />
                                    <span>
                                        {uploadingId === block.id ? "…" : "Upload"}
                                    </span>
                                </button>
                            </div>
                        )}
                    </div>
                    {hasModel ? (
                        <ModelCommenter
                            transparent
                            modelUrl={previewUrl}
                            pins={block.meta.pins ?? []}
                            canComment={initial.canEdit}
                            onAddPinComment={async (formattedBody) => {
                                const parsed =
                                    parseSingleModelPin(formattedBody);
                                if (!parsed) return;
                                const newPin: ModelPin = {
                                    id: `pin_${Math.random().toString(36).slice(2, 8)}`,
                                    x: parsed.x,
                                    y: parsed.y,
                                    author: initial.viewerName,
                                    text: parsed.text,
                                };
                                const nextBlocks = blocks.map((item) =>
                                    item.id === block.id
                                        ? {
                                              ...item,
                                              meta: {
                                                  ...item.meta,
                                                  pins: [
                                                      ...(item.meta.pins ?? []),
                                                      newPin,
                                                  ],
                                              },
                                          }
                                        : item,
                                );
                                setBlocks(nextBlocks);
                                await saveDocument(nextBlocks);
                            }}
                        />
                    ) : (
                        <p className="rounded-lg border border-dashed border-line-subtle px-3 py-5 text-center text-xs text-ink-muted">
                            Upload a `.glb`, `.obj`, or `.fbx` file (up to 10 MB)
                            or paste a URL to orbit and pin notes directly on the
                            mesh.
                        </p>
                    )}
                </div>
            );
        }

        if (block.type === "embed") {
            return (
                <div className="grid gap-2">
                    <div className="flex items-center gap-1.5">
                        <input
                            type="text"
                            value={block.meta.category ?? "Link"}
                            readOnly={!initial.canEdit}
                            onChange={(e) =>
                                updateBlock(block.id, {
                                    meta: {
                                        ...block.meta,
                                        category: e.target.value,
                                    },
                                })
                            }
                            placeholder="Tag"
                            className="auth-field !min-h-8 w-24 px-2 text-xs text-ink-muted"
                        />
                        <input
                            type="text"
                            value={block.meta.title ?? ""}
                            readOnly={!initial.canEdit}
                            onChange={(e) =>
                                updateBlock(block.id, {
                                    meta: {
                                        ...block.meta,
                                        title: e.target.value,
                                    },
                                })
                            }
                            placeholder="Link title…"
                            className="auth-field !min-h-8 min-w-0 flex-1 px-2 text-xs font-medium"
                        />
                    </div>
                    <input
                        type="url"
                        value={block.meta.url ?? ""}
                        readOnly={!initial.canEdit}
                        onChange={(e) =>
                            updateBlock(block.id, {
                                meta: { ...block.meta, url: e.target.value },
                            })
                        }
                        placeholder="https://store.steampowered.com/app/... or YouTube URL"
                        className="auth-field !min-h-8 w-full px-2.5 text-xs"
                    />
                    {youtubeEmbed && (
                        <div className="relative z-0 isolate aspect-video overflow-hidden rounded-lg border border-line-subtle bg-canvas">
                            <iframe
                                title={block.meta.title || "Embedded reference"}
                                src={youtubeEmbed}
                                className="h-full w-full"
                                allowFullScreen
                            />
                        </div>
                    )}
                    {previewUrl && !youtubeEmbed && (
                        <a
                            href={previewUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-8 w-fit items-center gap-1.5 text-xs font-medium text-accent-text hover:underline"
                        >
                            <VdIcon name="external" size={13} />
                            <span className="truncate max-w-[26ch]">
                                {block.meta.title || previewUrl}
                            </span>
                        </a>
                    )}
                </div>
            );
        }

        return (
            <textarea
                rows={block.type === "sticky" ? 4 : 3}
                value={block.text}
                readOnly={!initial.canEdit}
                onChange={(e) => updateBlock(block.id, { text: e.target.value })}
                placeholder={
                    block.type === "sticky"
                        ? "Quick idea or reminder…"
                        : "Write freeform notes, lore, or specs…"
                }
                className="w-full resize-none bg-transparent text-sm leading-relaxed text-ink outline-none placeholder:text-ink-muted"
            />
        );
    }

    return (
        <div className="grid min-w-0 gap-3">
            <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => void onFilePicked(e)}
            />

            {/* Top Studio Bar */}
            <header className="vd-card grid gap-2.5 px-3 py-2.5 md:flex md:flex-wrap md:items-center md:justify-between md:px-4">
                <div className="flex min-w-0 items-center gap-2 md:flex-1">
                    <AppLink
                        href="/workspaces/documents"
                        className="vd-quiet-button !min-h-9 shrink-0 !px-3 text-xs"
                    >
                        <svg
                            viewBox="0 0 24 24"
                            width={14}
                            height={14}
                            aria-hidden="true"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={2}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        >
                            <path d="m15 18-6-6 6-6" />
                        </svg>
                        <span>Documents</span>
                    </AppLink>
                    <input
                        type="text"
                        value={title}
                        readOnly={!initial.canEdit}
                        onChange={(e) => setTitle(e.target.value)}
                        maxLength={160}
                        aria-label="Document title"
                        placeholder="Untitled document"
                        className="min-w-0 flex-1 bg-transparent px-2 py-1 text-base font-semibold text-ink outline-none placeholder:text-ink-muted focus:rounded-md focus:bg-canvas-subtle"
                    />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 md:justify-end">
                    <div
                        className="vd-segmented"
                        role="tablist"
                        aria-label="Editor view"
                    >
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === "canvas"}
                            aria-pressed={viewMode === "canvas"}
                            onClick={() => setViewMode("canvas")}
                            className="vd-segmented__item !min-h-9 gap-1.5 !px-3 text-xs"
                        >
                            <VdIcon name="apps" size={14} />
                            <span>Canvas</span>
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === "doc"}
                            aria-pressed={viewMode === "doc"}
                            onClick={() => setViewMode("doc")}
                            className="vd-segmented__item !min-h-9 gap-1.5 !px-3 text-xs"
                        >
                            <VdIcon name="clipboard" size={14} />
                            <span>Document</span>
                        </button>
                    </div>

                    {status && (
                        <span
                            role="status"
                            className="text-xs font-medium text-(--vd-success-text)"
                        >
                            {status}
                        </span>
                    )}
                    {error && (
                        <span
                            role="alert"
                            className="text-xs font-medium text-(--vd-danger-text)"
                        >
                            {error}
                        </span>
                    )}

                    {initial.canEdit && (
                        <ActionButton
                            type="button"
                            busy={saving}
                            pendingLabel="Saving…"
                            onClick={() => void saveDocument()}
                            className="vd-primary inline-flex min-h-9 items-center !rounded-full px-4 text-xs font-semibold"
                        >
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                                <VdIcon name="check" size={14} />
                                <span>Save</span>
                            </span>
                        </ActionButton>
                    )}
                </div>
            </header>

            {viewMode === "canvas" ? (
                <section
                    ref={boardRef}
                    aria-label="Freeform document canvas"
                    onPointerDown={startPan}
                    onPointerMove={handleBoardPointerMove}
                    onPointerUp={endBoardPointer}
                    onPointerCancel={endBoardPointer}
                    style={{
                        backgroundImage:
                            "radial-gradient(circle, rgba(255,255,255,0.12) 1px, transparent 1px)",
                        backgroundSize: `${24 * camera.z}px ${24 * camera.z}px`,
                        backgroundPosition: `${camera.x}px ${camera.y}px`,
                    }}
                    className="relative h-[74vh] min-h-[540px] w-full overflow-hidden rounded-2xl border border-line bg-canvas touch-none select-none cursor-grab active:cursor-grabbing"
                >
                    <div
                        data-canvas-bg="true"
                        className="pointer-events-none absolute inset-0"
                    />

                    {/* Transformed Freeform Layer */}
                    <div
                        style={{
                            transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})`,
                            transformOrigin: "0 0",
                        }}
                        className="pointer-events-none absolute inset-0"
                    >
                        {/* SVG Bézier Edge Connectors */}
                        <svg className="pointer-events-none absolute left-[-4000px] top-[-4000px] h-[8000px] w-[8000px] overflow-visible">
                            {edges.map((edge) => {
                                const from = blocksById.get(edge.from);
                                const to = blocksById.get(edge.to);
                                if (!from || !to) return null;
                                const g = computeEdgeGeometry(
                                    from,
                                    to,
                                    cardHeights,
                                );
                                const path = `M ${g.sx + 4000} ${g.sy + 4000} C ${g.c1x + 4000} ${g.c1y + 4000}, ${g.c2x + 4000} ${g.c2y + 4000}, ${g.tx + 4000} ${g.ty + 4000}`;
                                return (
                                    <g key={`${edge.from}-${edge.to}`}>
                                        <path
                                            d={path}
                                            fill="none"
                                            stroke="rgba(59, 158, 255, 0.72)"
                                            strokeWidth={2}
                                        />
                                        {initial.canEdit && (
                                            <path
                                                d={path}
                                                fill="none"
                                                stroke="transparent"
                                                strokeWidth={14}
                                                className="pointer-events-auto cursor-pointer"
                                                onClick={() =>
                                                    removeEdge(
                                                        edge.from,
                                                        edge.to,
                                                    )
                                                }
                                            >
                                                <title>
                                                    Click to remove connection
                                                </title>
                                            </path>
                                        )}
                                    </g>
                                );
                            })}
                        </svg>

                        {/* Midpoint Edge Delete Pills */}
                        {initial.canEdit &&
                            edges.map((edge) => {
                                const from = blocksById.get(edge.from);
                                const to = blocksById.get(edge.to);
                                if (!from || !to) return null;
                                const g = computeEdgeGeometry(
                                    from,
                                    to,
                                    cardHeights,
                                );
                                return (
                                    <button
                                        key={`del-${edge.from}-${edge.to}`}
                                        type="button"
                                        title="Remove connection"
                                        aria-label="Remove connection"
                                        onClick={() =>
                                            removeEdge(edge.from, edge.to)
                                        }
                                        style={{ left: g.mx, top: g.my }}
                                        className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 inline-flex size-6 items-center justify-center rounded-full border border-line bg-surface text-ink-muted shadow transition hover:border-(--vd-danger-border) hover:text-(--vd-danger-text)"
                                    >
                                        <CloseGlyph size={11} />
                                    </button>
                                );
                            })}

                        {/* Freeform Cards */}
                        {blocks.map((block) => {
                            const tool = BLOCK_TOOL_MAP[block.type];
                            const stickyTheme =
                                block.type === "sticky"
                                    ? STICKY_THEMES[block.meta.color ?? 2] ??
                                      STICKY_THEMES[2]
                                    : null;
                            const isFloatingModel =
                                block.type === "model3d" &&
                                Boolean(block.meta.url?.trim());
                            const isSource = connectingFromId === block.id;
                            const isTargetReady =
                                Boolean(connectingFromId) && !isSource;

                            return (
                                <article
                                    key={block.id}
                                    ref={bindCardRef(block.id)}
                                    style={{
                                        left: block.x,
                                        top: block.y,
                                        width: block.w,
                                    }}
                                    className={`group/card pointer-events-auto absolute grid rounded-xl border transition-all select-text ${
                                        isFloatingModel
                                            ? "group/model border-transparent bg-transparent shadow-none hover:border-line hover:bg-surface/92 hover:shadow-xl hover:backdrop-blur-md focus-within:border-line focus-within:bg-surface/92"
                                            : stickyTheme
                                              ? `${stickyTheme.card} shadow-xl`
                                              : "border-line bg-surface shadow-xl"
                                    } ${isSource ? "ring-2 ring-accent" : ""}`}
                                >
                                    {/* Edge Anchor Ports (click to start or drop a connection) */}
                                    {initial.canEdit &&
                                        (
                                            [
                                                {
                                                    pos: "top",
                                                    cls: "left-1/2 top-0",
                                                },
                                                {
                                                    pos: "right",
                                                    cls: "left-full top-1/2",
                                                },
                                                {
                                                    pos: "bottom",
                                                    cls: "left-1/2 top-full",
                                                },
                                                {
                                                    pos: "left",
                                                    cls: "left-0 top-1/2",
                                                },
                                            ] as const
                                        ).map((port) => (
                                            <button
                                                key={port.pos}
                                                type="button"
                                                aria-label={
                                                    isTargetReady
                                                        ? `Drop link on ${tool.label}`
                                                        : `Connect from ${tool.label} ${port.pos} edge`
                                                }
                                                onPointerDown={(e) =>
                                                    e.stopPropagation()
                                                }
                                                onClick={() =>
                                                    handleConnectToggle(
                                                        block.id,
                                                    )
                                                }
                                                className={`absolute ${port.cls} z-10 -translate-x-1/2 -translate-y-1/2 size-3.5 rounded-full border transition ${
                                                    isSource
                                                        ? "border-white bg-accent opacity-100 scale-110"
                                                        : isTargetReady
                                                          ? "border-accent bg-surface opacity-100 hover:scale-125 hover:bg-accent"
                                                          : "border-accent bg-surface opacity-0 group-hover/card:opacity-100 hover:scale-125 hover:bg-accent"
                                                }`}
                                            />
                                        ))}

                                    {/* Card Drag Handle */}
                                    <header
                                        onPointerDown={(e) =>
                                            startDragCard(e, block)
                                        }
                                        className={`flex items-center justify-between gap-2 border-b px-3 py-2 cursor-move ${
                                            isFloatingModel
                                                ? "border-transparent opacity-0 transition-opacity duration-150 group-hover/model:border-line-subtle group-hover/model:opacity-100 group-focus-within/model:opacity-100"
                                                : "border-line-subtle"
                                        }`}
                                    >
                                        <span className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                                            <VdIcon name={tool.icon} size={13} />
                                            <span>{tool.label}</span>
                                        </span>

                                        <div
                                            className="flex items-center gap-1"
                                            onPointerDown={(e) =>
                                                e.stopPropagation()
                                            }
                                        >
                                            {block.type === "sticky" &&
                                                initial.canEdit &&
                                                Object.entries(STICKY_THEMES).map(
                                                    ([key, theme]) => (
                                                        <button
                                                            key={key}
                                                            type="button"
                                                            aria-label={`${theme.label} sticky color`}
                                                            onClick={() =>
                                                                updateBlock(
                                                                    block.id,
                                                                    {
                                                                        meta: {
                                                                            ...block.meta,
                                                                            color: Number(
                                                                                key,
                                                                            ),
                                                                        },
                                                                    },
                                                                )
                                                            }
                                                            className={`size-3.5 rounded-full ${theme.dot} ${
                                                                (block.meta
                                                                    .color ??
                                                                    2) ===
                                                                Number(key)
                                                                    ? "ring-2 ring-white/80"
                                                                    : "opacity-65 hover:opacity-100"
                                                            }`}
                                                        />
                                                    ),
                                                )}

                                            {initial.canEdit && (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        handleConnectToggle(
                                                            block.id,
                                                        )
                                                    }
                                                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                                                        isSource
                                                            ? "bg-accent text-(--vd-accent-on-solid)"
                                                            : isTargetReady
                                                              ? "bg-accent-surface text-accent-text hover:bg-accent hover:text-(--vd-accent-on-solid)"
                                                              : "text-ink-muted hover:bg-canvas-subtle hover:text-ink"
                                                    }`}
                                                >
                                                    {isSource
                                                        ? "Cancel"
                                                        : isTargetReady
                                                          ? "Drop link"
                                                          : "Connect"}
                                                </button>
                                            )}

                                            {initial.canEdit &&
                                                blocks.length > 1 && (
                                                    <button
                                                        type="button"
                                                        aria-label="Delete card"
                                                        onClick={() =>
                                                            removeBlock(block.id)
                                                        }
                                                        className="inline-flex size-6 items-center justify-center rounded-full text-ink-muted hover:bg-canvas-subtle hover:text-(--vd-danger-text)"
                                                    >
                                                        <CloseGlyph size={12} />
                                                    </button>
                                                )}
                                        </div>
                                    </header>

                                    <div
                                        className="p-3"
                                        onPointerDown={(e) =>
                                            e.stopPropagation()
                                        }
                                    >
                                        {renderCardBody(block)}
                                    </div>

                                    {initial.canEdit && (
                                        <div
                                            role="separator"
                                            aria-label="Resize card width"
                                            onPointerDown={(e) =>
                                                startResizeCard(e, block)
                                            }
                                            className="absolute inset-y-2 right-0 w-2 cursor-ew-resize rounded-r-xl hover:bg-accent/35"
                                        />
                                    )}
                                </article>
                            );
                        })}
                    </div>

                    {/* Floating Bottom Insert Dock */}
                    {initial.canEdit && (
                        <div
                            onPointerDown={(e) => e.stopPropagation()}
                            className="pointer-events-auto absolute bottom-3 left-1/2 flex w-[calc(100%-1.5rem)] max-w-fit -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-2xl border border-line bg-surface/95 px-2.5 py-1.5 shadow-2xl backdrop-blur-md sm:bottom-4 sm:flex-nowrap sm:rounded-full"
                        >
                            {BLOCK_TOOLS.map((tool) => (
                                <button
                                    key={tool.type}
                                    type="button"
                                    onClick={() => spawnBlock(tool.type)}
                                    className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-ink transition hover:bg-surface-hover"
                                >
                                    <VdIcon name={tool.icon} size={14} />
                                    <span>{tool.label}</span>
                                </button>
                            ))}
                        </div>
                    )}

                    {/* Floating Bottom-Right Zoom Pill */}
                    <div
                        onPointerDown={(e) => e.stopPropagation()}
                        className="pointer-events-auto absolute bottom-4 right-4 hidden items-center gap-1 rounded-full border border-line bg-surface/95 px-2 py-1 shadow-xl backdrop-blur-md sm:flex"
                    >
                        <button
                            type="button"
                            aria-label="Zoom out canvas"
                            onClick={() =>
                                setCamera((c) => ({
                                    ...c,
                                    z: Number(
                                        clamp(c.z - 0.1, 0.55, 1.5).toFixed(2),
                                    ),
                                }))
                            }
                            className="inline-flex size-9 items-center justify-center rounded-full text-sm text-ink-muted hover:bg-surface-hover hover:text-ink"
                        >
                            −
                        </button>
                        <button
                            type="button"
                            onClick={() => setCamera({ x: 0, y: 0, z: 1 })}
                            className="inline-flex min-h-9 items-center rounded-full px-2.5 text-xs font-medium tabular-nums text-ink-muted hover:bg-surface-hover hover:text-ink"
                        >
                            {Math.round(camera.z * 100)}%
                        </button>
                        <button
                            type="button"
                            aria-label="Zoom in canvas"
                            onClick={() =>
                                setCamera((c) => ({
                                    ...c,
                                    z: Number(
                                        clamp(c.z + 0.1, 0.55, 1.5).toFixed(2),
                                    ),
                                }))
                            }
                            className="inline-flex size-9 items-center justify-center rounded-full text-sm text-ink-muted hover:bg-surface-hover hover:text-ink"
                        >
                            +
                        </button>
                    </div>
                </section>
            ) : (
                <section
                    aria-label="Linear document view"
                    className="mx-auto grid w-full max-w-3xl gap-5 rounded-2xl border border-line bg-surface p-5 sm:p-8"
                >
                    {sortedBlocksForDoc.map((block) => {
                        const tool = BLOCK_TOOL_MAP[block.type];
                        const stickyTheme =
                            block.type === "sticky"
                                ? STICKY_THEMES[block.meta.color ?? 2] ??
                                  STICKY_THEMES[2]
                                : null;
                        return (
                            <div
                                key={block.id}
                                className={`grid gap-2 rounded-xl border p-4 ${
                                    stickyTheme
                                        ? stickyTheme.card
                                        : "border-line-subtle bg-canvas-subtle"
                                }`}
                            >
                                <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
                                    <span className="flex items-center gap-1.5 font-medium">
                                        <VdIcon name={tool.icon} size={13} />
                                        <span>{tool.label}</span>
                                    </span>
                                    {initial.canEdit && blocks.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={() => removeBlock(block.id)}
                                            className="hover:text-(--vd-danger-text)"
                                        >
                                            Remove
                                        </button>
                                    )}
                                </div>
                                {renderCardBody(block)}
                            </div>
                        );
                    })}

                    {initial.canEdit && (
                        <div className="flex flex-wrap items-center gap-1.5 border-t border-line-subtle pt-4">
                            {BLOCK_TOOLS.map((tool) => (
                                <button
                                    key={tool.type}
                                    type="button"
                                    onClick={() => spawnBlock(tool.type)}
                                    className="vd-quiet-button !min-h-9 !rounded-full !px-3 text-xs"
                                >
                                    <VdIcon name={tool.icon} size={14} />
                                    <span>Add {tool.label}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </section>
            )}
        </div>
    );
}
