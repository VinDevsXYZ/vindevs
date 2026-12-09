import type { Request, Response } from "express";
import { escapeHtml } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/workspaces/developers";
import { renderWorkspaceOs, initials, HQ_ICONS } from "./_shell";

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { workspaces, roster } } = result.envelope;

    const avatar = (p: (typeof roster)[number]) =>
        p.avatarUrl
            ? `<img src="${escapeHtml(p.avatarUrl)}" alt="${escapeHtml(p.username)}" loading="lazy" />`
            : `<span>${escapeHtml(initials(p.username))}</span>`;

    const rosterMarkup = roster.length
        ? `<div class="hq-grid">${roster
              .map(
                  (p) => `
            <div class="hq-card">
                <div class="hq-card__top">
                    <span class="hq-people__av hq-people__av--lg">${avatar(p)}</span>
                    <span class="hq-card__title u-stack-2">
                        <strong>${escapeHtml(p.username)}</strong>
                        <small>${escapeHtml(p.role)}</small>
                    </span>
                </div>
                <div class="hq-card__foot">
                    <span class="hq-card__value">${p.projects} shared project${p.projects === 1 ? "" : "s"}</span>
                    <span>Verified</span>
                </div>
            </div>`
              )
              .join("")}</div>`
        : `<div class="hq-empty">
                <strong>No collaborators yet</strong>
                <p>People you build with appear here with delivery stats and shared history. Hire a creator to get started.</p>
                <a class="apply-button button-primary" href="/marketplace">Find creators</a>
            </div>`;

    const main = `
        <div class="hq-head">
            <div>
                <span class="hq-head__eyebrow">Developers</span>
                <h1>People you build with</h1>
                <p>Everyone across your workspaces, with shared history and verified delivery. Explore full portfolios from the future in the directory.</p>
            </div>
            <a class="apply-button button-primary" href="/portfolios">${HQ_ICONS.developers}<span>Browse portfolios</span></a>
        </div>
        ${rosterMarkup}
    `;

    return res.send(
        renderWorkspaceOs({
            activeSection: "developers",
            title: shell.title,
            description: shell.description,
            sessionUser: shell.sessionUser,
            workspaces,
            main,
        })
    );
}
