"use client";

import { useState } from "react";
import type { ProfileViewData } from "@contracts/profile";
import { AppLink } from "../../components/app-link";
import { VdIcon, type VdIconName } from "../../components/icons";
import { ProfileEditor } from "./profile-editor";

type ProfileTab = "overview" | "listings" | "inventory" | "account";

const accountLinks: {
    label: string;
    detail: string;
    href: string;
    icon: VdIconName;
}[] = [
    {
        label: "Account settings",
        detail: "Update email, notification preferences, and sign-in security.",
        href: "/profile/settings",
        icon: "cpu",
    },
    {
        label: "Transactions",
        detail: "Inspect payouts, VinToken activity, and escrow history.",
        href: "/profile/transactions",
        icon: "budget",
    },
    {
        label: "Applications",
        detail: "Check pending Guild, Partner, or staff applications.",
        href: "/profile/applications",
        icon: "clipboard",
    },
];

const brandLogoPaths: Record<string, string> = {
    discord: "/brand-icons/discord.svg",
    roblox: "/brand-icons/roblox.svg",
    github: "/brand-icons/github.svg",
    google: "/brand-icons/google.svg",
    steam: "/brand-icons/steam.svg",
    epicgames: "/brand-icons/epicgames.svg",
};

export function ProfileHub({ data }: { data: ProfileViewData }) {
    const [tab, setTab] = useState<ProfileTab>("overview");

    const linkNotice =
        data.accounts.googleLinkState === "linked"
            ? { ok: true, text: "Google account connected." }
            : data.accounts.githubLinkState === "linked"
              ? { ok: true, text: "GitHub account connected." }
              : data.accounts.googleLinkState === "failed"
                ? { ok: false, text: "Could not link Google account. Try again." }
                : data.accounts.githubLinkState === "failed"
                  ? { ok: false, text: "Could not link GitHub account. Try again." }
                  : null;

    const tabs: {
        key: ProfileTab;
        label: string;
        icon: VdIconName;
        count?: number;
    }[] = [
        { key: "overview", label: "Overview", icon: "users" },
        {
            key: "listings",
            label: "Listings & Saved",
            icon: "marketplace",
            count:
                data.marketplace.postStudio.length +
                data.marketplace.bookmarks.length,
        },
        {
            key: "inventory",
            label: "Inventory",
            icon: "sparkles",
            count: data.decorations.owned.length + data.classes.length,
        },
        { key: "account", label: "Account", icon: "cpu" },
    ];

    return (
        <div className="grid gap-6">
            {linkNotice && (
                <div
                    role="status"
                    className={`flex items-center gap-2 rounded-lg border px-4 py-3 text-sm font-medium ${
                        linkNotice.ok
                            ? "border-(--vd-success-border) bg-(--vd-success-surface) text-(--vd-success-text)"
                            : "border-(--vd-danger-border) bg-(--vd-danger-surface) text-(--vd-danger-text)"
                    }`}
                >
                    <VdIcon
                        name={linkNotice.ok ? "check" : "alert"}
                        size={16}
                    />
                    <span>{linkNotice.text}</span>
                </div>
            )}

            <div
                className="vd-segmented flex-wrap"
                role="tablist"
                aria-label="Profile sections"
            >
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
                            {typeof item.count === "number"
                                ? ` (${item.count})`
                                : ""}
                        </span>
                    </button>
                ))}
            </div>

            {tab === "overview" && (
                <div className="grid gap-6">
                    <ProfileEditor
                        initialHeadline={data.identity.headlineInput}
                        initialAbout={data.identity.aboutText}
                        portfolioStatus={data.identity.portfolioStatusLabel}
                    />

                    <section
                        className="grid gap-3"
                        aria-labelledby="profile-balance"
                    >
                        <h2
                            id="profile-balance"
                            className="flex items-center gap-2"
                        >
                            <VdIcon name="dollar" size={20} />
                            <span>Balances</span>
                        </h2>
                        <dl className="vd-card grid grid-cols-2 gap-4 p-4">
                            <div>
                                <dt className="text-sm text-ink-muted">
                                    VinTokens
                                </dt>
                                <dd className="text-lg font-semibold tabular-nums">
                                    {data.balances.vinTokensLabel}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-sm text-ink-muted">
                                    Vinyls
                                </dt>
                                <dd className="text-lg font-semibold tabular-nums">
                                    {data.balances.vinylsLabel}
                                </dd>
                            </div>
                        </dl>
                    </section>

                    <section
                        className="grid gap-3"
                        aria-labelledby="profile-accounts"
                    >
                        <h2
                            id="profile-accounts"
                            className="flex items-center gap-2"
                        >
                            <VdIcon name="link" size={20} />
                            <span>Connected accounts</span>
                        </h2>
                        <ul className="vd-card divide-y divide-line-subtle px-4">
                            {data.accounts.rows.map((row) => {
                                const brandLogo = brandLogoPaths[row.provider];
                                return (
                                    <li
                                        key={row.provider}
                                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                                    >
                                        <div className="flex min-w-0 items-center gap-3">
                                            <span className="grid size-9 shrink-0 place-items-center rounded-md border border-line-subtle bg-canvas-subtle text-ink">
                                                {brandLogo ? (
                                                    <img
                                                        src={brandLogo}
                                                        alt=""
                                                        width={18}
                                                        height={18}
                                                        className="size-[18px] object-contain"
                                                    />
                                                ) : (
                                                    <VdIcon
                                                        name="link"
                                                        size={18}
                                                    />
                                                )}
                                            </span>
                                            <div className="grid min-w-0">
                                                <strong>{row.label}</strong>
                                                <span className="break-anywhere text-xs text-ink-muted">
                                                    {row.connected
                                                        ? row.value
                                                        : "Not connected yet"}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {row.connected ? (
                                                <>
                                                    <span className="inline-flex items-center gap-1 rounded-sm border border-(--vd-success-border) bg-(--vd-success-surface) px-2.5 py-1 text-xs font-medium text-(--vd-success-text)">
                                                        <VdIcon
                                                            name="check"
                                                            size={13}
                                                        />
                                                        <span>Connected</span>
                                                    </span>
                                                    {row.href && (
                                                        <a
                                                            href={row.href}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                            className="vd-quiet-button !min-h-9 !px-3 text-xs"
                                                        >
                                                            <VdIcon
                                                                name="external"
                                                                size={14}
                                                            />
                                                            <span>Open</span>
                                                        </a>
                                                    )}
                                                </>
                                            ) : row.href ? (
                                                <a
                                                    href={row.href}
                                                    className="vd-primary inline-flex min-h-9 items-center gap-1.5 px-3 text-xs font-semibold"
                                                >
                                                    <VdIcon
                                                        name="plus"
                                                        size={14}
                                                    />
                                                    <span>
                                                        Connect {row.label}
                                                    </span>
                                                </a>
                                            ) : null}
                                        </div>
                                    </li>
                                );
                            })}
                            <li className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                                <div className="flex min-w-0 items-center gap-3">
                                    <span className="grid size-9 shrink-0 place-items-center rounded-md border border-line-subtle bg-canvas-subtle text-ink">
                                        <img
                                            src="/brand-icons/steam.svg"
                                            alt=""
                                            width={18}
                                            height={18}
                                            className="size-[18px] object-contain"
                                        />
                                    </span>
                                    <div className="grid min-w-0">
                                        <strong>Steam</strong>
                                        <span className="break-anywhere text-xs text-ink-muted">
                                            Steamworks &amp; Steam login
                                        </span>
                                    </div>
                                </div>
                                <span className="rounded-full border border-line-subtle bg-canvas-subtle px-2.5 py-0.5 text-xs font-medium text-ink-muted">
                                    Soon
                                </span>
                            </li>
                            <li className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                                <div className="flex min-w-0 items-center gap-3">
                                    <span className="grid size-9 shrink-0 place-items-center rounded-md border border-line-subtle bg-canvas-subtle text-ink">
                                        <img
                                            src="/brand-icons/epicgames.svg"
                                            alt=""
                                            width={18}
                                            height={18}
                                            className="size-[18px] object-contain"
                                        />
                                    </span>
                                    <div className="grid min-w-0">
                                        <strong>Epic Games</strong>
                                        <span className="break-anywhere text-xs text-ink-muted">
                                            Unreal Engine &amp; Epic Games Store
                                        </span>
                                    </div>
                                </div>
                                <span className="rounded-full border border-line-subtle bg-canvas-subtle px-2.5 py-0.5 text-xs font-medium text-ink-muted">
                                    Soon
                                </span>
                            </li>
                        </ul>
                    </section>
                </div>
            )}

            {tab === "listings" && (
                <div className="grid gap-6">
                    <section className="grid gap-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h2 className="flex items-center gap-2">
                                <VdIcon name="marketplace" size={20} />
                                <span>Your marketplace posts</span>
                            </h2>
                            <AppLink
                                href="/marketplace/create"
                                className="vd-primary inline-flex min-h-9 items-center gap-1.5 px-3.5 text-xs font-semibold"
                            >
                                <VdIcon name="plus" size={14} />
                                <span>Post a listing</span>
                            </AppLink>
                        </div>
                        {data.marketplace.postStudio.length > 0 ? (
                            <ul className="vd-card divide-y divide-line-subtle px-4">
                                {data.marketplace.postStudio.map((post) => (
                                    <li
                                        key={post.id}
                                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                                    >
                                        <div className="grid min-w-0 gap-0.5">
                                            <strong className="break-anywhere">
                                                {post.title || "Untitled listing"}
                                            </strong>
                                            <span className="text-xs text-ink-muted">
                                                {[
                                                    post.categoryLabel,
                                                    post.roleLabel,
                                                ]
                                                    .filter(Boolean)
                                                    .join(" · ")}
                                            </span>
                                        </div>
                                        <span className="rounded-full border border-line-subtle bg-canvas-subtle px-2.5 py-0.5 text-xs text-ink-muted">
                                            {post.overallStatus}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="vd-card p-4 text-sm text-ink-muted">
                                You have not posted any marketplace listings yet.
                            </p>
                        )}
                    </section>

                    <section className="grid gap-3">
                        <h2 className="flex items-center gap-2">
                            <VdIcon name="clipboard" size={20} />
                            <span>Saved bookmarks</span>
                        </h2>
                        {data.marketplace.bookmarks.length > 0 ? (
                            <div className="grid gap-3 sm:grid-cols-2">
                                {data.marketplace.bookmarks.map((item) => (
                                    <div
                                        key={item.id}
                                        className="vd-card grid gap-2 p-4"
                                    >
                                        <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
                                            <span>{item.eyebrow}</span>
                                            <span>{item.authorTag}</span>
                                        </div>
                                        <strong className="break-anywhere text-sm">
                                            {item.title}
                                        </strong>
                                        <div className="flex items-center justify-between gap-2 pt-1">
                                            <span className="text-xs text-ink-muted">
                                                {item.roleLabel ||
                                                    item.categoryLabel}
                                            </span>
                                            <AppLink
                                                href="/marketplace"
                                                className="vd-quiet-button !min-h-8 !px-3 text-xs"
                                            >
                                                {item.actionLabel}
                                            </AppLink>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="vd-card p-4 text-sm text-ink-muted">
                                No saved marketplace bookmarks yet.
                            </p>
                        )}
                    </section>
                </div>
            )}

            {tab === "inventory" && (
                <div className="grid gap-6">
                    <section className="grid gap-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h2 className="flex items-center gap-2">
                                <VdIcon name="cube" size={20} />
                                <span>Assets &amp; Storefront</span>
                            </h2>
                            <AppLink
                                href="/marketplace/assets"
                                className="vd-quiet-button"
                            >
                                Browse &amp; manage assets
                            </AppLink>
                        </div>
                    </section>

                    <section className="grid gap-3">
                        <h2 className="flex items-center gap-2">
                            <VdIcon name="sparkles" size={20} />
                            <span>Owned style overlays</span>
                        </h2>
                        {data.decorations.owned.length > 0 ? (
                            <div className="grid gap-3 sm:grid-cols-2">
                                {data.decorations.owned.map((deco) => (
                                    <div
                                        key={deco.id}
                                        className="vd-card grid gap-1.5 p-4"
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <strong>{deco.label}</strong>
                                            {(deco.portfolioActive ||
                                                deco.marketplaceActive) && (
                                                <span className="rounded-full border border-(--vd-success-border) bg-(--vd-success-surface) px-2 py-0.5 text-[11px] font-semibold text-(--vd-success-text)">
                                                    Active
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-xs text-ink-muted">
                                            {deco.description}
                                        </p>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="vd-card p-4 text-sm text-ink-muted">
                                No custom overlays unlocked yet.
                            </p>
                        )}
                    </section>

                    <section className="grid gap-3">
                        <h2 className="flex items-center gap-2">
                            <VdIcon name="calendar" size={20} />
                            <span>Classes &amp; sessions</span>
                        </h2>
                        {data.classes.length > 0 ? (
                            <ul className="vd-card divide-y divide-line-subtle px-4">
                                {data.classes.map((cls, idx) => (
                                    <li
                                        key={`${cls.title}-${idx}`}
                                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                                    >
                                        <div className="grid gap-0.5">
                                            <strong>{cls.title}</strong>
                                            <span className="text-xs text-ink-muted">
                                                {cls.startsAtLabel} ·{" "}
                                                {cls.locationKind}
                                            </span>
                                        </div>
                                        <span className="rounded-full border border-line-subtle bg-canvas-subtle px-2.5 py-0.5 text-xs text-ink-muted">
                                            {cls.status}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="vd-card p-4 text-sm text-ink-muted">
                                No classes or workshops scheduled right now.
                            </p>
                        )}
                    </section>
                </div>
            )}

            {tab === "account" && (
                <div className="grid gap-3 sm:grid-cols-3">
                    {accountLinks.map((item) => (
                        <AppLink
                            key={item.href}
                            href={item.href}
                            className="vd-card grid content-start gap-2 p-4 transition hover:border-line"
                        >
                            <span className="grid size-9 place-items-center rounded-md border border-line-subtle bg-canvas-subtle text-accent-text">
                                <VdIcon name={item.icon} size={18} />
                            </span>
                            <strong className="text-sm text-ink">
                                {item.label}
                            </strong>
                            <p className="text-xs text-ink-muted">
                                {item.detail}
                            </p>
                        </AppLink>
                    ))}
                </div>
            )}
        </div>
    );
}
