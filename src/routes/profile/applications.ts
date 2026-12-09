import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import {
    load as loadApplicationsView,
    UNDECIDED_STATUSES,
    type ApplicantEvent,
} from "@/views/profile/applications";
import { renderButton, renderPage, escapeHtml } from "@utils/render";
import { UI_ICONS } from "@/utils/streamlineIcons";
import { STAFF_DEPARTMENT_DEFINITIONS } from "@/services/StaffService/definitions";

const STATUS_LABELS: Record<string, string> = {
    Pending: "Submitted",
    UnderReview: "Under review",
    Interview: "Interview",
    Approved: "Approved",
    Denied: "Denied",
    Withdrawn: "Withdrawn",
};

const STAGE_LABELS: Record<string, string> = {
    Pending: "Pending",
    UnderReview: "Under review",
    Interview: "Interview",
};

const departmentLabel = (key: string) =>
    STAFF_DEPARTMENT_DEFINITIONS.find((entry) => entry.key === key)?.label ??
    key;

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "-";
    const parsed = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(parsed.getTime())) return "-";
    return parsed.toLocaleString("en-US");
};

const describeApplicantEvent = (event: ApplicantEvent) => {
    switch (event.type) {
        case "submitted":
            return "Application submitted";
        case "claimed":
            return "Picked up for review";
        case "stage_changed": {
            const data =
                event.data && typeof event.data === "object"
                    ? (event.data as Record<string, unknown>)
                    : {};
            const to = typeof data.to === "string" ? data.to : "";
            return to
                ? `Moved to ${STAGE_LABELS[to] ?? to}`
                : "Stage updated";
        }
        case "approved":
            return "Application approved";
        case "denied":
            return "Application denied";
        case "withdrawn":
            return "You withdrew this application";
        case "notified":
            return "Decision sent to your DMs";
        case "enrolled":
            return "Enrolled as trial staff";
        default:
            return event.type;
    }
};

const pageStyles = `
    <style>
        .my-apps-list {
            display: grid;
            gap: 14px;
        }
        .my-app-card {
            display: grid;
            gap: 14px;
            padding: 18px;
            border: 1px solid rgba(255, 255, 255, 0.09);
            border-radius: 16px;
            background: rgba(12, 16, 22, 0.8);
        }
        .my-app-card__head {
            display: flex;
            flex-wrap: wrap;
            justify-content: space-between;
            gap: 12px;
            align-items: start;
        }
        .my-app-card__head h3 {
            margin: 0 0 4px;
            font-size: 1.05rem;
            letter-spacing: -0.02em;
        }
        .my-app-card__meta {
            color: rgba(226, 230, 255, 0.55);
            font-size: 0.8rem;
        }
        .my-app-status {
            display: inline-flex;
            align-items: center;
            gap: 7px;
            padding: 5px 12px;
            border-radius: var(--ds-radius-sm, 3px);
            border: 1px solid rgba(255, 255, 255, 0.14);
            font-size: 0.76rem;
            font-weight: 700;
            letter-spacing: 0.04em;
        }
        .my-app-status::before {
            content: "";
            width: 7px;
            height: 7px;
            border-radius: var(--ds-radius-sm, 3px);
            background: currentColor;
        }
        .my-app-status[data-status="Pending"] { color: #cfd6ff; }
        .my-app-status[data-status="UnderReview"] { color: #5fe3c5; border-color: rgba(95, 227, 197, 0.4); }
        .my-app-status[data-status="Interview"] { color: #f3b45e; border-color: rgba(243, 180, 94, 0.4); }
        .my-app-status[data-status="Approved"] { color: #4ecb91; border-color: rgba(78, 203, 145, 0.4); }
        .my-app-status[data-status="Denied"] { color: #ff8b8b; border-color: rgba(255, 94, 94, 0.4); }
        .my-app-status[data-status="Withdrawn"] { color: rgba(226, 230, 255, 0.5); }
        .my-app-timeline {
            margin: 0;
            padding: 0;
            list-style: none;
            display: grid;
        }
        .my-app-timeline li {
            position: relative;
            display: grid;
            gap: 2px;
            padding: 0 0 12px 20px;
        }
        .my-app-timeline li::before {
            content: "";
            position: absolute;
            left: 5px;
            top: 6px;
            width: 7px;
            height: 7px;
            border-radius: var(--ds-radius-sm, 3px);
            background: #5fe3c5;
        }
        .my-app-timeline li::after {
            content: "";
            position: absolute;
            left: 8px;
            top: 15px;
            bottom: 0;
            width: 1px;
            background: rgba(255, 255, 255, 0.09);
        }
        .my-app-timeline li:last-child::after {
            display: none;
        }
        .my-app-timeline strong {
            font-size: 0.84rem;
        }
        .my-app-timeline span {
            color: rgba(226, 230, 255, 0.5);
            font-size: 0.72rem;
        }
        .my-app-reviewer-note {
            padding: 12px 14px;
            border-left: 3px solid rgba(95, 227, 197, 0.6);
            border-radius: 8px;
            background: rgba(255, 255, 255, 0.03);
            color: rgba(240, 244, 255, 0.85);
            font-size: 0.86rem;
            white-space: pre-wrap;
            overflow-wrap: anywhere;
        }
        .my-app-card__actions {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            align-items: center;
        }
        .my-app-card__actions .withdraw-status {
            color: #ff8b8b;
            font-size: 0.78rem;
        }
        .my-apps-empty {
            display: grid;
            gap: 10px;
            justify-items: start;
            padding: clamp(24px, 4vw, 40px);
            border: 1px dashed rgba(255, 255, 255, 0.14);
            border-radius: 16px;
            background: rgba(12, 16, 22, 0.6);
        }
    </style>
`;

