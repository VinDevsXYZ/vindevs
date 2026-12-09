import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadCommunityImprovements } from "@/views/community-improvements";
import { escapeHtml, formatNumber, renderPage } from "@/utils/render";

const esc = (value: unknown) => escapeHtml(String(value ?? ""));

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "Not scheduled";
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "Not scheduled";
    return date.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
};

const statusLabel = (value: unknown) =>
    String(value ?? "DRAFT").replace(/_/g, " ").toLowerCase();

const poolCard = (label: string, value: number | null | undefined, detail: string) =>
    `<article class="cie-pool-card"><span>${esc(label)}</span><strong>${formatNumber(value ?? 0)}</strong><small>${esc(detail)}</small></article>`;

const renderLeaderboardRows = (
    rows: Array<{
        rank: number;
        userId: string;
        username: string | null;
        acceptedSuggestions: number;
        implementedSuggestions: number;
        totalCreditEarned: number;
        totalVinTokensEarned: number;
        totalRobuxEarned: number | null;
    }>
) =>
    rows.length
        ? rows
              .map(
                  (row) => `
                    <tr>
                        <td>${row.rank}</td>
                        <td><strong>${esc(row.username || `Builder ${row.userId.slice(-4)}`)}</strong><small>${esc(row.userId)}</small></td>
                        <td>${formatNumber(row.acceptedSuggestions)}</td>
                        <td>${formatNumber(row.implementedSuggestions)}</td>
                        <td>${formatNumber(row.totalCreditEarned)}</td>
                        <td>${formatNumber(row.totalVinTokensEarned)}</td>
                        <td>${row.totalRobuxEarned === null ? "Hidden" : formatNumber(row.totalRobuxEarned)}</td>
                    </tr>
                `
              )
              .join("")
        : `<tr><td colspan="7">No accepted contributions yet.</td></tr>`;

