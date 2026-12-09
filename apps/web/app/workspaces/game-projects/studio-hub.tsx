"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type {
    GameStudioEscrowTask,
    GameStudioHub,
    GameStudioPlan,
} from "@contracts/game-projects";
import { ActionButton } from "../../../components/action-button";
import { VdIcon, type VdIconName } from "../../../components/icons";
import {
    MODEL_ACCEPT,
    PHOTO_ACCEPT,
    uploadStandardFile,
} from "../../../lib/media-upload";

type Tab = "team" | "plans" | "videos" | "mcp" | "pm";

function extractYoutubeId(rawUrl: string): string | null {
    try {
        const url = new URL(rawUrl);
        if (url.hostname === "youtu.be") {
            const id = url.pathname.replace(/^\/+/, "").split("/")[0];
            return id && /^[A-Za-z0-9_-]{6,16}$/.test(id) ? id : null;
        }
        if (
            url.hostname === "www.youtube.com" ||
            url.hostname === "youtube.com" ||
            url.hostname === "m.youtube.com"
        ) {
            const v = url.searchParams.get("v");
            if (v && /^[A-Za-z0-9_-]{6,16}$/.test(v)) return v;
            const shorts = url.pathname.match(/^\/(?:shorts|embed)\/([A-Za-z0-9_-]{6,16})/);
            if (shorts?.[1]) return shorts[1];
        }
        return null;
    } catch {
        return null;
    }
}

