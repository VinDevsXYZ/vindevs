// /staff/network, the network application review queue.
//
// ─────────────────────────────────────────────────────────────────────────
// SUPERUSER ONLY.
// ─────────────────────────────────────────────────────────────────────────
// `requireStaffPage(req, res, { superuserOnly: true })` is the whole gate.
// It resolves to `access.isSuperuser || canManageVinDevsStaff(userId)`, and
// both sides of that are the same env-driven superuser id set, the `||` is
// redundant, not a widening. The `superuserOnly` branch is FIRST in the
// guard's if-chain, so no department or rank can reach this page, and passing
// `departments` alongside it would be silently ignored rather than narrowing.
//
// Do NOT "improve" this by adding a partnerships department: a
// StaffDepartmentKey is assignable to a non-superuser with one row.
//
// Under /staff this page is noindex,nofollow automatically (internalSurface's
// prefix list), and staff-console.css links off the request path, which is
// why `navActive` must stay a /staff/… value.

import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadStaffNetworkView } from "@/views/staff/network/index";
import { respondStaffNonView } from "../_denied";

import {
    APPLICATION_KIND_LABELS,
    APPLICATION_STATUS_LABELS,
} from "@/services/GuildNetworkService";
import { escapeHtml, renderPage } from "@/utils/render";
import type { NetworkApplicationStatus } from "@/../generated/prisma";

import {
    applicationChip,
    empty,
    formatDateTime,
    networkStylesheet,
    section,
} from "../../network/_shell";

const FILTERS: Array<{
    key: string;
    label: string;
    status: NetworkApplicationStatus | "OPEN" | "ALL";
}> = [
    { key: "open", label: "Open", status: "OPEN" },
    { key: "submitted", label: "Unclaimed", status: "SUBMITTED" },
    { key: "under-review", label: "Claimed", status: "UNDER_REVIEW" },
    { key: "changes", label: "Awaiting changes", status: "CHANGES_REQUESTED" },
    { key: "approved", label: "Approved", status: "APPROVED" },
    { key: "rejected", label: "Not accepted", status: "REJECTED" },
    { key: "all", label: "Everything", status: "ALL" },
];

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/staff/network/index.ts.
    const result = await loadStaffNetworkView(buildViewContext(req));
    if (result.kind !== "view") {
        respondStaffNonView(result, res);
        return;
    }
    const { applications, openCount, guilds, partners, activeFilter, csrf } =
        result.envelope.data;
    const { shell } = result.envelope;
    const filter = FILTERS.find((entry) => entry.key === activeFilter) ?? FILTERS[0]!;

    const filterBar = FILTERS.map((entry) => {
        const active = entry.key === filter.key;
        return `<a href="/staff/network?filter=${encodeURIComponent(entry.key)}"${
            active ? ' aria-current="page"' : ""
        }>${escapeHtml(entry.label)}</a>`;
    }).join("");

    const rows = applications
        .map((application) => {
            const claimed = Boolean(application.claimedById);
            const meta = [
                APPLICATION_KIND_LABELS[application.kind],
                application.inviteGuildName ?? "server not resolved",
                typeof application.inviteMemberCount === "number"
                    ? `${application.inviteMemberCount.toLocaleString("en-GB")} members`
                    : null,
                `submitted ${formatDateTime(application.createdAt)}`,
            ]
                .filter(Boolean)
                .join(" - ");

            return `
                <article class="vn-queue__row" data-claimed="${claimed ? "true" : "false"}">
                    <div>
                        <h3 class="vn-queue__name">
                            <a href="/staff/network/${encodeURIComponent(application.id)}">${escapeHtml(
                                application.communityName,
                            )}</a>
                        </h3>
                        <p class="vn-queue__meta">${escapeHtml(meta)}</p>
                    </div>
                    <p class="vn-queue__meta">
                        ${
                            application.inviteValid
                                ? "Invite resolved"
                                : `<strong>Invite did not resolve</strong>`
                        }
                    </p>
                    ${applicationChip(application.status)}
                    <p class="vn-queue__meta">${
                        claimed
                            ? `Claimed by &lt;@${escapeHtml(application.claimedById ?? "")}&gt;`
                            : "Unclaimed"
                    }</p>
                </article>
            `;
        })
        .join("");

    const body = `
        ${networkStylesheet}
        <div class="vn-page">
            <header class="vn-hero">
                <div>
                    <p class="vn-eyebrow">Superuser only</p>
                    <h1 class="vn-hero__title">Network applications</h1>
                    <p class="vn-hero__body">
                        Communities applying to join the VinDevs network. This queue is not
                        visible to any staff department or rank, only to superusers.
                    </p>
                </div>
                <aside class="vn-shape">
                    <h2 class="vn-shape__title">Network today</h2>
                    <div class="vn-metrics">
                        <div class="vn-metric">
                            <p class="vn-metric__value">${openCount}</p>
                            <p class="vn-metric__label">Open applications</p>
                        </div>
                        <div class="vn-metric">
                            <p class="vn-metric__value">${guilds}</p>
                            <p class="vn-metric__label">Guilds</p>
                        </div>
                        <div class="vn-metric">
                            <p class="vn-metric__value">${partners}</p>
                            <p class="vn-metric__label">Partners</p>
                        </div>
                    </div>
                </aside>
            </header>

            ${section({
                title: APPLICATION_STATUS_LABELS[
                    filter.status as NetworkApplicationStatus
                ]
                    ? `${filter.label} applications`
                    : `${filter.label} applications`,
                lede: "Claim an application before deciding it, so two reviewers never write the same decision.",
                actions: filterBar,
                body: applications.length
                    ? `<div class="vn-queue">${rows}</div>`
                    : empty({
                          title: "Nothing here",
                          body: "No applications match this filter. New submissions also post a card to the partnerships channel in the staff server.",
                      }),
            })}
        </div>
    `;

    return res.send(
        renderPage({ ...shell, body, csrfToken: csrf }),
    );
}