const renderMySubmissionRows = (submissions: any[]) =>
    submissions.length
        ? submissions
              .map(
                  (submission) => `
                    <tr>
                        <td><strong>${esc(submission.title)}</strong><small>${esc(submission.event?.name ?? "Community event")}</small></td>
                        <td>${esc(String(submission.type).replace(/_/g, " "))}</td>
                        <td><span class="cie-status">${esc(statusLabel(submission.status))}</span></td>
                        <td>${esc(String(submission.severity).toLowerCase())}</td>
                        <td>${formatNumber(submission.rewardCreditAmount ?? 0)}</td>
                        <td>${formatNumber(submission.rewardVinTokensAmount ?? 0)}</td>
                        <td>${formatDate(submission.createdAt)}</td>
                    </tr>
                `
              )
              .join("")
        : `<tr><td colspan="7">No submissions yet. Right-click anywhere on VinDevs while the event is active to suggest an improvement.</td></tr>`;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/community-improvements/index.ts.
    const view = await loadCommunityImprovements(buildViewContext(req));
    if (view.kind !== "view") {
        return res.status(500).send("Event unavailable.");
    }
    const { shell } = view.envelope;
    const { event, state, leaderboard, mySubmissions } = view.envelope.data;
    const sessionUser = shell.sessionUser;
    const body = `
        <style>
            body[data-page="community-improvements"] .cie-shell{display:grid;gap:18px}
            body[data-page="community-improvements"] .cie-shell *,body[data-page="community-improvements"] .cie-shell *::before,body[data-page="community-improvements"] .cie-shell *::after{box-sizing:border-box}
            body[data-page="community-improvements"] .cie-shell > *,body[data-page="community-improvements"] .cie-hero > *,body[data-page="community-improvements"] .cie-grid > *{min-width:0;max-width:100%}
            body[data-page="community-improvements"] .cie-hero{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(300px,.9fr);gap:18px;align-items:stretch;padding:22px;border:1px solid rgba(255,255,255,.1);border-radius:8px;background:linear-gradient(135deg,rgba(60,224,208,.08),rgba(255,255,255,.025))}
            body[data-page="community-improvements"] .cie-hero h1{margin:0;font-size:clamp(2.2rem,5vw,4.8rem);letter-spacing:-.04em;line-height:.96}
            body[data-page="community-improvements"] .cie-hero p{margin:12px 0 0;color:var(--text-subtle);max-width:760px;font-size:1.02rem;line-height:1.65}
            body[data-page="community-improvements"] .cie-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}
            body[data-page="community-improvements"] .cie-actions .apply-button,body[data-page="community-improvements"] .cie-actions .ghost-button{min-width:0;white-space:normal;text-align:center;justify-content:center}
            body[data-page="community-improvements"] .cie-panel,.cie-pool-card{border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.035);border-radius:8px}
            body[data-page="community-improvements"] .cie-panel{padding:18px}
            body[data-page="community-improvements"] .cie-panel h2,.cie-panel p{margin:0}
            body[data-page="community-improvements"] .cie-panel p{color:var(--text-subtle);margin-top:5px}
            body[data-page="community-improvements"] .cie-meta{display:grid;gap:10px}
            body[data-page="community-improvements"] .cie-meta div{display:flex;justify-content:space-between;gap:12px;border-bottom:1px solid rgba(255,255,255,.08);padding-bottom:10px}
            body[data-page="community-improvements"] .cie-meta span{color:var(--text-subtle)}
            body[data-page="community-improvements"] .cie-meta strong{text-transform:capitalize}
            body[data-page="community-improvements"] .cie-pools{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
            body[data-page="community-improvements"] .cie-pool-card{padding:15px;display:grid;gap:5px}
            body[data-page="community-improvements"] .cie-pool-card span,.cie-pool-card small{color:var(--text-subtle)}
            body[data-page="community-improvements"] .cie-pool-card strong{font-size:1.7rem}
            body[data-page="community-improvements"] .cie-grid{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:14px}
            body[data-page="community-improvements"] .cie-rules{margin:12px 0 0;padding-left:18px;color:var(--text-subtle);line-height:1.7}
            body[data-page="community-improvements"] .cie-status{display:inline-flex;padding:5px 9px;border:1px solid rgba(255,255,255,.14);border-radius:var(--ds-radius-md,4px);background:rgba(255,255,255,.04);text-transform:capitalize}
            body[data-page="community-improvements"] table small{display:block;color:var(--text-subtle);margin-top:3px}
            @media(max-width:920px){body[data-page="community-improvements"] .cie-hero,body[data-page="community-improvements"] .cie-grid{grid-template-columns:1fr}body[data-page="community-improvements"] .cie-pools{grid-template-columns:1fr}}
            @media(max-width:560px){body[data-page="community-improvements"] .cie-hero{padding:18px 14px}body[data-page="community-improvements"] .cie-hero h1{font-size:2.05rem;letter-spacing:-.02em;overflow-wrap:anywhere}body[data-page="community-improvements"] .cie-hero p{font-size:.95rem;line-height:1.55}body[data-page="community-improvements"] .cie-actions{display:grid;grid-template-columns:1fr}body[data-page="community-improvements"] .cie-actions .apply-button,body[data-page="community-improvements"] .cie-actions .ghost-button{width:100%;max-width:100%;overflow-wrap:anywhere}}
        </style>
        <div class="cie-shell">
            <section class="cie-hero">
                <div>
                    <h1>${esc(event?.name ?? "Community Improvement Event")}</h1>
                    <p>Help improve VinDevs. Submit bugs, suggestions, and improvements. Accepted contributions may receive rewards and permanent recognition.</p>
                    <div class="cie-actions">
                        ${
                            event?.status === "ACTIVE" && event.rightClickEnabled
                                ? `<button class="apply-button" type="button" data-community-improvement-open>Submit suggestion</button>`
                                : `<a class="apply-button" href="/help">Get help</a>`
                        }
                        <a class="ghost-button" href="#leaderboard">View leaderboard</a>
                    </div>
                </div>
                <article class="cie-panel cie-meta">
                    <div><span>Status</span><strong>${esc(statusLabel(event?.status ?? state))}</strong></div>
                    <div><span>Starts</span><strong>${esc(formatDate(event?.startAt))}</strong></div>
                    <div><span>Ends</span><strong>${esc(formatDate(event?.endAt))}</strong></div>
                    <div><span>Right-click suggestions</span><strong>${event?.status === "ACTIVE" && event.rightClickEnabled ? "enabled" : "disabled"}</strong></div>
                    <div><span>Leaderboard</span><strong>${event?.publicLeaderboardEnabled === false ? "hidden" : "public"}</strong></div>
                </article>
            </section>

            <section class="cie-pools">
                ${poolCard("Credit pool", event?.rewardPoolCredits, "Granted as VinDevs balance")}
                ${poolCard("VinTokens pool", event?.rewardPoolVinTokens, "Granted after review")}
                ${poolCard("Robux pool", event?.rewardPoolRobux, "Tracked for manual payout")}
            </section>

            <section class="cie-grid">
                <article class="cie-panel">
                    <h2>How to participate</h2>
                    <p>Right-click on the page, choose Suggest improvement / Report issue, then explain what should change and why it matters.</p>
                    <ul class="cie-rules">
                        <li>Suggestions must be genuine and useful.</li>
                        <li>Duplicate or spam submissions may be rejected.</li>
                        <li>Rewards are reviewed manually.</li>
                        <li>Security issues should be treated carefully and not publicly exposed.</li>
                        <li>VinDevs staff decisions are final.</li>
                        <li>Major suggestions may receive higher rewards based on impact.</li>
                    </ul>
                </article>
                <article class="cie-panel">
                    <h2>Reward examples</h2>
                    <p>Rewards are never granted immediately when submitted. Staff review accepted contributions first.</p>
                    <ul class="cie-rules">
                        <li>Simple approved bug spot: 20 Robux or a small credit reward.</li>
                        <li>Useful improvement: 200 Robux, VinTokens, or credit.</li>
                        <li>Major feature suggestion: 1000 Robux or equivalent.</li>
                        <li>Extremely valuable accepted feature: up to 2000 Robux.</li>
                        <li>Permanent recognition can include Founding Builder, Alpha Tester, Pioneer, Bug Hunter, or Feature Contributor.</li>
                    </ul>
                </article>
            </section>

            <section class="cie-panel" id="leaderboard">
                <h2>Leaderboard</h2>
                <p>Top contributors by accepted suggestions, implemented improvements, and granted rewards.</p>
                <div class="table-wrapper">
                    <table>
                        <thead>
                            <tr>
                                <th>Rank</th>
                                <th>Contributor</th>
                                <th>Accepted</th>
                                <th>Implemented</th>
                                <th>Credit</th>
                                <th>VinTokens</th>
                                <th>Robux</th>
                            </tr>
                        </thead>
                        <tbody>${(leaderboard as { hidden?: boolean }).hidden ? `<tr><td colspan="7">Leaderboard is hidden by staff for this event.</td></tr>` : renderLeaderboardRows(leaderboard.rows as any[])}</tbody>
                    </table>
                </div>
            </section>

            <section class="cie-panel" id="my-submissions">
                <h2>My submissions</h2>
                <p>${sessionUser ? "Track your reports, statuses, and granted rewards." : "Sign in to view your own event submissions."}</p>
                ${
                    sessionUser
                        ? `<div class="table-wrapper">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Submission</th>
                                        <th>Type</th>
                                        <th>Status</th>
                                        <th>Severity</th>
                                        <th>Credit</th>
                                        <th>VinTokens</th>
                                        <th>Submitted</th>
                                    </tr>
                                </thead>
                                <tbody>${renderMySubmissionRows(mySubmissions)}</tbody>
                            </table>
                        </div>`
                        : `<div class="cie-actions"><a class="apply-button" href="/login/start?next=/community-improvements">Sign in with Discord</a></div>`
                }
            </section>
        </div>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
