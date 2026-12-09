import type { Request, Response } from "express";
import { escapeHtml } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/workspaces/members";
import { renderWorkspaceOs, initials } from "./_shell";

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { workspaces, active, capabilities, members } } = result.envelope;

    if (!active) {
        return res.send(
            renderWorkspaceOs({
                activeSection: "members",
                sessionUser: shell.sessionUser,
                workspaces,
                title: shell.title,
                main: `
                    <div class="hq-head"><div>
                        <span class="hq-head__eyebrow">Members</span>
                        <h1>Roles &amp; permissions</h1>
                        <p>Open a workspace to see its members, roles, and what each can do.</p>
                    </div></div>
                    <div class="hq-empty">
                        <strong>No workspaces yet</strong>
                        <p>Members and permissions appear once you're in a protected deal.</p>
                        <a class="apply-button button-primary" href="/marketplace">Browse marketplace</a>
                    </div>`,
            })
        );
    }

    const memberRows = members
        .map((member) => {
            const { name, avatarUrl, role, roleLabel, isViewer: you } = member;
            return `
            <div class="hq-member">
                <span class="hq-member__av">${
                    avatarUrl
                        ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" loading="lazy" />`
                        : escapeHtml(initials(name))
                }</span>
                <div>
                    <div class="hq-member__name">${escapeHtml(name)}${you ? " - you" : ""}</div>
                    <div class="hq-member__sub">${escapeHtml(roleLabel)} in this workspace</div>
                </div>
                <span class="hq-role" data-role="${role}">${escapeHtml(roleLabel)}</span>
            </div>`;
        })
        .join("");

    const yn = (v: boolean) =>
        v ? `<span class="yes">●</span>` : `<span class="no">—</span>`;
    const matrix = `
        <div style="overflow-x:auto">
        <table class="hq-permtable">
            <thead><tr>
                <th>Capability</th><th>Client</th><th>Developer</th><th>Dispute staff</th>
            </tr></thead>
            <tbody>
                ${capabilities.map(
                    (c) => `<tr>
                        <td>${escapeHtml(c.label)}</td>
                        <td>${yn(c.client)}</td>
                        <td>${yn(c.developer)}</td>
                        <td>${yn(c.dispute)}</td>
                    </tr>`
                ).join("")}
            </tbody>
        </table>
        </div>`;

    const main = `
        <div class="hq-head">
            <div>
                <span class="hq-head__eyebrow">Members - ${escapeHtml(active.title)}</span>
                <h1>Roles &amp; permissions</h1>
                <p>Everyone in this workspace and what their role can do. Write actions (messages, tasks, documents) are enforced server-side for participants; fund release and dispute resolution are handled by dispute staff.</p>
            </div>
        </div>
        <section class="hq-members">${memberRows}</section>
        <section class="hq-section">
            <div class="hq-section__head"><h2>What each role can do</h2></div>
            ${matrix}
        </section>
    `;

    return res.send(
        renderWorkspaceOs({
            activeSection: "members",
            sessionUser: shell.sessionUser,
            workspaces,
            activeWorkspaceId: active.id,
            title: shell.title,
            description: shell.description,
            main,
        })
    );
}
