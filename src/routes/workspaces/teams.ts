import type { Request, Response } from "express";
import { escapeHtml } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/workspaces/teams";
import { renderWorkspaceOs, initials, HQ_ICONS } from "./_shell";

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { workspaces, roster } } = result.envelope;

    const avatarStack = roster
        .slice(0, 8)
        .map(
            (m) =>
                `<span class="hq-stack__av" data-vd-tip="${escapeHtml(m.username)}">${
                    m.avatarUrl
                        ? `<img src="${escapeHtml(m.avatarUrl)}" alt="${escapeHtml(m.username)}" loading="lazy" />`
                        : escapeHtml(initials(m.username))
                }</span>`
        )
        .join("");

    const rows = roster.length
        ? roster
              .map(
                  (m) => `
            <li class="hq-team__row">
                <span class="hq-people__av">${
                    m.avatarUrl
                        ? `<img src="${escapeHtml(m.avatarUrl)}" alt="${escapeHtml(m.username)}" loading="lazy" />`
                        : `<span>${escapeHtml(initials(m.username))}</span>`
                }</span>
                <span class="hq-team__name">${escapeHtml(m.username)}</span>
                <span class="hq-team__meta">${m.projects} shared workspace${m.projects === 1 ? "" : "s"}</span>
            </li>`
              )
              .join("")
        : "";

    const main = `
        <div class="hq-head">
            <div>
                <span class="hq-head__eyebrow">Teams</span>
                <h1>Your team across every deal</h1>
                <p>Everyone collaborating with you, pulled together from your active workspaces. Dedicated studios, roles, and permissions arrive as this fills out.</p>
            </div>
        </div>
        ${
            roster.length
                ? `<section class="hq-team">
                    <div class="hq-team__banner">
                        <div class="hq-stack">${avatarStack}</div>
                        <div>
                            <strong>${roster.length} ${roster.length === 1 ? "person" : "people"} in your orbit</strong>
                            <span>Across ${workspaces.length} workspace${workspaces.length === 1 ? "" : "s"}</span>
                        </div>
                    </div>
                    <ul class="hq-team__list">${rows}</ul>
                </section>`
                : `<div class="hq-empty">
                        <strong>No teammates yet</strong>
                        <p>Start a protected deal and everyone in it becomes part of your team here, with shared history and roles.</p>
                        <a class="apply-button button-primary" href="/marketplace">Find creators</a>
                    </div>`
        }
        <div class="hq-tile hq-soon">
            <span class="hq-tile__label">Coming to Teams</span>
            <div class="hq-soon__grid">
                <span>${HQ_ICONS.teams}Studios &amp; roles</span>
                <span>${HQ_ICONS.contract}Shared permissions</span>
                <span>${HQ_ICONS.chat}Team activity feed</span>
            </div>
        </div>
    `;

    return res.send(
        renderWorkspaceOs({
            activeSection: "teams",
            title: shell.title,
            description: shell.description,
            sessionUser: shell.sessionUser,
            workspaces,
            main,
        })
    );
}
