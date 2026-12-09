"use client";

import { SelectField } from "../../../components/select-field";

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ActionButton } from "../../../components/action-button";
import { AppLink } from "../../../components/app-link";
import { VdIcon } from "../../../components/icons";
import { PHOTO_ACCEPT, uploadStandardFile } from "../../../lib/media-upload";

export type MarketplaceCreateData = {
    state: "verify-roblox" | "muted" | "accept-terms" | "ready";
    mute: { until: string | null; reason: string | null } | null;
    defaultCategory: string;
    guildOptions: Array<{ value: string; label: string }>;
    categoryOptions: Array<{ value: string; label: string }>;
    roleOptions: Array<{ value: string; label: string }>;
};

const RULES = [
    "Only post work you own or are authorized to offer.",
    "Be clear about payment, scope, and availability.",
    "Listings are reviewed by staff before publishing.",
    "Reply promptly if reviewers ask a follow-up question.",
    "Follow Roblox Community Standards and Discord Terms.",
];

export function MarketplaceCreateStudio({
    data,
}: {
    data: MarketplaceCreateData;
}) {
    const router = useRouter();
    const categories = data.categoryOptions.filter((opt) => opt.value);
    const roles = data.roleOptions.filter((opt) => opt.value);

    const [accepting, setAccepting] = useState(false);
    const [category, setCategory] = useState(
        data.defaultCategory || categories[0]?.value || "hiring",
    );
    const [role, setRole] = useState(roles[0]?.value || "");
    const [sourceGuildId, setSourceGuildId] = useState("");
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [paymentMethod, setPaymentMethod] = useState<
        "USD" | "Robux" | "Revenue Share"
    >("USD");
    const [paymentAmount, setPaymentAmount] = useState("");
    const [imageUrl, setImageUrl] = useState("");
    const [portfolioUrl, setPortfolioUrl] = useState("");
    const [uploadingImage, setUploadingImage] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");
    const photoInputRef = useRef<HTMLInputElement>(null);

    async function acceptTerms() {
        if (accepting) return;
        setAccepting(true);
        setError("");
        try {
            const response = await fetch("/api/marketplace/terms", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({}),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.success) {
                throw new Error(
                    payload?.error ?? "Could not save terms acceptance.",
                );
            }
            router.refresh();
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not accept terms.",
            );
            setAccepting(false);
        }
    }

    async function handlePhotoUpload(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setError("");
        setUploadingImage(true);
        try {
            const uploaded = await uploadStandardFile(file, "image");
            const absoluteUrl = new URL(
                uploaded.url,
                window.location.origin,
            ).toString();
            setImageUrl(absoluteUrl);
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not upload image.",
            );
        } finally {
            setUploadingImage(false);
        }
    }

    async function submitListing(event: FormEvent) {
        event.preventDefault();
        if (submitting) return;
        setError("");
        setSubmitting(true);
        try {
            const cleanAmount = paymentAmount.trim();
            const response = await fetch("/api/marketplace", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: title.trim(),
                    description: description.trim(),
                    category,
                    role,
                    audience: "c2c",
                    paymentMethod,
                    paymentUsd: paymentMethod === "USD" ? cleanAmount : "",
                    paymentRobux: paymentMethod === "Robux" ? cleanAmount : "",
                    paymentPercentage:
                        paymentMethod === "Revenue Share" ? cleanAmount : "",
                    sourceGuildId,
                    imageUrl: imageUrl.trim(),
                    portfolioUrl: portfolioUrl.trim(),
                }),
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || !payload?.success) {
                throw new Error(
                    payload?.error ?? "Could not publish marketplace listing.",
                );
            }
            router.push("/marketplace");
            router.refresh();
        } catch (reason) {
            setError(
                reason instanceof Error
                    ? reason.message
                    : "Could not publish marketplace listing.",
            );
            setSubmitting(false);
        }
    }

    if (data.state === "accept-terms") {
        return (
            <section className="vd-card grid max-w-2xl gap-5 p-6">
                <div className="grid gap-1">
                    <div className="flex items-center gap-2 text-accent-text">
                        <VdIcon name="shield" size={18} />
                        <span className="text-xs font-semibold uppercase tracking-wide">
                            Before you post
                        </span>
                    </div>
                    <h2 className="!text-xl">Agree to marketplace rules</h2>
                    <p className="text-sm text-ink-muted">
                        Read these quick guidelines before posting a job or
                        offering your services.
                    </p>
                </div>

                <ul className="grid gap-2.5 rounded-lg border border-line-subtle bg-canvas-subtle p-4 text-sm text-ink">
                    {RULES.map((rule) => (
                        <li key={rule} className="flex items-start gap-2.5">
                            <span className="mt-0.5 text-(--vd-success-text)">
                                <VdIcon name="check" size={15} />
                            </span>
                            <span>{rule}</span>
                        </li>
                    ))}
                </ul>

                {error && (
                    <p role="alert" className="text-sm text-(--vd-danger-text)">
                        {error}
                    </p>
                )}

                <div className="flex flex-wrap items-center gap-3">
                    <AppLink href="/legal/terms" className="vd-quiet-button">
                        Read full terms
                    </AppLink>
                    <ActionButton
                        type="button"
                        busy={accepting}
                        pendingLabel="Saving…"
                        onClick={() => void acceptTerms()}
                        className="vd-primary min-h-(--vd-target) px-5 text-sm font-semibold"
                    >
                        I agree &amp; continue
                    </ActionButton>
                </div>
            </section>
        );
    }

    if (data.state === "verify-roblox") {
        return (
            <section className="vd-card grid max-w-xl gap-4 p-6">
                <div className="flex items-center gap-3">
                    <span className="grid size-10 place-items-center rounded-md border border-line-subtle bg-canvas-subtle">
                        <img
                            src="/brand-icons/roblox.svg"
                            alt=""
                            width={20}
                            height={20}
                        />
                    </span>
                    <div className="grid gap-0.5">
                        <h2 className="!text-lg">Verify your Roblox account</h2>
                        <p className="text-sm text-ink-muted">
                            Connect your Roblox account in Profile before
                            publishing marketplace listings.
                        </p>
                    </div>
                </div>
                <AppLink
                    href="/profile"
                    className="vd-primary inline-flex min-h-(--vd-target) w-fit items-center gap-2 px-4 text-sm font-semibold"
                >
                    <span>Open profile &amp; connect Roblox</span>
                    <VdIcon name="external" size={14} />
                </AppLink>
            </section>
        );
    }

    if (data.state === "muted") {
        return (
            <section className="vd-card grid max-w-xl gap-2 border-(--vd-danger-border) bg-(--vd-danger-surface) p-6 text-sm text-(--vd-danger-text)">
                <strong className="text-base">
                    Publishing temporarily paused
                </strong>
                <p>
                    {data.mute?.reason ||
                        "Marketplace posting is temporarily muted on your account."}
                </p>
                {data.mute?.until && (
                    <p className="text-xs opacity-90">
                        Until: {data.mute.until}
                    </p>
                )}
            </section>
        );
    }

    return (
        <form
            onSubmit={submitListing}
            className="vd-card grid max-w-3xl gap-5 p-6"
        >
            <div className="grid gap-1.5">
                <span className="text-sm font-medium">Listing category</span>
                <div className="vd-segmented flex-wrap">
                    {categories.map((opt) => (
                        <button
                            key={opt.value}
                            type="button"
                            aria-pressed={category === opt.value}
                            onClick={() => setCategory(opt.value)}
                            className="vd-segmented__item"
                        >
                            {opt.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                    name="role"
                    label="Specialty / Role"
                    value={role}
                    onChange={setRole}
                    options={roles}
                />
                <SelectField
                    name="sourceGuildId"
                    label="Discord Server"
                    value={sourceGuildId}
                    onChange={setSourceGuildId}
                    options={data.guildOptions}
                />
            </div>

            <label className="grid gap-1 text-sm font-medium">
                <span>Title (6–50 characters)</span>
                <input
                    type="text"
                    required
                    minLength={6}
                    maxLength={50}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Senior Combat Scripter for Anime RPG"
                    className="auth-field px-3 text-base"
                />
            </label>

            <label className="grid gap-1 text-sm font-medium">
                <span>Details (20–2,048 characters)</span>
                <textarea
                    required
                    minLength={20}
                    maxLength={2048}
                    rows={5}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Describe scope, timeline, requirements, and what to send when applying."
                    className="auth-field px-3 py-2 text-base"
                />
            </label>

            <div className="grid gap-2">
                <span className="text-sm font-medium">Budget / Payment</span>
                <div className="flex flex-wrap items-center gap-2">
                    <div className="vd-segmented">
                        {(["USD", "Robux", "Revenue Share"] as const).map(
                            (method) => (
                                <button
                                    key={method}
                                    type="button"
                                    aria-pressed={paymentMethod === method}
                                    onClick={() => setPaymentMethod(method)}
                                    className="vd-segmented__item"
                                >
                                    {method}
                                </button>
                            ),
                        )}
                    </div>
                    <input
                        type="text"
                        required
                        maxLength={40}
                        value={paymentAmount}
                        onChange={(e) => setPaymentAmount(e.target.value)}
                        placeholder={
                            paymentMethod === "USD"
                                ? "e.g. $250 - $500"
                                : paymentMethod === "Robux"
                                  ? "e.g. 35,000 R$"
                                  : "e.g. 15% - 25%"
                        }
                        className="auth-field min-w-0 flex-1 px-3 text-sm"
                    />
                </div>
            </div>

            <div className="grid gap-3 border-t border-line-subtle pt-4 sm:grid-cols-2">
                <div className="grid gap-1.5 text-sm font-medium">
                    <span>Cover image (optional, ≤ 10 MB free)</span>
                    <div className="flex flex-wrap gap-2">
                        <input
                            ref={photoInputRef}
                            type="file"
                            accept={PHOTO_ACCEPT}
                            className="hidden"
                            onChange={(e) => void handlePhotoUpload(e)}
                        />
                        <input
                            type="url"
                            value={imageUrl}
                            onChange={(e) => setImageUrl(e.target.value)}
                            placeholder="https://... or upload"
                            className="auth-field min-w-0 flex-1 px-3 text-sm"
                        />
                        <button
                            type="button"
                            disabled={uploadingImage || submitting}
                            onClick={() => photoInputRef.current?.click()}
                            className="vd-quiet-button"
                        >
                            <VdIcon name="upload" size={14} />
                            <span>
                                {uploadingImage ? "Uploading…" : "Upload"}
                            </span>
                        </button>
                    </div>
                </div>

                <label className="grid gap-1.5 text-sm font-medium">
                    <span>Portfolio link (optional)</span>
                    <input
                        type="url"
                        value={portfolioUrl}
                        onChange={(e) => setPortfolioUrl(e.target.value)}
                        placeholder="https://vindevs.xyz/portfolios/..."
                        className="auth-field px-3 text-sm"
                    />
                </label>
            </div>

            {error && (
                <p role="alert" className="text-sm text-(--vd-danger-text)">
                    {error}
                </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-4">
                <AppLink href="/marketplace" className="vd-quiet-button">
                    Cancel
                </AppLink>
                <ActionButton
                    type="submit"
                    busy={submitting || uploadingImage}
                    pendingLabel="Submitting…"
                    className="vd-primary min-h-(--vd-target) px-5 text-sm font-semibold"
                >
                    Submit for review
                </ActionButton>
            </div>
        </form>
    );
}
