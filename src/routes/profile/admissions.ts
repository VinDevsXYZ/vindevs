import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadProfileAdmissions } from "@/views/profile/admissions";
import { renderButton, renderPage } from "@utils/render";
import { getGuildById } from "@/services/GuildService";
import { renderProfileNavigation } from "@/utils/profileShell";

const escapeHtml = (value: string | number | null | undefined) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "-";
    const parsed = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(parsed.getTime())) return "-";
    return parsed.toLocaleString("en-US");
};

const resolveGuildName = async (guildId: string, cache: Map<string, string>) => {
    if (cache.has(guildId)) return cache.get(guildId) ?? guildId;
    const guild = await getGuildById(guildId);
    const name = guild?.name ?? guildId;
    cache.set(guildId, name);
    return name;
};

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/profile/admissions.ts, including the rule that
    // only decided applications belong on this page.
    const view = await loadProfileAdmissions(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }
    if (view.kind !== "view") {
        return res.status(500).send("Admissions unavailable.");
    }
    const { shell } = view.envelope;
    const { rows, approvedCount, deniedCount } = view.envelope.data;
    const sessionUser = shell.sessionUser;

    const admissionsRows = rows.length
        ? rows
              .map(
                  (row) => `
                    <tr>
                        <td>${escapeHtml(row.skillLabel)}</td>
                        <td>${escapeHtml(row.guildName)}</td>
                        <td>${escapeHtml(formatDate(row.decidedAt))}</td>
                        <td><span class="status-pill" data-status="${escapeHtml(
                            row.status === "approved" ? "Approved" : "Denied",
                        )}">${escapeHtml(
                            row.status === "approved" ? "Approved" : "Denied",
                        )}</span></td>
                        <td class="table-cell-wrap">
                            <div>${escapeHtml(row.reviewerName)}</div>
                            <div class="subtle" style="margin-top:6px;">${escapeHtml(
                                row.notes || "No reviewer notes.",
                            )}</div>
                        </td>
                    </tr>
                `,
              )
              .join("")
        : `<tr><td colspan="5" class="table-cell-wrap">No admissions decisions yet.</td></tr>`;

    const body = `
        ${renderProfileNavigation("admissions")}
        <section class="hero">
            <div>
                <div class="subtle">Profile</div>
                <h1>Admissions</h1>
                <p>Review your approved and denied skill role applications, including reviewer notes.</p>
                <div style="margin-top:12px;display:flex;gap:12px;flex-wrap:wrap;">
                    ${renderButton({ label: "View skill roles", href: "/skills", size: "sm" })}
                </div>
            </div>
            <div class="stat-cards">
                <div class="stat-card decorated" style="--decoration-accent:var(--accent-primary);">
                    <strong>${escapeHtml(approvedCount)}</strong>
                    <span>Approved</span>
                </div>
                <div class="stat-card">
                    <strong>${escapeHtml(deniedCount)}</strong>
                    <span>Denied</span>
                </div>
            </div>
        </section>

        <div class="guild-setup-tabs profile-system-body">
            <div class="guild-panels">
                <div class="guild-setup-panel is-active">
                    <article class="panel">
                        <h2>Admissions history</h2>
                        <p class="subtle">
                            Approved and rejected admissions, including who reviewed them and the review message.
                        </p>
                        <div class="table-wrapper">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Skill</th>
                                        <th>Guild</th>
                                        <th>Reviewed</th>
                                        <th>Status</th>
                                        <th>Reviewer notes</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${admissionsRows}
                                </tbody>
                            </table>
                        </div>
                    </article>
                </div>
            </div>
        </div>
    `;

    return res.send(
        renderPage({
            ...shell,
            // Profile carries its own section nav and tab bar; the marketing
            // footer repeated the header's destinations a third time.
            chrome: "app",
            body,
        })
    );
}
