"use client";

import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ActionButton } from "../../../components/action-button";
import { VdIcon, type VdIconName } from "../../../components/icons";
import { ModelCommenter } from "../../../components/model-commenter";
import {
    MODEL_ACCEPT,
    PHOTO_ACCEPT,
    uploadStandardFile,
} from "../../../lib/media-upload";

const CRAFTS: { label: string; icon: VdIconName }[] = [
    { label: "Scripting", icon: "code" },
    { label: "Building", icon: "cube" },
    { label: "UI/UX", icon: "palette" },
    { label: "3D Modeling", icon: "studio" },
    { label: "VFX", icon: "sparkles" },
    { label: "Animation", icon: "video" },
    { label: "Sound Design", icon: "mic" },
    { label: "Founder / PM", icon: "gameOps" },
];

const TOOLS = [
    "Unreal Engine",
    "Unity",
    "Godot",
    "Steamworks",
    "Epic Online Services",
    "Roblox Studio",
    "Luau",
    "C++ / C#",
    "Blender",
    "Figma",
    "Substance 3D",
];

const AVAILABILITY = ["Open to work", "Selective", "Booked"] as const;

function parseYoutubeEmbed(raw: string): string | null {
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

export function PortfolioBuilder({
    defaultTitle,
}: {
    defaultTitle: string;
}) {
    const router = useRouter();
    const [title, setTitle] = useState(defaultTitle);
    const [tagline, setTagline] = useState("");
    const [bio, setBio] = useState("");
    const [focusAreas, setFocusAreas] = useState<string[]>(["Scripting"]);
    const [primaryTools, setPrimaryTools] = useState<string[]>([
        "Unreal Engine",
        "Steamworks",
    ]);
    const [availability, setAvailability] =
        useState<(typeof AVAILABILITY)[number]>("Open to work");
    const [rateCard, setRateCard] = useState("");
    const [videoUrl, setVideoUrl] = useState("");
    const [thumbnailUrl, setThumbnailUrl] = useState("");
    const [linkLabel, setLinkLabel] = useState("Game / Store Page");
    const [linkUrl, setLinkUrl] = useState("");
    const [allowCvExport, setAllowCvExport] = useState(true);
    const [tosAccepted, setTosAccepted] = useState(true);
    const [uploadingCover, setUploadingCover] = useState(false);
    const [models, setModels] = useState<
        Array<{ id: string; url: string; caption: string }>
    >([]);
    const [modelUrlInput, setModelUrlInput] = useState("");
    const [modelCaptionInput, setModelCaptionInput] = useState("");
    const [uploadingModel, setUploadingModel] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [publishedSlug, setPublishedSlug] = useState<string | null>(null);
    const coverInputRef = useRef<HTMLInputElement>(null);
    const modelInputRef = useRef<HTMLInputElement>(null);

    async function handleModelUpload(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setError("");
        setUploadingModel(true);
        try {
            const uploaded = await uploadStandardFile(file, "model");
            setModels((prev) => [
                ...prev,
                {
                    id: crypto.randomUUID(),
                    url: uploaded.url,
                    caption:
                        modelCaptionInput.trim() ||
                        uploaded.originalName ||
                        "3D model",
                },
            ]);
            setModelCaptionInput("");
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not upload 3D model.",
            );
        } finally {
            setUploadingModel(false);
        }
    }

    function addModelByUrl() {
        const clean = modelUrlInput.trim();
        if (!clean) return;
        if (!/\.(?:glb|gltf|obj|fbx|stl|ply)(?:\?|$)/i.test(clean)) {
            setError(
                "Paste a 3D model URL ending in .glb, .gltf, .obj, .fbx, .stl, or .ply.",
            );
            return;
        }
        setError("");
        setModels((prev) => [
            ...prev,
            {
                id: crypto.randomUUID(),
                url: clean,
                caption: modelCaptionInput.trim() || "3D showcase model",
            },
        ]);
        setModelUrlInput("");
        setModelCaptionInput("");
    }

    async function handleCoverUpload(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setError("");
        setUploadingCover(true);
        try {
            const uploaded = await uploadStandardFile(file, "image");
            setThumbnailUrl(uploaded.url);
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not upload cover photo.",
            );
        } finally {
            setUploadingCover(false);
        }
    }

    const embedUrl = useMemo(() => parseYoutubeEmbed(videoUrl), [videoUrl]);

    function toggleItem(
        value: string,
        list: string[],
        setList: (next: string[]) => void,
        max: number,
    ) {
        if (list.includes(value)) {
            setList(list.filter((item) => item !== value));
        } else if (list.length < max) {
            setList([...list, value]);
        }
    }

    async function publish(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            const response = await fetch("/api/portfolios/create", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: title.trim() || defaultTitle,
                    tagline: tagline.trim() || null,
                    bio: bio.trim() || null,
                    focusAreas,
                    primaryTools,
                    availability,
                    rateCard: rateCard.trim() || null,
                    highlightVideoUrl: videoUrl.trim() || null,
                    thumbnailUrl: thumbnailUrl.trim() || null,
                    media: models.map((item) => ({
                        type: "MODEL",
                        url: item.url,
                        caption: item.caption,
                    })),
                    links: linkUrl.trim()
                        ? [{ label: linkLabel.trim() || "Link", url: linkUrl.trim() }]
                        : [],
                    allowCvExport,
                    tosAccepted,
                }),
            });
            const payload = await response.json();
            if (!response.ok || !payload?.success) {
                throw new Error(
                    payload?.error ?? "Could not publish your portfolio.",
                );
            }
            setPublishedSlug(payload.slug ?? null);
            if (payload.slug) {
                router.push(`/portfolios/${encodeURIComponent(payload.slug)}`);
                router.refresh();
            }
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not publish your portfolio.",
            );
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(18rem,0.9fr)]">
            <form onSubmit={publish} className="grid gap-5">
                <section className="vd-card grid gap-3 p-5">
                    <div className="flex items-center justify-between gap-2">
                        <h2 className="!text-lg">1. Pick your craft</h2>
                        <span className="text-xs text-ink-muted">
                            Choose up to 6
                        </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {CRAFTS.map(({ label, icon }) => {
                            const selected = focusAreas.includes(label);
                            return (
                                <button
                                    key={label}
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() =>
                                        toggleItem(
                                            label,
                                            focusAreas,
                                            setFocusAreas,
                                            6,
                                        )
                                    }
                                    className={`vd-card flex min-h-20 flex-col items-center justify-center gap-2 p-3 text-center text-xs font-medium transition ${selected ? "border-accent-line bg-accent-surface text-accent-text" : "text-ink-muted hover:text-ink"}`}
                                >
                                    <VdIcon name={icon} size={20} />
                                    <span>{label}</span>
                                </button>
                            );
                        })}
                    </div>
                </section>

                <section className="vd-card grid gap-3 p-5">
                    <h2 className="!text-lg">2. Name, availability & pitch</h2>
                    <div className="grid gap-3">
                        <label className="grid gap-1 text-sm font-medium">
                            Portfolio title
                            <input
                                type="text"
                                value={title}
                                maxLength={120}
                                onChange={(e) => setTitle(e.target.value)}
                                placeholder="e.g. Nova Render - Environment Art"
                                required
                                className="auth-field px-3 text-base"
                            />
                        </label>
                        <label className="grid gap-1 text-sm font-medium">
                            One-line specialty
                            <input
                                type="text"
                                value={tagline}
                                maxLength={140}
                                onChange={(e) => setTagline(e.target.value)}
                                placeholder="Fast Luau combat systems, datastores, and anti-exploit"
                                className="auth-field px-3 text-base"
                            />
                        </label>
                        <div className="grid gap-1.5">
                            <span className="text-sm font-medium">
                                Availability
                            </span>
                            <div className="vd-segmented">
                                {AVAILABILITY.map((option) => (
                                    <button
                                        key={option}
                                        type="button"
                                        aria-pressed={availability === option}
                                        onClick={() => setAvailability(option)}
                                        className="vd-segmented__item"
                                    >
                                        {option}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <label className="grid gap-1 text-sm font-medium">
                            About your experience
                            <textarea
                                rows={3}
                                value={bio}
                                maxLength={2000}
                                onChange={(e) => setBio(e.target.value)}
                                placeholder="List games you have shipped, peak player counts, or teams you built with."
                                className="auth-field px-3 py-2 text-base"
                            />
                        </label>
                        <label className="grid gap-1 text-sm font-medium">
                            Typical rate (optional)
                            <input
                                type="text"
                                value={rateCard}
                                maxLength={160}
                                onChange={(e) => setRateCard(e.target.value)}
                                placeholder="e.g. Projects from $300 or 20k Robux"
                                className="auth-field px-3 text-base"
                            />
                        </label>
                    </div>
                </section>

                <section className="vd-card grid gap-3 p-5">
                    <div className="flex items-center gap-2">
                        <VdIcon name="video" size={18} />
                        <h2 className="!text-lg">
                            3. Showcase media &amp; 3D models
                        </h2>
                    </div>
                    <label className="grid gap-1 text-sm font-medium">
                        Free video link (YouTube, X, or Vimeo)
                        <input
                            type="url"
                            value={videoUrl}
                            maxLength={280}
                            onChange={(e) => setVideoUrl(e.target.value)}
                            placeholder="https://youtube.com/watch?v=..."
                            className="auth-field px-3 text-base"
                        />
                    </label>
                    <div className="grid gap-1 text-sm font-medium">
                        <span>Cover image (up to 10 MB free, or paste URL)</span>
                        <div className="flex flex-wrap gap-2">
                            <input
                                ref={coverInputRef}
                                type="file"
                                accept={PHOTO_ACCEPT}
                                className="hidden"
                                onChange={(e) => void handleCoverUpload(e)}
                            />
                            <input
                                type="text"
                                value={thumbnailUrl}
                                maxLength={500}
                                onChange={(e) => setThumbnailUrl(e.target.value)}
                                placeholder="https://... or upload a photo"
                                className="auth-field min-w-0 flex-1 px-3 text-base"
                            />
                            <button
                                type="button"
                                disabled={uploadingCover || busy}
                                onClick={() => coverInputRef.current?.click()}
                                className="vd-quiet-button"
                            >
                                <VdIcon name="upload" size={15} />
                                <span>
                                    {uploadingCover
                                        ? "Uploading…"
                                        : "Upload photo (≤ 10 MB)"}
                                </span>
                            </button>
                        </div>
                    </div>
                    <div className="grid gap-3 border-t border-line-subtle pt-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="flex items-center gap-2 text-sm font-medium">
                                <VdIcon name="model3d" size={16} />
                                <span>3D Models (optional, ≤ 10 MB free)</span>
                            </span>
                            <input
                                ref={modelInputRef}
                                type="file"
                                accept={MODEL_ACCEPT}
                                className="hidden"
                                onChange={(e) => void handleModelUpload(e)}
                            />
                            <button
                                type="button"
                                disabled={uploadingModel || busy}
                                onClick={() => modelInputRef.current?.click()}
                                className="vd-quiet-button"
                            >
                                <VdIcon name="upload" size={15} />
                                <span>
                                    {uploadingModel
                                        ? "Uploading…"
                                        : "Upload 3D model (≤ 10 MB)"}
                                </span>
                            </button>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-[1.2fr_1fr_auto]">
                            <input
                                type="text"
                                value={modelUrlInput}
                                onChange={(e) => setModelUrlInput(e.target.value)}
                                placeholder="Or paste .glb / .obj / .fbx model URL"
                                className="auth-field px-3 text-sm"
                            />
                            <input
                                type="text"
                                value={modelCaptionInput}
                                onChange={(e) =>
                                    setModelCaptionInput(e.target.value)
                                }
                                placeholder="Caption (e.g. Low-poly sword)"
                                maxLength={120}
                                className="auth-field px-3 text-sm"
                            />
                            <button
                                type="button"
                                disabled={!modelUrlInput.trim() || uploadingModel}
                                onClick={addModelByUrl}
                                className="vd-quiet-button"
                            >
                                Add 3D model
                            </button>
                        </div>
                        {models.length > 0 && (
                            <div className="grid gap-3">
                                {models.map((item) => (
                                    <div
                                        key={item.id}
                                        className="grid gap-2 rounded-md border border-line-subtle bg-canvas-subtle p-3"
                                    >
                                        <div className="flex items-center justify-between gap-2 text-xs">
                                            <strong className="truncate text-ink">
                                                {item.caption}
                                            </strong>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setModels((prev) =>
                                                        prev.filter(
                                                            (m) =>
                                                                m.id !== item.id,
                                                        ),
                                                    )
                                                }
                                                className="text-ink-muted hover:text-ink"
                                            >
                                                Remove
                                            </button>
                                        </div>
                                        <ModelCommenter
                                            modelUrl={item.url}
                                            pins={[]}
                                            canComment={false}
                                            onAddPinComment={async () => {}}
                                        />
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line-subtle bg-canvas-subtle px-3 py-2.5 text-xs">
                        <span className="flex items-center gap-2 text-ink-muted">
                            <VdIcon name="upload" size={15} />
                            <span>
                                External video links are free. Need 500 MB
                                native video storage?
                            </span>
                        </span>
                        <a
                            href="/workspaces/consultation?topic=other"
                            className="font-medium text-(--vd-premium-text) hover:underline whitespace-nowrap"
                        >
                            Storage Pro
                        </a>
                    </div>
                </section>

                <section className="vd-card grid gap-3 p-5">
                    <h2 className="!text-lg">4. Tools & featured link</h2>
                    <div className="flex flex-wrap gap-2">
                        {TOOLS.map((tool) => {
                            const selected = primaryTools.includes(tool);
                            return (
                                <button
                                    key={tool}
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() =>
                                        toggleItem(
                                            tool,
                                            primaryTools,
                                            setPrimaryTools,
                                            8,
                                        )
                                    }
                                    className={
                                        selected
                                            ? "vd-primary inline-flex min-h-9 items-center gap-1.5 px-3 text-xs font-semibold"
                                            : "vd-quiet-button !min-h-9 !px-3 text-xs"
                                    }
                                >
                                    <VdIcon
                                        name={selected ? "check" : "plus"}
                                        size={13}
                                    />
                                    <span>{tool}</span>
                                </button>
                            );
                        })}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-[1fr_1.5fr]">
                        <input
                            type="text"
                            value={linkLabel}
                            maxLength={60}
                            onChange={(e) => setLinkLabel(e.target.value)}
                            placeholder="Link label (e.g. Steam, Epic, or Roblox Page)"
                            className="auth-field px-3 text-sm"
                        />
                        <input
                            type="url"
                            value={linkUrl}
                            maxLength={500}
                            onChange={(e) => setLinkUrl(e.target.value)}
                            placeholder="https://store.steampowered.com/app/..."
                            className="auth-field px-3 text-sm"
                        />
                    </div>
                </section>

                <div className="vd-card grid gap-3 p-4">
                    <label className="flex items-start gap-3 rounded-md border border-line-subtle bg-canvas-subtle px-3 py-2.5 text-sm cursor-pointer">
                        <input
                            type="checkbox"
                            checked={allowCvExport}
                            onChange={(e) => setAllowCvExport(e.target.checked)}
                            className="mt-0.5"
                        />
                        <span className="grid gap-0.5">
                            <span className="flex items-center gap-1.5 font-medium text-ink">
                                <VdIcon name="check" size={14} />
                                <span>Allow visitors to export as CV</span>
                            </span>
                            <span className="text-xs text-ink-muted">
                                Visitors can print or download a clean CV from this portfolio. Uncheck to keep CV export owner-only.
                            </span>
                        </span>
                    </label>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="flex items-center gap-2 text-sm text-ink-muted">
                            <input
                                type="checkbox"
                                checked={tosAccepted}
                                onChange={(e) => setTosAccepted(e.target.checked)}
                            />
                            <span>
                                I agree to the{" "}
                                <a href="/portfolios/terms" className="underline">
                                    portfolio rules
                                </a>
                                .
                            </span>
                        </label>
                        <ActionButton
                            type="submit"
                            busy={busy}
                            disabled={!tosAccepted}
                            pendingLabel="Publishing…"
                            className="vd-primary inline-flex min-h-(--vd-target) items-center gap-2 px-5 text-sm font-semibold"
                        >
                            <VdIcon name="check" size={16} />
                            <span>Publish portfolio</span>
                        </ActionButton>
                    </div>
                </div>
                {error && (
                    <p role="alert" className="text-sm text-(--vd-danger-text)">
                        {error}
                    </p>
                )}
                {publishedSlug && (
                    <p role="status" className="text-sm text-(--vd-success-text)">
                        Portfolio saved. Opening{" "}
                        <a
                            href={`/portfolios/${encodeURIComponent(publishedSlug)}`}
                            className="underline"
                        >
                            your portfolio
                        </a>
                        .
                    </p>
                )}
            </form>

            <aside className="grid gap-3 lg:sticky lg:top-20" aria-label="Live card preview">
                <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    Live preview
                </span>
                <div className="vd-gallery-card">
                    {embedUrl ? (
                        <div className="aspect-video overflow-hidden rounded-t-[13px] bg-canvas">
                            <iframe
                                title="Portfolio video preview"
                                src={embedUrl}
                                className="h-full w-full"
                                allowFullScreen
                            />
                        </div>
                    ) : thumbnailUrl.trim() ? (
                        <div className="vd-frame">
                            <img src={thumbnailUrl.trim()} alt="" />
                        </div>
                    ) : (
                        <div className="vd-frame vd-frame--empty">
                            <span className="vd-stud-mark" aria-hidden="true" />
                        </div>
                    )}
                    <div className="vd-gallery-card__body">
                        {focusAreas.length > 0 && (
                            <p className="vd-gallery-card__meta">
                                {focusAreas.slice(0, 3).join(" · ")}
                            </p>
                        )}
                        <h3>{title.trim() || defaultTitle}</h3>
                        <p className="line-clamp-2 text-sm text-ink-muted">
                            {tagline.trim() ||
                                bio.trim() ||
                                "Your tagline and experience summary appear here."}
                        </p>
                        <p className="text-sm">{availability}</p>
                        {models.length > 0 && (
                            <p className="flex items-center gap-1.5 text-xs font-medium text-accent-text">
                                <VdIcon name="model3d" size={14} />
                                <span>
                                    {models.length}{" "}
                                    {models.length === 1
                                        ? "3D model attached"
                                        : "3D models attached"}
                                </span>
                            </p>
                        )}
                        {primaryTools.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-1">
                                {primaryTools.slice(0, 4).map((tool) => (
                                    <span
                                        key={tool}
                                        className="rounded-sm border border-line-subtle bg-canvas-subtle px-2 py-0.5 text-xs text-ink-muted"
                                    >
                                        {tool}
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </aside>
        </div>
    );
}
