import type { Request, Response } from "express";
import { escapeHtml, formatNumber, renderPage } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load, type StaffCommunityImprovementsData } from "@/views/staff/community-improvements";
import { respondStaffNonView } from "./_denied";

const esc = (value: unknown) => escapeHtml(String(value ?? ""));

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "";
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    return date.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
};

const toDatetimeLocal = (value: Date | string | null | undefined) => {
    if (!value) return "";
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    const offset = date.getTimezoneOffset();
    const local = new Date(date.getTime() - offset * 60_000);
    return local.toISOString().slice(0, 16);
};

const option = (value: string, label: string, selected?: string | null) =>
    `<option value="${esc(value)}" ${selected === value ? "selected" : ""}>${esc(label)}</option>`;

const renderStat = (label: string, value: unknown, detail: string) =>
    `<article class="cie-admin-stat"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(detail)}</small></article>`;

const renderEventRows = (events: StaffCommunityImprovementsData["events"], selectedEventId: string | null) =>
    events.length
        ? events
              .map(
                  (event) => `
                    <tr class="${event.id === selectedEventId ? "is-selected" : ""}">
                        <td><strong>${esc(event.name)}</strong><small>${esc(event.id)}</small></td>
                        <td><span class="cie-chip">${esc(String(event.status).replace(/_/g, " ").toLowerCase())}</span></td>
                        <td>${formatDate(event.startAt) || "Not set"}</td>
                        <td>${formatDate(event.endAt) || "Not set"}</td>
                        <td>${event.rightClickEnabled ? "Enabled" : "Disabled"}</td>
                        <td>
                            <a class="ghost-button" href="/staff/community-improvements?eventId=${encodeURIComponent(event.id)}">Open</a>
                            <button class="secondary-button" data-event-action="START" data-event-id="${esc(event.id)}" type="button">Start</button>
                            <button class="secondary-button" data-event-action="PAUSE" data-event-id="${esc(event.id)}" type="button">Pause</button>
                            <button class="secondary-button" data-event-action="RESUME" data-event-id="${esc(event.id)}" type="button">Resume</button>
                            <button class="secondary-button" data-event-action="END" data-event-id="${esc(event.id)}" type="button">End</button>
                            <button class="secondary-button" data-event-action="ARCHIVE" data-event-id="${esc(event.id)}" type="button">Archive</button>
                        </td>
                    </tr>
                `
              )
              .join("")
        : `<tr><td colspan="6">No community improvement events yet.</td></tr>`;