export async function GET(req: Request, res: Response) {
    // Reads, the applicant-visible event allow-list and the guild-name lookups
    // live in src/views/profile/applications.ts.
    const view = await loadApplicationsView(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }
    if (view.kind !== "view") {
        return res.status(500).send("Your applications are unavailable.");
    }
    const { shell } = view.envelope;
    const {
        applications,
        eventsByApplication,
        guildNames,
        activeCount,
        decidedCount,
    } = view.envelope.data;

    const cardsMarkup = applications.length
        ? (
              await Promise.all(
                  applications.map(async (application) => {
                      const status = String(application.status);
                      const statusLabel = STATUS_LABELS[status] ?? status;
                      const guildName =
                          guildNames[application.guildId] ??
                          application.guildId;
                      const appEvents =
                          eventsByApplication[application.id] ?? [];
                      const timelineItems = appEvents.length
                          ? appEvents
                                .map(
                                    (event) => `
                                        <li>
                                            <strong>${escapeHtml(
                                                describeApplicantEvent(event),
                                            )}</strong>
                                            <span>${escapeHtml(
                                                formatDate(event.createdAt),
                                            )}</span>
                                        </li>
                                    `,
                                )
                                .join("")
                          : `
                                <li>
                                    <strong>Application submitted</strong>
                                    <span>${escapeHtml(
                                        formatDate(application.createdAt),
                                    )}</span>
                                </li>
                            `;
                      const reviewerNote =
                          application.reviewerMessage &&
                          !UNDECIDED_STATUSES.has(status)
                              ? `<div class="my-app-reviewer-note">${escapeHtml(
                                    application.reviewerMessage,
                                )}</div>`
                              : "";
                      const withdrawMarkup = UNDECIDED_STATUSES.has(status)
                          ? `
                                <div class="my-app-card__actions">
                                    <button class="vd-iconbtn vd-iconbtn--lg vd-iconbtn--box vd-iconbtn--danger" type="button" data-withdraw-app="${escapeHtml(
                                        application.id,
                                    )}" aria-label="Withdraw application" data-vd-tip="Withdraw application">${UI_ICONS.reply}</button>
                                    <span class="withdraw-status" data-withdraw-status="${escapeHtml(
                                        application.id,
                                    )}"></span>
                                </div>
                            `
                          : "";
                      return `
                            <article class="my-app-card" data-app-card="${escapeHtml(
                                application.id,
                            )}">
                                <div class="my-app-card__head">
                                    <div>
                                        <h3>${escapeHtml(
                                            departmentLabel(
                                                application.departmentKey,
                                            ),
                                        )}</h3>
                                        <div class="my-app-card__meta">
                                            ${escapeHtml(guildName)} -
                                            Submitted ${escapeHtml(
                                                formatDate(
                                                    application.createdAt,
                                                ),
                                            )}
                                        </div>
                                    </div>
                                    <span class="my-app-status" data-status="${escapeHtml(
                                        status,
                                    )}">${escapeHtml(statusLabel)}</span>
                                </div>
                                <ol class="my-app-timeline">
                                    ${timelineItems}
                                </ol>
                                ${reviewerNote}
                                ${withdrawMarkup}
                            </article>
                        `;
                  }),
              )
          ).join("")
        : `
            <div class="my-apps-empty">
                <strong>No staff applications yet</strong>
                <p class="subtle">Browse the open roles on the careers page and apply to a team that matches you.</p>
                ${renderButton({
                    label: "View open roles",
                    href: "/staff/apps",
                    tone: "primary",
                })}
            </div>
        `;

    const body = `
        ${pageStyles}
        <section class="hero">
            <div>
                <div class="subtle">Careers - VinDevs</div>
                <h1>My applications</h1>
                <p>Track every staff application you have submitted, follow its progress, and withdraw while it is still undecided.</p>
                <div style="margin-top:12px;display:flex;gap:12px;flex-wrap:wrap;">
                    ${renderButton({
                        label: "Browse open roles",
                        href: "/staff/apps",
                        size: "sm",
                    })}
                    ${renderButton({
                        label: "Skill admissions",
                        href: "/profile/admissions",
                        size: "sm",
                        tone: "ghost",
                    })}
                </div>
            </div>
            <div class="stat-cards">
                <div class="stat-card decorated" style="--decoration-accent:var(--accent-primary);">
                    <strong>${escapeHtml(String(activeCount))}</strong>
                    <span>In progress</span>
                </div>
                <div class="stat-card">
                    <strong>${escapeHtml(String(decidedCount))}</strong>
                    <span>Decided</span>
                </div>
            </div>
        </section>
        <div class="my-apps-list">
            ${cardsMarkup}
        </div>
        <script>
            document.addEventListener("DOMContentLoaded", function () {
                document.querySelectorAll("[data-withdraw-app]").forEach((button) => {
                    button.addEventListener("click", async () => {
                        const id = button.getAttribute("data-withdraw-app");
                        if (!id) return;
                        const confirmed = await window.VinDialog.confirm({
                            title: "Withdraw application",
                            body: "Withdraw this application? Reviewers will no longer consider it.",
                            confirmLabel: "Withdraw",
                            danger: true,
                        });
                        if (!confirmed) {
                            return;
                        }
                        const statusEl = document.querySelector(
                            '[data-withdraw-status="' + id + '"]'
                        );
                        button.setAttribute("disabled", "true");
                        try {
                            const response = await fetch(
                                "/api/staff/applications/" + encodeURIComponent(id) + "/withdraw",
                                {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    credentials: "include",
                                    body: "{}",
                                }
                            );
                            const payload = await response.json();
                            if (!response.ok) {
                                throw new Error(payload.error || "Unable to withdraw.");
                            }
                            window.location.reload();
                        } catch (error) {
                            if (statusEl) {
                                statusEl.textContent =
                                    (error && error.message) || "Unable to withdraw.";
                            }
                            button.removeAttribute("disabled");
                        }
                    });
                });
            });
        </script>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
