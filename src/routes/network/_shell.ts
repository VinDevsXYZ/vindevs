// Shared chrome for every /network surface.
//
// Underscore-prefixed, so the lazy file router ignores it as a route. Its job
// is to make sure the landing page, the application form, the directory, a
// member profile and the dashboard are visibly one feature: one stylesheet
// link, one page wrapper, one section primitive, one status chip.

import type { Request } from "express";
import type {
    NetworkApplicationStatus,
    NetworkMember,
    NetworkTier,
} from "@/../generated/prisma";

import {
    APPLICATION_STATUS_LABELS,
    NETWORK_ASSET_VERSION,
} from "@/services/GuildNetworkService";
import { escapeHtml } from "@/utils/render";

/**
 * The page stylesheet link.
 *
 * Rendered inside the page BODY, not via `headExtra`. Every real route in this
 * codebase does it this way and it is what puts the file after light-mode.css
 * in the cascade, despite what render.ts's own comment claims, headExtra in
 * practice carries only JSON-LD islands.
 */
export const networkStylesheet = `<link rel="stylesheet" href="/ux/network.css?v=${NETWORK_ASSET_VERSION}" />`;

export const networkScript = `<script src="/ux/network.js?v=${NETWORK_ASSET_VERSION}" defer></script>`;

export const page = (body: string) =>
    `${networkStylesheet}<div class="vn-page">${body}</div>`;

export const section = (input: {
    id?: string;
    title: string;
    lede?: string;
    actions?: string;
    body: string;
}) => `
    <section class="vn-section"${input.id ? ` id="${escapeHtml(input.id)}"` : ""}>
        <div class="vn-section__head">
            <div class="vn-section__heading">
                <h2 class="vn-section__title">${escapeHtml(input.title)}</h2>
                ${
                    input.lede
                        ? `<p class="vn-section__lede">${escapeHtml(input.lede)}</p>`
                        : ""
                }
            </div>
            ${
                input.actions
                    ? `<div class="vn-section__actions">${input.actions}</div>`
                    : ""
            }
        </div>
        ${input.body}
    </section>
`;

export const banner = (input: {
    tone?: "info" | "error" | "success" | "warning";
    title: string;
    body?: string;
}) => `
    <div class="vn-banner${input.tone && input.tone !== "info" ? ` vn-banner--${input.tone}` : ""}"${
        input.tone === "error" ? ' role="alert"' : ""
    }>
        <p class="vn-banner__title">${escapeHtml(input.title)}</p>
        ${input.body ? `<p class="vn-banner__body">${escapeHtml(input.body)}</p>` : ""}
    </div>
`;

export const empty = (input: { title: string; body: string }) => `
    <div class="vn-empty">
        <p class="vn-empty__title">${escapeHtml(input.title)}</p>
        <p class="vn-empty__body">${escapeHtml(input.body)}</p>
    </div>
`;

export const chip = (
    label: string,
    tone?: "partner" | "verified" | "pending" | "danger",
) =>
    `<span class="vn-chip${tone ? ` vn-chip--${tone}` : ""}">${escapeHtml(label)}</span>`;

/**
 * The three chips a community can carry, in one place so the directory, the
 * profile and the dashboard never disagree about what a status looks like.
 *
 * Order matters: Partner (a subscription) is rendered AFTER Verified (a check
 * VinDevs performed), so the paid status never leads. These communicate
 * different things and the UI must not let one imply the other.
 */
export const memberChips = (member: {
    tier: NetworkTier;
    verified: boolean;
    status: string;
}) => {
    const chips: string[] = [];
    if (member.status === "SUSPENDED") chips.push(chip("Suspended", "danger"));
    if (member.verified) chips.push(chip("Verified", "verified"));
    if (member.tier === "PARTNER") chips.push(chip("Partner", "partner"));
    else chips.push(chip("Guild"));
    return chips.join("");
};

export const applicationChip = (status: NetworkApplicationStatus) => {
    const label = APPLICATION_STATUS_LABELS[status];
    switch (status) {
        case "APPROVED":
            return chip(label, "verified");
        case "REJECTED":
            return chip(label, "danger");
        case "CHANGES_REQUESTED":
        case "UNDER_REVIEW":
            return chip(label, "pending");
        default:
            return chip(label);
    }
};

export const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "—";
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "—";
    return date.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
    });
};

export const formatDateTime = (value: Date | string | null | undefined) => {
    if (!value) return "—";
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "—";
    return date.toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
    });
};

/** Compact member-count formatting, e.g. "1.2k members". Never invents a number. */
export const formatMembers = (value: number | null | undefined) => {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        return null;
    }
    if (value < 1000) return `${value} members`;
    return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k members`;
};

export const initials = (name: string) =>
    name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((word) => word[0]?.toUpperCase() ?? "")
        .join("") || "G";

/**
 * A backtick inside a server-side template literal terminates the enclosing
 * template. `escapeHtml` does not touch it, so any value that reaches an
 * inline attribute goes through here instead. (start-project.ts carries its
 * own copy of this for the same reason.)
 */
export const escapeAttr = (value: string | number | null | undefined) =>
    escapeHtml(value).replace(/`/g, "&#96;");

export const memberHref = (member: Pick<NetworkMember, "slug">) =>
    `/network/${encodeURIComponent(member.slug)}`;

/** Where to send someone after sign-in, preserving their intent. */
export const loginHref = (req: Request, fallback = "/network") =>
    `/login/start?next=${encodeURIComponent(req.originalUrl ?? fallback)}`;