const renderSubmissionRows = (submissions: StaffCommunityImprovementsData["submissions"], submissionStatuses: string[]) =>
    submissions.length
        ? submissions
              .map(
                  (submission) => `
                    <tr>
                        <td>
                            <strong>${esc(submission.title)}</strong>
                            <small>${esc(submission.id)}</small>
                            <small><a href="${esc(submission.currentUrl)}" target="_blank" rel="noopener">${esc(submission.pagePath || submission.currentUrl)}</a></small>
                        </td>
                        <td>${esc(String(submission.type).replace(/_/g, " "))}</td>
                        <td>${esc(submission.displayName || submission.username || submission.userId)}<small>${esc(submission.userId)}</small></td>
                        <td>${esc(String(submission.severity).toLowerCase())}</td>
                        <td>
                            <form class="cie-review-form" data-submission-id="${esc(submission.id)}">
                                <select name="status" aria-label="Status">
                                    ${submissionStatuses.map((status) => option(status, status.replace(/_/g, " "), submission.status)).join("")}
                                </select>
                                <input name="assignedReviewerId" placeholder="Reviewer ID" value="${esc(submission.assignedReviewerId ?? "")}" />
                                <input name="duplicateOfId" placeholder="Duplicate of ID" value="${esc(submission.duplicateOfId ?? "")}" />
                                <textarea name="note" placeholder="Internal note"></textarea>
                                <textarea name="internalNotes" placeholder="Pinned internal notes">${esc(submission.internalNotes ?? "")}</textarea>
                                <div class="cie-row-actions">
                                    <button class="apply-button" type="submit">Save review</button>
                                </div>
                            </form>
                        </td>
                        <td>
                            <form class="cie-reward-form" data-submission-id="${esc(submission.id)}">
                                <input name="creditAmount" type="number" min="0" step="1" placeholder="Credit" value="${submission.rewardCreditAmount || ""}" />
                                <input name="vinTokensAmount" type="number" min="0" step="1" placeholder="VinTokens" value="${submission.rewardVinTokensAmount || ""}" />
                                <input name="robuxAmount" type="number" min="0" step="1" placeholder="Robux" value="${submission.rewardRobuxAmount || ""}" />
                                <input name="badgeIds" placeholder="Badge IDs" value="${esc((submission.rewardBadgeIds ?? []).join(", "))}" />
                                <input name="titleIds" placeholder="Title IDs" value="${esc((submission.rewardTitleIds ?? []).join(", "))}" />
                                <textarea name="reason" placeholder="Reward reason">Accepted community improvement reward.</textarea>
                                <label class="cie-check"><input name="overridePool" type="checkbox" /> Pool override</label>
                                <div class="cie-row-actions">
                                    <button class="apply-button" type="submit">Grant reward</button>
                                </div>
                            </form>
                        </td>
                        <td>${formatDate(submission.createdAt)}</td>
                    </tr>
                `
              )
              .join("")
        : `<tr><td colspan="7">No submissions match these filters.</td></tr>`;

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return void respondStaffNonView(result, res);
    const { shell, data } = result.envelope;
    const {
        events, selectedEventId, selectedEvent, submissions, stats, filters,
        eventStatuses, submissionStatuses, submissionTypes, severities,
    } = data;

    const body = `
        <style>
            body[data-page="staff-community-improvements"] .cie-admin{display:grid;gap:14px}
            body[data-page="staff-community-improvements"] .cie-admin-head{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap}
            body[data-page="staff-community-improvements"] .cie-admin-head h1{margin:0;font-size:clamp(2rem,4vw,3.8rem);letter-spacing:-.045em}
            body[data-page="staff-community-improvements"] .cie-admin-head p{margin:6px 0 0;color:var(--text-subtle);max-width:820px}
            body[data-page="staff-community-improvements"] .cie-panel,.cie-admin-stat{border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.035);border-radius:8px}
            body[data-page="staff-community-improvements"] .cie-panel{padding:16px;display:grid;gap:12px}
            body[data-page="staff-community-improvements"] .cie-admin-stats{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:9px}
            body[data-page="staff-community-improvements"] .cie-admin-stat{padding:13px;display:grid;gap:4px}
            body[data-page="staff-community-improvements"] .cie-admin-stat span,.cie-admin-stat small{color:var(--text-subtle)}
            body[data-page="staff-community-improvements"] .cie-admin-stat strong{font-size:1.4rem}
            body[data-page="staff-community-improvements"] .cie-forms{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
            body[data-page="staff-community-improvements"] .cie-form-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}
            body[data-page="staff-community-improvements"] input,body[data-page="staff-community-improvements"] textarea,body[data-page="staff-community-improvements"] select{width:100%;min-width:0;border:1px solid rgba(255,255,255,.12);border-radius:8px;background:rgba(255,255,255,.045);color:var(--text-main);padding:9px 10px;font:inherit}
            body[data-page="staff-community-improvements"] textarea{min-height:74px;resize:vertical}
            body[data-page="staff-community-improvements"] label{display:grid;gap:5px;color:var(--text-subtle);font-size:.9rem}
            body[data-page="staff-community-improvements"] .cie-wide{grid-column:1/-1}
            body[data-page="staff-community-improvements"] .cie-chip{display:inline-flex;border:1px solid rgba(255,255,255,.14);border-radius:var(--ds-radius-sm, 3px);padding:5px 9px;text-transform:capitalize}
            body[data-page="staff-community-improvements"] tr.is-selected{background:rgba(63,224,208,.08)}
            body[data-page="staff-community-improvements"] .cie-review-form,.cie-reward-form{display:grid;gap:6px;min-width:240px}
            body[data-page="staff-community-improvements"] .cie-row-actions{display:flex;gap:7px;flex-wrap:wrap}
            body[data-page="staff-community-improvements"] .cie-check{display:flex;grid-template-columns:auto 1fr;align-items:center;gap:7px}
            body[data-page="staff-community-improvements"] .cie-check input{width:auto}
            body[data-page="staff-community-improvements"] .cie-status-line{min-height:20px;color:var(--text-subtle)}
            @media(max-width:1180px){body[data-page="staff-community-improvements"] .cie-admin-stats{grid-template-columns:repeat(3,minmax(0,1fr))}body[data-page="staff-community-improvements"] .cie-forms{grid-template-columns:1fr}body[data-page="staff-community-improvements"] .cie-form-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
            @media(max-width:720px){body[data-page="staff-community-improvements"] .cie-admin-stats,body[data-page="staff-community-improvements"] .cie-form-grid{grid-template-columns:1fr}}
        </style>
        <div class="cie-admin">
            <section class="cie-admin-head">
                <div>
                    <h1>Community improvement event</h1>
                    <p>Launch-event command center for user suggestions, bug reports, manual rewards, leaderboard controls, and audit-backed review actions.</p>
                </div>
                <div class="cie-row-actions">
                    <a class="ghost-button" href="/community-improvements">Public page</a>
                    <a class="ghost-button" href="/api/staff/community-improvements/export?eventId=${encodeURIComponent(selectedEvent?.id ?? "")}&format=csv">Export CSV</a>
                    <a class="ghost-button" href="/api/staff/community-improvements/export?eventId=${encodeURIComponent(selectedEvent?.id ?? "")}&format=json">Export JSON</a>
                </div>
            </section>

            <section class="cie-admin-stats">
                ${renderStat("Submissions", formatNumber(stats?.total ?? 0), "In selected event")}
                ${renderStat("New", formatNumber(stats?.byStatus?.NEW ?? 0), "Awaiting review")}
                ${renderStat("Accepted", formatNumber(stats?.byStatus?.ACCEPTED ?? 0), "Accepted by staff")}
                ${renderStat("Implemented", formatNumber(stats?.byStatus?.IMPLEMENTED ?? 0), "Marked implemented")}
                ${renderStat("Credit granted", formatNumber(stats?.rewards?.credit ?? 0), "Against event pool")}
                ${renderStat("VinTokens granted", formatNumber(stats?.rewards?.vinTokens ?? 0), "Against event pool")}
            </section>

            <section class="cie-forms">
                <article class="cie-panel">
                    <h2>Create event</h2>
                    <form id="cie-create-event" class="cie-form-grid">
                        <label class="cie-wide">Name<input name="name" required value="Community Improvement Event" /></label>
                        <label class="cie-wide">Description<textarea name="description">Help improve VinDevs. Submit bugs, suggestions, and improvements. Accepted contributions may receive rewards and permanent recognition.</textarea></label>
                        <label>Status<select name="status">${eventStatuses.map((status) => option(status, status.replace(/_/g, " "), "DRAFT")).join("")}</select></label>
                        <label>Start<input name="startAt" type="datetime-local" /></label>
                        <label>End<input name="endAt" type="datetime-local" /></label>
                        <label>Credit pool<input name="rewardPoolCredits" type="number" min="0" value="5000" /></label>
                        <label>Robux pool<input name="rewardPoolRobux" type="number" min="0" value="20000" /></label>
                        <label>VinTokens pool<input name="rewardPoolVinTokens" type="number" min="0" value="10000" /></label>
                        <label class="cie-check"><input name="rightClickEnabled" type="checkbox" /> Enable right-click suggestions</label>
                        <label class="cie-check"><input name="publicLeaderboardEnabled" type="checkbox" checked /> Public leaderboard</label>
                        <label class="cie-check"><input name="publicRobuxEnabled" type="checkbox" /> Public Robux totals</label>
                        <button class="apply-button" type="submit">Create event</button>
                    </form>
                </article>

                <article class="cie-panel">
                    <h2>Selected event controls</h2>
                    ${
                        selectedEvent
                            ? `<form id="cie-update-event" class="cie-form-grid" data-event-id="${esc(selectedEvent.id)}">
                                <label class="cie-wide">Name<input name="name" value="${esc(selectedEvent.name)}" /></label>
                                <label class="cie-wide">Description<textarea name="description">${esc(selectedEvent.description)}</textarea></label>
                                <label>Status<select name="status">${eventStatuses.map((status) => option(status, status.replace(/_/g, " "), selectedEvent.status)).join("")}</select></label>
                                <label>Start<input name="startAt" type="datetime-local" value="${esc(toDatetimeLocal(selectedEvent.startAt))}" /></label>
                                <label>End<input name="endAt" type="datetime-local" value="${esc(toDatetimeLocal(selectedEvent.endAt))}" /></label>
                                <label>Credit pool<input name="rewardPoolCredits" type="number" min="0" value="${esc(selectedEvent.rewardPoolCredits)}" /></label>
                                <label>Robux pool<input name="rewardPoolRobux" type="number" min="0" value="${esc(selectedEvent.rewardPoolRobux)}" /></label>
                                <label>VinTokens pool<input name="rewardPoolVinTokens" type="number" min="0" value="${esc(selectedEvent.rewardPoolVinTokens)}" /></label>
                                <label class="cie-check"><input name="rightClickEnabled" type="checkbox" ${selectedEvent.rightClickEnabled ? "checked" : ""} /> Enable right-click suggestions</label>
                                <label class="cie-check"><input name="publicLeaderboardEnabled" type="checkbox" ${selectedEvent.publicLeaderboardEnabled ? "checked" : ""} /> Public leaderboard</label>
                                <label class="cie-check"><input name="publicRobuxEnabled" type="checkbox" ${selectedEvent.publicRobuxEnabled ? "checked" : ""} /> Public Robux totals</label>
                                <button class="apply-button" type="submit">Save event</button>
                            </form>`
                            : `<p>No selected event.</p>`
                    }
                </article>
            </section>

            <section class="cie-panel">
                <h2>Events</h2>
                <div class="table-wrapper">
                    <table>
                        <thead><tr><th>Event</th><th>Status</th><th>Start</th><th>End</th><th>Right-click</th><th>Controls</th></tr></thead>
                        <tbody>${renderEventRows(events, selectedEvent?.id ?? null)}</tbody>
                    </table>
                </div>
            </section>

            <section class="cie-panel">
                <h2>Submissions</h2>
                <form class="cie-form-grid" method="get">
                    <input type="hidden" name="eventId" value="${esc(selectedEvent?.id ?? "")}" />
                    <label>Status<select name="status"><option value="">All</option>${submissionStatuses.map((status) => option(status, status.replace(/_/g, " "), String(filters.status ?? ""))).join("")}</select></label>
                    <label>Type<select name="type"><option value="">All</option>${submissionTypes.map((type) => option(type, type.replace(/_/g, " "), String(filters.type ?? ""))).join("")}</select></label>
                    <label>Severity<select name="severity"><option value="">All</option>${severities.map((severity) => option(severity, severity, String(filters.severity ?? ""))).join("")}</select></label>
                    <label class="cie-wide">Search<input name="q" value="${esc(filters.q ?? "")}" placeholder="Title, user, URL" /></label>
                    <button class="apply-button" type="submit">Filter</button>
                </form>
                <div class="table-wrapper">
                    <table>
                        <thead>
                            <tr>
                                <th>Suggestion</th>
                                <th>Type</th>
                                <th>User</th>
                                <th>Severity</th>
                                <th>Review</th>
                                <th>Reward</th>
                                <th>Submitted</th>
                            </tr>
                        </thead>
                        <tbody>${renderSubmissionRows(submissions, submissionStatuses)}</tbody>
                    </table>
                </div>
            </section>

            <section class="cie-panel">
                <h2>Reward maintenance</h2>
                <p class="subtle">Use reward IDs from the submission detail API to revoke or adjust a previously granted reward.</p>
                <form id="cie-reward-maintenance" class="cie-form-grid">
                    <label>Reward ID<input name="rewardId" required /></label>
                    <label>Adjusted amount<input name="amount" type="number" min="1" step="1" /></label>
                    <label>Action<select name="action"><option value="adjust">Adjust numeric reward</option><option value="revoke">Revoke reward</option></select></label>
                    <label class="cie-wide">Reason<textarea name="reason"></textarea></label>
                    <label class="cie-check"><input name="overridePool" type="checkbox" /> Pool override</label>
                    <button class="apply-button" type="submit">Apply reward change</button>
                </form>
                <p class="cie-status-line" data-cie-status></p>
            </section>
        </div>
        <script>
            (() => {
                const status = document.querySelector("[data-cie-status]");
                const setStatus = (message) => { if (status) status.textContent = message || ""; };
                const toPayload = (form) => {
                    const payload = {};
                    new FormData(form).forEach((value, key) => {
                        if (payload[key]) {
                            payload[key] = [].concat(payload[key], value);
                        } else {
                            payload[key] = value;
                        }
                    });
                    form.querySelectorAll('input[type="checkbox"]').forEach((input) => {
                        payload[input.name] = input.checked;
                    });
                    return payload;
                };
                const request = async (url, options) => {
                    const response = await fetch(url, {
                        headers: { "Content-Type": "application/json" },
                        ...options,
                    });
                    const data = await response.json().catch(() => ({}));
                    if (!response.ok || data.success === false) {
                        throw new Error(data.error || "Request failed.");
                    }
                    return data;
                };
                document.getElementById("cie-create-event")?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    setStatus("Creating event...");
                    try {
                        const data = await request("/api/staff/community-improvements/events", {
                            method: "POST",
                            body: JSON.stringify(toPayload(event.currentTarget)),
                        });
                        window.location.href = "/staff/community-improvements?eventId=" + encodeURIComponent(data.event.id);
                    } catch (error) {
                        setStatus(error.message);
                    }
                });
                document.getElementById("cie-update-event")?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    setStatus("Saving event...");
                    try {
                        await request("/api/staff/community-improvements/events/" + encodeURIComponent(form.dataset.eventId), {
                            method: "PATCH",
                            body: JSON.stringify(toPayload(form)),
                        });
                        window.location.reload();
                    } catch (error) {
                        setStatus(error.message);
                    }
                });
                document.querySelectorAll("[data-event-action]").forEach((button) => {
                    button.addEventListener("click", async () => {
                        setStatus("Updating event...");
                        try {
                            await request("/api/staff/community-improvements/events/" + encodeURIComponent(button.dataset.eventId), {
                                method: "PATCH",
                                body: JSON.stringify({ action: button.dataset.eventAction }),
                            });
                            window.location.reload();
                        } catch (error) {
                            setStatus(error.message);
                        }
                    });
                });
                document.querySelectorAll(".cie-review-form").forEach((form) => {
                    form.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        setStatus("Saving review...");
                        try {
                            await request("/api/staff/community-improvements/submissions/" + encodeURIComponent(form.dataset.submissionId), {
                                method: "PATCH",
                                body: JSON.stringify(toPayload(form)),
                            });
                            window.location.reload();
                        } catch (error) {
                            setStatus(error.message);
                        }
                    });
                });
                document.querySelectorAll(".cie-reward-form").forEach((form) => {
                    form.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        setStatus("Granting reward...");
                        try {
                            await request("/api/staff/community-improvements/submissions/" + encodeURIComponent(form.dataset.submissionId) + "/rewards", {
                                method: "POST",
                                body: JSON.stringify(toPayload(form)),
                            });
                            window.location.reload();
                        } catch (error) {
                            setStatus(error.message);
                        }
                    });
                });
                document.getElementById("cie-reward-maintenance")?.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    const payload = toPayload(event.currentTarget);
                    setStatus("Updating reward...");
                    try {
                        await request("/api/staff/community-improvements/rewards/" + encodeURIComponent(payload.rewardId), {
                            method: "PATCH",
                            body: JSON.stringify(payload),
                        });
                        setStatus("Reward updated.");
                    } catch (error) {
                        setStatus(error.message);
                    }
                });
            })();
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
