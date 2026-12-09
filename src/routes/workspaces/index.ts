import type { Request, Response } from "express";
import { escapeHtml } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load, type WorkspaceDashboardCard, type DashboardData } from "@/views/workspaces";
import {
    renderWorkspaceOs,
    statusTone,
    formatRelativeTime,
    initials,
} from "./_shell";

const avatarMarkup = (user: { username: string; avatarUrl: string | null }) =>
    user.avatarUrl
        ? `<img src="${escapeHtml(user.avatarUrl)}" alt="${escapeHtml(user.username)}" loading="lazy" />`
        : `<span>${escapeHtml(initials(user.username))}</span>`;

const formatUsd = (value: number) =>
    value > 0
        ? `$${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
        : "$0";

const workspaceCard = (w: WorkspaceDashboardCard) => {
    const tone = statusTone(w.caseStatus);
    return `
    <a class="hq-card" href="/workspaces?w=${encodeURIComponent(w.id)}">
        <div class="hq-card__top">
            <span class="hq-card__mark">${escapeHtml(initials(w.title))}</span>
            <span class="hq-card__title u-stack-2">
                <strong title="${escapeHtml(w.title)}">${escapeHtml(w.title)}</strong>
                <small>${escapeHtml(w.client.username)} - ${escapeHtml(w.developer.username)}</small>
            </span>
        </div>
        <span class="hq-pill" data-tone="${tone}">${escapeHtml(w.caseStatus)}</span>
        <div class="hq-card__foot">
            <span class="hq-card__value">${escapeHtml(w.dealValue)}</span>
            <span>${
                w.unreadMessages > 0
                    ? `<span class="hq-card__unread" data-vd-tip="${w.unreadMessages} unread">${w.unreadMessages}</span> `
                    : ""
            }${escapeHtml(formatRelativeTime(w.lastActivityAt))}</span>
        </div>
    </a>`;
};

const buildOffice = (w: WorkspaceDashboardCard) => {
    const tone = statusTone(w.caseStatus);
    return `
        <section class="hq-office__banner">
            <span class="hq-office__mark">${escapeHtml(initials(w.title))}</span>
            <div class="hq-office__id">
                <h2>${escapeHtml(w.title)}</h2>
                <div class="hq-office__sub">
                    <span class="hq-pill" data-tone="${tone}">${escapeHtml(w.caseStatus)}</span>
                    <span>${escapeHtml(w.dealValue)}</span>
                    <span>Updated ${escapeHtml(formatRelativeTime(w.lastActivityAt))}</span>
                </div>
            </div>
            <a class="apply-button button-primary hq-office__cta" href="/cases/${encodeURIComponent(w.id)}">Open deal room</a>
        </section>
        <div class="hq-cards">
            <div class="hq-tile">
                <span class="hq-tile__label">Next action</span>
                <span class="hq-tile__value">${escapeHtml(w.nextAction)}</span>
            </div>
            <div class="hq-tile">
                <span class="hq-tile__label">Deal value</span>
                <span class="hq-tile__value is-mono">${escapeHtml(w.dealValue)}</span>
            </div>
            <div class="hq-tile">
                <span class="hq-tile__label">Participants</span>
                <div class="hq-people u-row-8-2"><span class="hq-people__av">${avatarMarkup(w.client)}</span><span>${escapeHtml(w.client.username)}</span></div>
                <div class="hq-people u-row-8-2"><span class="hq-people__av">${avatarMarkup(w.developer)}</span><span>${escapeHtml(w.developer.username)}</span></div>
            </div>
            <div class="hq-tile">
                <span class="hq-tile__label">Latest</span>
                <span class="hq-tile__value">${escapeHtml(w.lastMessagePreview || "No messages yet")}</span>
            </div>
        </div>
    `;
};

const buildDashboard = ({
    activeCount, priorityCount, completedCount, totalValue, docCount, priorities, recent,
}: DashboardData["dashboard"]) => {
    const stat = (label: string, value: string, tone = "") =>
        `<div class="hq-stat"${tone ? ` data-tone="${tone}"` : ""}>
            <span class="hq-stat__value">${escapeHtml(value)}</span>
            <span class="hq-stat__label">${escapeHtml(label)}</span>
        </div>`;

    const statsRow = `
        <div class="hq-stats">
            ${stat("Active workspaces", String(activeCount))}
            ${stat("Waiting on you", String(priorityCount), priorityCount ? "warn" : "")}
            ${stat("Completed", String(completedCount), "ok")}
            ${stat("Committed value", formatUsd(totalValue))}
            ${stat("Documents", String(docCount))}
        </div>`;

    const prioritiesBlock = priorities.length
        ? `<ul class="hq-priorities">${priorities
              .map(
                  (w) => `
                <li>
                    <a href="/cases/${encodeURIComponent(w.id)}">
                        <span class="hq-priorities__dot" data-tone="${statusTone(w.caseStatus)}"></span>
                        <span class="hq-priorities__body">
                            <strong>${escapeHtml(w.nextAction)}</strong>
                            <small>${escapeHtml(w.title)}</small>
                        </span>
                        <span class="hq-priorities__go">Open →</span>
                    </a>
                </li>`
              )
              .join("")}</ul>`
        : `<p class="hq-muted">Nothing is waiting on you: no agreements to review, no deliveries to submit or approve.</p>`;

    const recentBlock = recent.length
        ? `<div class="hq-grid">${recent.map(workspaceCard).join("")}</div>`
        : `<div class="hq-empty">
                <strong>No workspaces yet</strong>
                <p>A workspace opens the moment you start a protected deal with a creator. Find someone to build with.</p>
                <a class="apply-button button-primary" href="/marketplace">Browse marketplace</a>
            </div>`;

    return `
        <div class="hq-head">
            <div>
                <span class="hq-head__eyebrow">VinDevs - Developer OS</span>
                <h1>Mission control</h1>
                <p>Everything happening across your workspaces, at a glance. Open one to work inside that deal.</p>
            </div>
        </div>
        ${statsRow}
        <section class="hq-section">
            <div class="hq-section__head"><h2>Today's priorities</h2></div>
            ${prioritiesBlock}
        </section>
        <section class="hq-section">
            <div class="hq-section__head">
                <h2>Recent activity</h2>
            </div>
            ${recentBlock}
        </section>
    `;
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { workspaces, activeWorkspace, dashboard } } = result.envelope;

    const main = activeWorkspace
        ? buildOffice(activeWorkspace)
        : buildDashboard(dashboard);

    return res.send(
        renderWorkspaceOs({
            activeSection: "dashboard",
            sessionUser: shell.sessionUser,
            workspaces,
            activeWorkspaceId: activeWorkspace ? activeWorkspace.id : null,
            title: shell.title,
            description: shell.description,
            main,
        })
    );
}
