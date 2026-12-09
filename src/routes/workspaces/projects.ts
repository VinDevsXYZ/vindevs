import type { Request, Response } from "express";
import { escapeHtml } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load, type WorkspaceProject } from "@/views/workspaces/projects";
import {
    renderWorkspaceOs,
    statusTone,
    formatRelativeTime,
    initials,
} from "./_shell";

const card = (w: WorkspaceProject) => {
    const tone = statusTone(w.caseStatus);
    return `
    <a class="hq-card" href="/workspaces?w=${encodeURIComponent(w.id)}">
        <div class="hq-card__top">
            <span class="hq-card__mark">${escapeHtml(initials(w.title))}</span>
            <span class="hq-card__title u-stack-2">
                <strong title="${escapeHtml(w.title)}">${escapeHtml(w.title)}</strong>
                <small>${escapeHtml(w.clientName)} - ${escapeHtml(w.developerName)}</small>
            </span>
        </div>
        <span class="hq-pill" data-tone="${tone}">${escapeHtml(w.caseStatus)}</span>
        <div class="hq-card__foot">
            <span class="hq-card__value">${escapeHtml(w.dealValue)}</span>
            <span>${
                w.unreadMessages > 0
                    ? `<span class="hq-card__unread">${w.unreadMessages}</span> `
                    : ""
            }${escapeHtml(formatRelativeTime(w.lastActivityAt))}</span>
        </div>
    </a>`;
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { workspaces } } = result.envelope;

    const main = `
        <div class="hq-head">
            <div>
                <span class="hq-head__eyebrow">Deals</span>
                <h1>Every deal you're part of</h1>
                <p>A protected deal keeps its contract, chat, delivery, and payments in one place. Open one to work inside it.</p>
            </div>
        </div>
        ${
            workspaces.length
                ? `<div class="hq-grid">${workspaces.map(card).join("")}</div>`
                : `<div class="hq-empty">
                        <strong>No deals yet</strong>
                        <p>A deal starts when you hire a creator from the marketplace. Payment is held until you approve the delivery.</p>
                        <a class="apply-button button-primary" href="/marketplace">Browse marketplace</a>
                    </div>`
        }
    `;

    return res.send(
        renderWorkspaceOs({
            activeSection: "projects",
            title: shell.title,
            description: shell.description,
            sessionUser: shell.sessionUser,
            workspaces,
            main,
        })
    );
}