export function StudioHub({
    url,
    token,
    initialHub,
    projectId,
    controlledHub,
    onHubSync,
    onOpenChargeModal,
    onOpenContractModal,
}: {
    url: string;
    token: string;
    initialHub: GameStudioHub;
    projectId?: string;
    controlledHub?: GameStudioHub;
    onHubSync?: (nextHub: GameStudioHub) => void;
    onOpenChargeModal?: () => void;
    onOpenContractModal?: (escrow: GameStudioEscrowTask) => void;
}) {
    const [tab, setTab] = useState<Tab>("team");
    const [hub, setHub] = useState<GameStudioHub>(controlledHub ?? initialHub);

    useEffect(() => {
        if (controlledHub) setHub(controlledHub);
    }, [controlledHub]);
    const [busy, setBusy] = useState(false);
    const [saved, setSaved] = useState("");
    const [error, setError] = useState("");

    const [memberName, setMemberName] = useState("");
    const [memberRole, setMemberRole] = useState("Scripter");
    const [memberHandle, setMemberHandle] = useState("");

    const [planTitle, setPlanTitle] = useState("");
    const [planDetail, setPlanDetail] = useState("");

    const [videoTitle, setVideoTitle] = useState("");
    const [videoUrl, setVideoUrl] = useState("");
    const [uploadingMedia, setUploadingMedia] = useState(false);
    const photoInputRef = useRef<HTMLInputElement>(null);
    const modelInputRef = useRef<HTMLInputElement>(null);

    const [competitor, setCompetitor] = useState("");
    const [kbTitle, setKbTitle] = useState("");
    const [kbUrl, setKbUrl] = useState("");

    const [budgetLabel, setBudgetLabel] = useState("");
    const [budgetAllocated, setBudgetAllocated] = useState("");
    const [budgetSpent, setBudgetSpent] = useState("");

    const [escrowTitle, setEscrowTitle] = useState("");
    const [escrowDeveloper, setEscrowDeveloper] = useState("");
    const [escrowAmount, setEscrowAmount] = useState("");

    const [riskTitle, setRiskTitle] = useState("");
    const [riskSeverity, setRiskSeverity] = useState<"low" | "medium" | "high">("medium");
    const [riskMitigation, setRiskMitigation] = useState("");

    async function persist(nextHub: GameStudioHub, message = "Saved.") {
        setBusy(true);
        setError("");
        setSaved("");
        try {
            const response = await fetch(url, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": token,
                },
                body: JSON.stringify({
                    action: "update-studio-hub",
                    hub: nextHub,
                }),
            });
            const data = await response.json();
            if (!response.ok || !data?.ok) {
                throw new Error(data?.error ?? "Could not save Studio Hub.");
            }
            setHub(nextHub);
            onHubSync?.(nextHub);
            setSaved(message);
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not save Studio Hub.",
            );
        } finally {
            setBusy(false);
        }
    }

    function addMember(e: FormEvent) {
        e.preventDefault();
        if (!memberName.trim()) return;
        const next: GameStudioHub = {
            ...hub,
            team: [
                ...hub.team,
                {
                    id: crypto.randomUUID(),
                    name: memberName.trim(),
                    role: memberRole.trim() || "Developer",
                    handle: memberHandle.trim(),
                },
            ],
        };
        setMemberName("");
        setMemberHandle("");
        void persist(next, "Developer added.");
    }

    function addPlan(e: FormEvent) {
        e.preventDefault();
        if (!planTitle.trim()) return;
        const next: GameStudioHub = {
            ...hub,
            plans: [
                ...hub.plans,
                {
                    id: crypto.randomUUID(),
                    title: planTitle.trim(),
                    status: "planned",
                    detail: planDetail.trim(),
                },
            ],
        };
        setPlanTitle("");
        setPlanDetail("");
        void persist(next, "Plan added.");
    }

    function cyclePlanStatus(id: string) {
        const order: GameStudioPlan["status"][] = [
            "planned",
            "in-progress",
            "shipped",
        ];
        const next: GameStudioHub = {
            ...hub,
            plans: hub.plans.map((p) => {
                if (p.id !== id) return p;
                const nextStatus =
                    order[(order.indexOf(p.status) + 1) % order.length]!;
                return { ...p, status: nextStatus };
            }),
        };
        void persist(next, "Plan status updated.");
    }

    async function handleStudioMediaUpload(
        event: ChangeEvent<HTMLInputElement>,
        kind: "image" | "model",
    ) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setError("");
        setSaved("");
        setUploadingMedia(true);
        try {
            const uploaded = await uploadStandardFile(file, kind);
            setVideoTitle((prev) => prev.trim() || uploaded.originalName);
            setVideoUrl(uploaded.url);
            setSaved(`Uploaded ${uploaded.originalName}. Click Add to save it to the studio.`);
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not upload media file.",
            );
        } finally {
            setUploadingMedia(false);
        }
    }

    function addVideo(e: FormEvent) {
        e.preventDefault();
        if (!videoUrl.trim()) return;
        const next: GameStudioHub = {
            ...hub,
            videos: [
                ...hub.videos,
                {
                    id: crypto.randomUUID(),
                    title: videoTitle.trim() || "Game video",
                    url: videoUrl.trim(),
                },
            ],
        };
        setVideoTitle("");
        setVideoUrl("");
        void persist(next, "Video added.");
    }

    function addCompetitor() {
        if (!competitor.trim()) return;
        const next: GameStudioHub = {
            ...hub,
            competitors: [...hub.competitors, competitor.trim()],
        };
        setCompetitor("");
        void persist(next, "Competitor saved.");
    }

    function addKnowledgeLink() {
        if (!kbTitle.trim() || !kbUrl.trim()) return;
        const next: GameStudioHub = {
            ...hub,
            knowledgeLinks: [
                ...hub.knowledgeLinks,
                {
                    id: crypto.randomUUID(),
                    title: kbTitle.trim(),
                    url: kbUrl.trim(),
                },
            ],
        };
        setKbTitle("");
        setKbUrl("");
        void persist(next, "Knowledge link saved.");
    }

    function createEscrowTask(e: FormEvent) {
        e.preventDefault();
        const title = escrowTitle.trim();
        const dev = escrowDeveloper.trim();
        const amount = Math.max(0, Math.round(Number(escrowAmount) || 0));
        if (!title || !dev || amount <= 0) return;
        const balance = hub.creditsUsd ?? 0;
        if (amount > balance) {
            setError(
                `Not enough project credits ($${balance.toLocaleString("en-US")} available). Add credits first.`,
            );
            return;
        }
        const next: GameStudioHub = {
            ...hub,
            creditsUsd: balance - amount,
            escrowTasks: [
                ...(hub.escrowTasks ?? []),
                {
                    id: crypto.randomUUID(),
                    taskTitle: title,
                    developerName: dev,
                    amountUsd: amount,
                    status: "escrow",
                    founderApproved: false,
                    developerApproved: false,
                },
            ],
        };
        setEscrowTitle("");
        setEscrowDeveloper("");
        setEscrowAmount("");
        void persist(next, `Funded $${amount.toLocaleString("en-US")} into task escrow.`);
    }

    function toggleEscrowApproval(
        id: string,
        side: "founder" | "developer",
    ) {
        const nextTasks = (hub.escrowTasks ?? []).map((item) => {
            if (item.id !== id || item.status !== "escrow") return item;
            const founderApproved =
                side === "founder" ? !item.founderApproved : item.founderApproved;
            const developerApproved =
                side === "developer"
                    ? !item.developerApproved
                    : item.developerApproved;
            const status: "escrow" | "released" =
                founderApproved && developerApproved ? "released" : "escrow";
            return { ...item, founderApproved, developerApproved, status };
        });
        void persist({ ...hub, escrowTasks: nextTasks }, "Escrow status updated.");
    }

    function requestEscrowModReview(id: string) {
        const nextTasks = (hub.escrowTasks ?? []).map((item) =>
            item.id === id && item.status === "escrow"
                ? { ...item, status: "mod_review" as const }
                : item,
        );
        void persist(
            { ...hub, escrowTasks: nextTasks },
            "Held in moderator review. Refunds require moderator approval.",
        );
    }

    function addBudgetItem(e: FormEvent) {
        e.preventDefault();
        if (!budgetLabel.trim()) return;
        const next: GameStudioHub = {
            ...hub,
            budget: [
                ...(hub.budget ?? []),
                {
                    id: crypto.randomUUID(),
                    label: budgetLabel.trim(),
                    allocatedUsd: Math.max(0, Number(budgetAllocated) || 0),
                    spentUsd: Math.max(0, Number(budgetSpent) || 0),
                },
            ],
        };
        setBudgetLabel("");
        setBudgetAllocated("");
        setBudgetSpent("");
        void persist(next, "Budget line saved.");
    }

    function addRiskItem(e: FormEvent) {
        e.preventDefault();
        if (!riskTitle.trim()) return;
        const next: GameStudioHub = {
            ...hub,
            risks: [
                ...(hub.risks ?? []),
                {
                    id: crypto.randomUUID(),
                    title: riskTitle.trim(),
                    severity: riskSeverity,
                    mitigation: riskMitigation.trim(),
                },
            ],
        };
        setRiskTitle("");
        setRiskMitigation("");
        void persist(next, "Risk logged.");
    }

    const tabs: { key: Tab; label: string; icon: VdIconName; count?: number }[] = [
        { key: "team", label: "Team & Devs", icon: "users", count: hub.team.length },
        { key: "plans", label: "Plans", icon: "clipboard", count: hub.plans.length },
        { key: "videos", label: "Media & 3D", icon: "video", count: hub.videos.length },
        {
            key: "pm",
            label: "Budget & Escrow",
            icon: "budget",
            count:
                (hub.escrowTasks?.length ?? 0) +
                (hub.budget?.length ?? 0) +
                (hub.risks?.length ?? 0),
        },
        { key: "mcp", label: "AI MCP & Knowledge", icon: "cpu" },
    ];

    return (
        <section
            aria-labelledby="studio-hub-heading"
            className="vd-card grid gap-4 p-4"
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="grid gap-0.5">
                    <h3 id="studio-hub-heading" className="!text-lg">
                        Studio Hub
                    </h3>
                    <p className="text-sm text-ink-muted">
                        Manage your developers, plans, YouTube references, MCP
                        server, competitors, and knowledge links in one place.
                    </p>
                </div>
                {saved && (
                    <span role="status" className="text-xs text-(--vd-success-text)">
                        {saved}
                    </span>
                )}
            </div>

            <div className="vd-segmented flex-wrap" role="tablist" aria-label="Studio Hub sections">
                {tabs.map((item) => (
                    <button
                        key={item.key}
                        type="button"
                        role="tab"
                        aria-selected={tab === item.key}
                        aria-pressed={tab === item.key}
                        onClick={() => setTab(item.key)}
                        className="vd-segmented__item gap-2"
                    >
                        <VdIcon name={item.icon} size={15} />
                        <span>
                            {item.label}
                            {typeof item.count === "number" ? ` (${item.count})` : ""}
                        </span>
                    </button>
                ))}
            </div>

            {tab === "team" && (
                <div className="grid gap-3">
                    {hub.team.length ? (
                        <ul className="divide-y divide-line-subtle rounded-md border border-line-subtle px-3">
                            {hub.team.map((member) => (
                                <li
                                    key={member.id}
                                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                                >
                                    <div className="grid">
                                        <strong>{member.name}</strong>
                                        <span className="text-xs text-ink-muted">
                                            {member.role}
                                            {member.handle ? ` · ${member.handle}` : ""}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() =>
                                            void persist(
                                                {
                                                    ...hub,
                                                    team: hub.team.filter(
                                                        (m) => m.id !== member.id,
                                                    ),
                                                },
                                                "Developer removed.",
                                            )
                                        }
                                        className="vd-quiet-button"
                                    >
                                        Remove
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-sm text-ink-muted">
                            No developers added yet. Add your scripters,
                            builders, UI artists, or PMs below.
                        </p>
                    )}
                    <form
                        onSubmit={addMember}
                        className="grid gap-2 border-t border-line-subtle pt-3 sm:grid-cols-3"
                    >
                        <input
                            type="text"
                            value={memberName}
                            onChange={(e) => setMemberName(e.target.value)}
                            placeholder="Developer name"
                            maxLength={80}
                            required
                            className="auth-field min-h-(--vd-target) px-3 text-sm"
                        />
                        <input
                            type="text"
                            value={memberRole}
                            onChange={(e) => setMemberRole(e.target.value)}
                            placeholder="Role (e.g. Scripter, PM)"
                            maxLength={60}
                            className="auth-field min-h-(--vd-target) px-3 text-sm"
                        />
                        <div className="flex gap-2">
                            <input
                                type="text"
                                value={memberHandle}
                                onChange={(e) => setMemberHandle(e.target.value)}
                                placeholder="Discord / Steam / Epic / Roblox @"
                                maxLength={80}
                                className="auth-field min-h-(--vd-target) min-w-0 flex-1 px-3 text-sm"
                            />
                            <ActionButton
                                type="submit"
                                busy={busy}
                                pendingLabel="Adding…"
                                className="vd-primary min-h-(--vd-target) px-4 text-sm font-semibold"
                            >
                                Add
                            </ActionButton>
                        </div>
                    </form>
                </div>
            )}

            {tab === "plans" && (
                <div className="grid gap-3">
                    {hub.plans.length ? (
                        <ul className="divide-y divide-line-subtle rounded-md border border-line-subtle px-3">
                            {hub.plans.map((plan) => (
                                <li
                                    key={plan.id}
                                    className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm"
                                >
                                    <div className="grid min-w-0 flex-1 gap-0.5">
                                        <strong className="break-anywhere">
                                            {plan.title}
                                        </strong>
                                        {plan.detail && (
                                            <p className="text-xs text-ink-muted break-anywhere">
                                                {plan.detail}
                                            </p>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => cyclePlanStatus(plan.id)}
                                            className="vd-quiet-button"
                                        >
                                            {plan.status === "in-progress"
                                                ? "In progress"
                                                : plan.status === "shipped"
                                                  ? "Shipped"
                                                  : "Planned"}
                                        </button>
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() =>
                                                void persist(
                                                    {
                                                        ...hub,
                                                        plans: hub.plans.filter(
                                                            (p) => p.id !== plan.id,
                                                        ),
                                                    },
                                                    "Plan removed.",
                                                )
                                            }
                                            className="vd-quiet-button"
                                        >
                                            Remove
                                        </button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-sm text-ink-muted">
                            No milestone plans yet. Track your updates, live
                            events, and monetization experiments here.
                        </p>
                    )}
                    <form
                        onSubmit={addPlan}
                        className="grid gap-2 border-t border-line-subtle pt-3"
                    >
                        <input
                            type="text"
                            value={planTitle}
                            onChange={(e) => setPlanTitle(e.target.value)}
                            placeholder="Plan title (e.g. Starter Pack rework)"
                            maxLength={140}
                            required
                            className="auth-field min-h-(--vd-target) px-3 text-sm"
                        />
                        <textarea
                            rows={2}
                            value={planDetail}
                            onChange={(e) => setPlanDetail(e.target.value)}
                            placeholder="Notes, target metrics, or scope"
                            maxLength={600}
                            className="auth-field px-3 py-2 text-sm"
                        />
                        <ActionButton
                            type="submit"
                            busy={busy}
                            pendingLabel="Saving…"
                            className="vd-primary min-h-(--vd-target) w-fit px-4 text-sm font-semibold"
                        >
                            Add plan
                        </ActionButton>
                    </form>
                </div>
            )}

            {tab === "videos" && (
                <div className="grid gap-3">
                    {hub.videos.length ? (
                        <div className="grid gap-3 md:grid-cols-2">
                            {hub.videos.map((video) => {
                                const ytId = extractYoutubeId(video.url);
                                return (
                                    <div
                                        key={video.id}
                                        className="grid gap-2 rounded-md border border-line-subtle bg-canvas-subtle p-3"
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <strong className="truncate text-sm">
                                                {video.title}
                                            </strong>
                                            <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() =>
                                                    void persist(
                                                        {
                                                            ...hub,
                                                            videos: hub.videos.filter(
                                                                (v) =>
                                                                    v.id !==
                                                                    video.id,
                                                            ),
                                                        },
                                                        "Video removed.",
                                                    )
                                                }
                                                className="text-xs text-ink-muted hover:text-ink"
                                            >
                                                Remove
                                            </button>
                                        </div>
                                        {ytId ? (
                                            <div className="aspect-video overflow-hidden rounded-sm border border-line-subtle">
                                                <iframe
                                                    title={video.title}
                                                    src={`https://www.youtube-nocookie.com/embed/${ytId}`}
                                                    className="h-full w-full"
                                                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                                    allowFullScreen
                                                />
                                            </div>
                                        ) : /\.(?:png|jpe?g|webp|gif)(?:\?|$)/i.test(video.url) ? (
                                            <div className="vd-frame">
                                                <img
                                                    src={video.url}
                                                    alt={video.title}
                                                    loading="lazy"
                                                />
                                            </div>
                                        ) : (
                                            <a
                                                href={video.url}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="text-xs underline break-anywhere"
                                            >
                                                {video.url}
                                            </a>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <p className="text-sm text-ink-muted">
                            Add YouTube devlogs, playtest recordings, or
                            competitor breakdowns.
                        </p>
                    )}
                    <form
                        onSubmit={addVideo}
                        className="grid gap-3 border-t border-line-subtle pt-3"
                    >
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-control-line bg-canvas-subtle px-3 py-2">
                            <input
                                ref={photoInputRef}
                                type="file"
                                className="hidden"
                                accept={PHOTO_ACCEPT}
                                onChange={(e) => void handleStudioMediaUpload(e, "image")}
                            />
                            <input
                                ref={modelInputRef}
                                type="file"
                                className="hidden"
                                accept={MODEL_ACCEPT}
                                onChange={(e) => void handleStudioMediaUpload(e, "model")}
                            />
                            <span className="text-xs text-ink-muted">
                                Upload photos or 3D models directly (up to 10 MB free).
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    disabled={uploadingMedia || busy}
                                    onClick={() => photoInputRef.current?.click()}
                                    className="vd-quiet-button"
                                >
                                    <VdIcon name="image" size={14} />
                                    <span>Upload photo (≤ 10 MB)</span>
                                </button>
                                <button
                                    type="button"
                                    disabled={uploadingMedia || busy}
                                    onClick={() => modelInputRef.current?.click()}
                                    className="vd-quiet-button"
                                >
                                    <VdIcon name="model3d" size={14} />
                                    <span>Upload 3D model (≤ 10 MB)</span>
                                </button>
                            </div>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
                            <input
                                type="text"
                                value={videoTitle}
                                onChange={(e) => setVideoTitle(e.target.value)}
                                placeholder="Media title"
                                maxLength={140}
                                className="auth-field min-h-(--vd-target) px-3 text-sm"
                            />
                            <input
                                type="text"
                                value={videoUrl}
                                onChange={(e) => setVideoUrl(e.target.value)}
                                placeholder="https://youtube.com/... or uploaded file URL"
                                maxLength={300}
                                required
                                className="auth-field min-h-(--vd-target) px-3 text-sm"
                            />
                            <ActionButton
                                type="submit"
                                busy={busy || uploadingMedia}
                                pendingLabel="Saving…"
                                className="vd-primary min-h-(--vd-target) px-4 text-sm font-semibold"
                            >
                                Add media
                            </ActionButton>
                        </div>
                    </form>
                </div>
            )}

            {tab === "pm" && (
                <div className="grid gap-5">
                    <div className="grid gap-3 rounded-md border border-line-subtle bg-canvas-subtle p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="grid gap-0.5">
                                <strong className="flex items-center gap-2 text-sm">
                                    <VdIcon name="shield" size={16} />
                                    <span>Project Credits & Task Escrow</span>
                                </strong>
                                <p className="text-xs text-ink-muted">
                                    Money releases to the developer only after both sides confirm completion. Refunds require a moderator check.
                                </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                                <span className="rounded-full border border-(--vd-success-border) bg-(--vd-success-surface) px-2.5 py-1 font-semibold text-(--vd-success-text)">
                                    Credits: ${(hub.creditsUsd ?? 0).toLocaleString("en-US")}
                                </span>
                                <span className="rounded-full border border-line-subtle bg-surface px-2.5 py-1 text-ink-muted">
                                    In escrow: $
                                    {(hub.escrowTasks ?? [])
                                        .filter((t) => t.status === "escrow" || t.status === "mod_review")
                                        .reduce((sum, t) => sum + t.amountUsd, 0)
                                        .toLocaleString("en-US")}
                                </span>
                                <span className="rounded-full border border-line-subtle bg-surface px-2.5 py-1 text-ink-muted">
                                    Paid: $
                                    {(hub.escrowTasks ?? [])
                                        .filter((t) => t.status === "released")
                                        .reduce((sum, t) => sum + t.amountUsd, 0)
                                        .toLocaleString("en-US")}
                                </span>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-3 text-xs text-ink-muted">
                            <span>
                                Live Stripe payments are required to charge VinDevs Credits. Use <strong className="text-ink">+</strong> next to any member on the right rail to allocate credits & sign an E-Contract.
                            </span>
                            {onOpenChargeModal && (
                                <button
                                    type="button"
                                    onClick={onOpenChargeModal}
                                    className="vd-primary inline-flex min-h-8 items-center justify-center rounded-full px-3.5 text-xs font-semibold"
                                >
                                    Charge VinDevs Credits
                                </button>
                            )}
                        </div>

                        {(hub.escrowTasks ?? []).length > 0 && (
                            <ul className="divide-y divide-line-subtle rounded-md border border-line-subtle bg-surface px-3">
                                {(hub.escrowTasks ?? []).map((item) => {
                                    const badgeClass =
                                        item.status === "released"
                                            ? "border-(--vd-success-border) bg-(--vd-success-surface) text-(--vd-success-text)"
                                            : item.status === "mod_review"
                                              ? "border-(--vd-danger-border) bg-(--vd-danger-surface) text-(--vd-danger-text)"
                                              : item.status === "refunded"
                                                ? "border-line-subtle bg-canvas-subtle text-ink-muted"
                                                : "border-amber-500/35 bg-amber-500/15 text-amber-300";
                                    const badgeText =
                                        item.status === "released"
                                            ? "Paid (Both approved)"
                                            : item.status === "mod_review"
                                              ? "Moderator review"
                                              : item.status === "refunded"
                                                ? "Refunded"
                                                : "In escrow";
                                    return (
                                        <li
                                            key={item.id}
                                            className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                                        >
                                            <div className="grid min-w-0 gap-0.5">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <strong className="break-anywhere">
                                                        {item.taskTitle}
                                                    </strong>
                                                    <span
                                                        className={`inline-flex h-6 shrink-0 items-center justify-center rounded-full border px-2.5 text-[11px] font-semibold leading-none ${badgeClass}`}
                                                    >
                                                        {badgeText}
                                                    </span>
                                                </div>
                                                <span className="text-xs text-ink-muted tabular-nums">
                                                    Dev: {item.developerName} · ${item.amountUsd.toLocaleString("en-US")}
                                                </span>
                                            </div>
                                            {item.status === "escrow" && (
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        disabled={busy}
                                                        onClick={() =>
                                                            toggleEscrowApproval(item.id, "founder")
                                                        }
                                                        className={
                                                            item.founderApproved
                                                                ? "vd-primary inline-flex min-h-8 items-center px-2.5 text-xs font-semibold"
                                                                : "vd-quiet-button !min-h-8 !px-2.5 text-xs"
                                                        }
                                                    >
                                                        {item.founderApproved
                                                            ? "✓ Founder done"
                                                            : "Founder mark done"}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={busy}
                                                        onClick={() =>
                                                            toggleEscrowApproval(item.id, "developer")
                                                        }
                                                        className={
                                                            item.developerApproved
                                                                ? "vd-primary inline-flex min-h-8 items-center px-2.5 text-xs font-semibold"
                                                                : "vd-quiet-button !min-h-8 !px-2.5 text-xs"
                                                        }
                                                    >
                                                        {item.developerApproved
                                                            ? "✓ Dev done"
                                                            : "Dev mark done"}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={busy}
                                                        onClick={() =>
                                                            requestEscrowModReview(item.id)
                                                        }
                                                        className="vd-quiet-button !min-h-8 !px-2.5 text-xs text-ink-muted"
                                                    >
                                                        Mod review
                                                    </button>
                                                    {onOpenContractModal && (
                                                        <button
                                                            type="button"
                                                            onClick={() => onOpenContractModal(item)}
                                                            className="vd-quiet-button !min-h-8 !px-2.5 text-xs"
                                                        >
                                                            {item.contract?.signedAt
                                                                ? "E-Contract ✓"
                                                                : "Sign E-Contract"}
                                                        </button>
                                                    )}
                                                    {projectId && (
                                                        <a
                                                            href={`/api/workspaces/game-projects/document-pdf?projectId=${encodeURIComponent(projectId)}&escrowId=${encodeURIComponent(item.id)}&kind=invoice`}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                            className="vd-quiet-button !min-h-8 !px-2.5 text-xs"
                                                        >
                                                            Invoice PDF
                                                        </a>
                                                    )}
                                                </div>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}

                        <form
                            onSubmit={createEscrowTask}
                            className="grid gap-2 sm:grid-cols-[1.4fr_1fr_0.7fr_auto]"
                        >
                            <input
                                type="text"
                                value={escrowTitle}
                                onChange={(e) => setEscrowTitle(e.target.value)}
                                placeholder="Task (e.g. Combat VFX system)"
                                maxLength={140}
                                required
                                className="auth-field px-3 text-sm"
                            />
                            <input
                                type="text"
                                list="studio-team-devs"
                                value={escrowDeveloper}
                                onChange={(e) => setEscrowDeveloper(e.target.value)}
                                placeholder="Developer name"
                                maxLength={80}
                                required
                                className="auth-field px-3 text-sm"
                            />
                            <datalist id="studio-team-devs">
                                {hub.team.map((m) => (
                                    <option key={m.id} value={m.name} />
                                ))}
                            </datalist>
                            <input
                                type="number"
                                min="1"
                                value={escrowAmount}
                                onChange={(e) => setEscrowAmount(e.target.value)}
                                placeholder="Amount ($)"
                                required
                                className="auth-field px-3 text-sm"
                            />
                            <ActionButton
                                type="submit"
                                busy={busy}
                                pendingLabel="Funding…"
                                className="vd-primary min-h-(--vd-target) px-4 text-sm font-semibold"
                            >
                                Fund task
                            </ActionButton>
                        </form>
                    </div>

                    <div className="grid gap-3 border-t border-line-subtle pt-4">
                        <div className="flex items-center justify-between gap-2">
                            <strong className="flex items-center gap-2 text-sm">
                                <VdIcon name="budget" size={16} />
                                <span>Studio Budget Tracker</span>
                            </strong>
                            <span className="text-xs text-ink-muted tabular-nums">
                                Spent $
                                {(hub.budget ?? [])
                                    .reduce((sum, b) => sum + b.spentUsd, 0)
                                    .toLocaleString("en-US")}{" "}
                                / $
                                {(hub.budget ?? [])
                                    .reduce((sum, b) => sum + b.allocatedUsd, 0)
                                    .toLocaleString("en-US")}
                            </span>
                        </div>
                        {(hub.budget ?? []).length > 0 && (
                            <ul className="divide-y divide-line-subtle rounded-md border border-line-subtle px-3">
                                {(hub.budget ?? []).map((item) => {
                                    const pct = item.allocatedUsd
                                        ? Math.min(
                                              100,
                                              Math.round(
                                                  (item.spentUsd /
                                                      item.allocatedUsd) *
                                                      100,
                                              ),
                                          )
                                        : 0;
                                    return (
                                        <li
                                            key={item.id}
                                            className="grid gap-1.5 py-2.5 text-sm"
                                        >
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <strong>{item.label}</strong>
                                                <div className="flex items-center gap-3">
                                                    <span className="text-xs text-ink-muted tabular-nums">
                                                        ${item.spentUsd.toLocaleString("en-US")} / $
                                                        {item.allocatedUsd.toLocaleString("en-US")} ({pct}%)
                                                    </span>
                                                    <button
                                                        type="button"
                                                        disabled={busy}
                                                        onClick={() =>
                                                            void persist(
                                                                {
                                                                    ...hub,
                                                                    budget: (hub.budget ?? []).filter(
                                                                        (b) => b.id !== item.id,
                                                                    ),
                                                                },
                                                                "Budget line removed.",
                                                            )
                                                        }
                                                        className="text-xs text-ink-muted hover:text-ink"
                                                    >
                                                        Remove
                                                    </button>
                                                </div>
                                            </div>
                                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas-subtle">
                                                <div
                                                    className="h-full bg-accent"
                                                    style={{ width: `${pct}%` }}
                                                />
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                        <form
                            onSubmit={addBudgetItem}
                            className="grid gap-2 sm:grid-cols-[1.4fr_1fr_1fr_auto]"
                        >
                            <input
                                type="text"
                                value={budgetLabel}
                                onChange={(e) => setBudgetLabel(e.target.value)}
                                placeholder="Category (e.g. VFX, Ads, QA)"
                                maxLength={100}
                                required
                                className="auth-field px-3 text-sm"
                            />
                            <input
                                type="number"
                                min="0"
                                value={budgetAllocated}
                                onChange={(e) => setBudgetAllocated(e.target.value)}
                                placeholder="Budget ($)"
                                className="auth-field px-3 text-sm"
                            />
                            <input
                                type="number"
                                min="0"
                                value={budgetSpent}
                                onChange={(e) => setBudgetSpent(e.target.value)}
                                placeholder="Spent ($)"
                                className="auth-field px-3 text-sm"
                            />
                            <ActionButton
                                type="submit"
                                busy={busy}
                                pendingLabel="Saving…"
                                className="vd-primary min-h-(--vd-target) px-4 text-sm font-semibold"
                            >
                                Add
                            </ActionButton>
                        </form>
                    </div>

                    <div className="grid gap-3 border-t border-line-subtle pt-4">
                        <strong className="flex items-center gap-2 text-sm">
                            <VdIcon name="alert" size={16} />
                            <span>Project Risks & Blockers</span>
                        </strong>
                        {(hub.risks ?? []).length > 0 && (
                            <ul className="divide-y divide-line-subtle rounded-md border border-line-subtle px-3">
                                {(hub.risks ?? []).map((risk) => {
                                    const riskBadgeClass =
                                        risk.severity === "high"
                                            ? "border-(--vd-danger-border) bg-(--vd-danger-surface) text-(--vd-danger-text)"
                                            : risk.severity === "low"
                                              ? "border-(--vd-success-border) bg-(--vd-success-surface) text-(--vd-success-text)"
                                              : "border-amber-500/35 bg-amber-500/15 text-amber-300";
                                    return (
                                        <li
                                            key={risk.id}
                                            className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                                        >
                                            <div className="grid gap-0.5">
                                                <div className="flex items-center gap-2.5">
                                                    <strong>{risk.title}</strong>
                                                    <span
                                                        className={`inline-flex h-6 shrink-0 items-center justify-center rounded-full border px-2.5 text-[11px] font-semibold uppercase leading-none tracking-wide ${riskBadgeClass}`}
                                                    >
                                                        {risk.severity}
                                                    </span>
                                                </div>
                                                {risk.mitigation && (
                                                    <p className="text-xs text-ink-muted">
                                                        {risk.mitigation}
                                                    </p>
                                                )}
                                            </div>
                                            <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() =>
                                                    void persist(
                                                        {
                                                            ...hub,
                                                            risks: (hub.risks ?? []).filter(
                                                                (r) => r.id !== risk.id,
                                                            ),
                                                        },
                                                        "Risk removed.",
                                                    )
                                                }
                                                className="vd-quiet-button !min-h-8 !px-2.5 text-xs"
                                            >
                                                Resolve
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                        <form onSubmit={addRiskItem} className="grid gap-2">
                            <div className="grid items-center gap-2 sm:grid-cols-[1.5fr_auto]">
                                <input
                                    type="text"
                                    value={riskTitle}
                                    onChange={(e) => setRiskTitle(e.target.value)}
                                    placeholder="Risk or blocker (e.g. DataStore throttle on launch)"
                                    maxLength={140}
                                    required
                                    className="auth-field px-3 text-sm"
                                />
                                <div className="vd-segmented">
                                    {(["low", "medium", "high"] as const).map((level) => {
                                        const active = riskSeverity === level;
                                        const levelTone = !active
                                            ? ""
                                            : level === "high"
                                              ? "!bg-(--vd-danger-surface) !text-(--vd-danger-text)"
                                              : level === "low"
                                                ? "!bg-(--vd-success-surface) !text-(--vd-success-text)"
                                                : "!bg-amber-500/20 !text-amber-300";
                                        return (
                                            <button
                                                key={level}
                                                type="button"
                                                aria-pressed={active}
                                                onClick={() => setRiskSeverity(level)}
                                                className={`vd-segmented__item capitalize ${levelTone}`}
                                            >
                                                {level}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                            <input
                                type="text"
                                value={riskMitigation}
                                onChange={(e) => setRiskMitigation(e.target.value)}
                                placeholder="Mitigation plan"
                                maxLength={400}
                                className="auth-field px-3 text-sm"
                            />
                            <ActionButton
                                type="submit"
                                busy={busy}
                                pendingLabel="Logging…"
                                className="vd-quiet-button"
                            >
                                Log risk
                            </ActionButton>
                        </form>
                    </div>
                </div>
            )}

            {tab === "mcp" && (
                <div className="grid gap-4">
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            void persist(hub, "MCP settings saved.");
                        }}
                        className="grid gap-3"
                    >
                        <label className="grid gap-1 text-sm font-medium">
                            MCP Server Endpoint URL
                            <input
                                type="url"
                                value={hub.mcpServerUrl}
                                onChange={(e) =>
                                    setHub({ ...hub, mcpServerUrl: e.target.value })
                                }
                                placeholder="https://mcp.yourstudio.com/sse"
                                maxLength={300}
                                className="auth-field min-h-(--vd-target) px-3 text-sm"
                            />
                        </label>
                        <label className="grid gap-1 text-sm font-medium">
                            AI Context & Instructions
                            <textarea
                                rows={3}
                                value={hub.mcpNotes}
                                onChange={(e) =>
                                    setHub({ ...hub, mcpNotes: e.target.value })
                                }
                                placeholder="Describe what tools, telemetry, or design rules your MCP server exposes to the AI."
                                maxLength={1500}
                                className="auth-field px-3 py-2 text-sm"
                            />
                        </label>
                        <ActionButton
                            type="submit"
                            busy={busy}
                            pendingLabel="Saving…"
                            className="vd-primary min-h-(--vd-target) w-fit px-4 text-sm font-semibold"
                        >
                            Save MCP config
                        </ActionButton>
                    </form>

                    <div className="grid gap-2 border-t border-line-subtle pt-3">
                        <strong className="text-sm">Competitor games</strong>
                        {hub.competitors.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                                {hub.competitors.map((item, idx) => (
                                    <span
                                        key={`${item}-${idx}`}
                                        className="inline-flex items-center gap-2 rounded-sm border border-line-subtle bg-canvas-subtle px-2.5 py-1 text-xs"
                                    >
                                        {item}
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() =>
                                                void persist(
                                                    {
                                                        ...hub,
                                                        competitors:
                                                            hub.competitors.filter(
                                                                (_, i) => i !== idx,
                                                            ),
                                                    },
                                                    "Competitor removed.",
                                                )
                                            }
                                            aria-label={`Remove ${item}`}
                                            className="text-ink-muted hover:text-ink"
                                        >
                                            ×
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}
                        <div className="flex gap-2">
                            <input
                                type="text"
                                value={competitor}
                                onChange={(e) => setCompetitor(e.target.value)}
                                placeholder="Steam, Epic Games, or Roblox store link / game ID"
                                maxLength={160}
                                className="auth-field min-h-(--vd-target) min-w-0 flex-1 px-3 text-sm"
                            />
                            <button
                                type="button"
                                disabled={busy || !competitor.trim()}
                                onClick={addCompetitor}
                                className="vd-quiet-button"
                            >
                                Add competitor
                            </button>
                        </div>
                    </div>

                    <div className="grid gap-2 border-t border-line-subtle pt-3">
                        <strong className="text-sm">Knowledge base & docs</strong>
                        {hub.knowledgeLinks.length > 0 && (
                            <ul className="divide-y divide-line-subtle rounded-md border border-line-subtle px-3">
                                {hub.knowledgeLinks.map((link) => (
                                    <li
                                        key={link.id}
                                        className="flex items-center justify-between gap-2 py-2 text-sm"
                                    >
                                        <a
                                            href={link.url}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="underline break-anywhere"
                                        >
                                            {link.title}
                                        </a>
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() =>
                                                void persist(
                                                    {
                                                        ...hub,
                                                        knowledgeLinks:
                                                            hub.knowledgeLinks.filter(
                                                                (k) =>
                                                                    k.id !== link.id,
                                                            ),
                                                    },
                                                    "Link removed.",
                                                )
                                            }
                                            className="text-xs text-ink-muted hover:text-ink"
                                        >
                                            Remove
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <div className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
                            <input
                                type="text"
                                value={kbTitle}
                                onChange={(e) => setKbTitle(e.target.value)}
                                placeholder="Doc title (e.g. GDD, Economy Sheet)"
                                maxLength={140}
                                className="auth-field min-h-(--vd-target) px-3 text-sm"
                            />
                            <input
                                type="url"
                                value={kbUrl}
                                onChange={(e) => setKbUrl(e.target.value)}
                                placeholder="https://..."
                                maxLength={300}
                                className="auth-field min-h-(--vd-target) px-3 text-sm"
                            />
                            <button
                                type="button"
                                disabled={busy || !kbTitle.trim() || !kbUrl.trim()}
                                onClick={addKnowledgeLink}
                                className="vd-quiet-button"
                            >
                                Add link
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {error && (
                <p role="alert" className="text-sm text-(--vd-danger-text)">
                    {error}
                </p>
            )}
        </section>
    );
}
