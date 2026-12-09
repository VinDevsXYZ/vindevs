import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadTicketsView } from "@/views/tickets";
import { escapeHtml, renderButton, renderPage } from "@utils/render";
import { sanitizeUserText } from "@/utils/textFilter";
import {
    TICKET_STATUS_LABELS,
    TICKET_TYPE_LABELS,
    TICKET_TYPE_ORDER,
} from "@/services/TicketMetadata";
import { TicketStatus } from "@/../generated/prisma";
import { STREAMLINE_ICONS } from "@/utils/streamlineIcons";

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "-";
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime())
        ? "-"
        : date.toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
          });
};

const summarize = (value: string, limit = 140) =>
    value.length > limit ? `${value.slice(0, limit - 1)}...` : value;

const ICONS = {
    open: STREAMLINE_ICONS.clock,
    review: STREAMLINE_ICONS.eye,
    closed: STREAMLINE_ICONS.check,
    account: STREAMLINE_ICONS.role,
    safety: STREAMLINE_ICONS.shieldCheck,
    marketplace: STREAMLINE_ICONS.marketplace,
} as const;

export async function GET(req: Request, res: Response) {
    // Reads live in src/views/tickets/index.ts, scoped to this visitor's own
    // tickets rather than the staff queue.
    const view = await loadTicketsView(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }
    if (view.kind !== "view") {
        return res.status(500).send("Tickets unavailable.");
    }
    const { shell } = view.envelope;
    const {
        tickets: userTickets,
        counts,
        query: searchQuery,
        isStaff,
    } = view.envelope.data;
    const sessionUser = shell.sessionUser;

    const ticketCards = userTickets.length
        ? userTickets
              .map((ticket) => {
                  const statusLabel = TICKET_STATUS_LABELS[ticket.status] ?? "Open";
                  const typeLabel = TICKET_TYPE_LABELS[ticket.type] ?? "Ticket";
                  const summary = summarize(
                      sanitizeUserText(String(ticket.description ?? ""))
                  );
                  const queueLabel = ticket.assignedQueue
                      ? `Queue: ${ticket.assignedQueue}`
                      : "Queue: Unassigned";
                  const updatedAt = formatDate(ticket.updatedAt);
                  const attachmentCount = ticket.attachments?.length ?? 0;

                  return `
                <article class="card support-ticket-card u-stack-10">
                    <header class="support-ticket-card__header">
                        <div>
                            <a class="support-ticket-title" href="/tickets/${escapeHtml(
                                ticket.id
                            )}">${escapeHtml(sanitizeUserText(ticket.title))}</a>
                            <div class="support-ticket-subtitle">${escapeHtml(
                                typeLabel
                            )} | ${escapeHtml(queueLabel)}</div>
                        </div>
                        <span class="status-pill" data-status="${escapeHtml(
                            statusLabel
                        )}">${escapeHtml(statusLabel)}</span>
                    </header>
                    <p class="support-ticket-summary">${escapeHtml(summary)}</p>
                    <div class="support-ticket-meta">
                        <span>Ticket ${escapeHtml(ticket.id)}</span>
                        <span>Updated ${escapeHtml(updatedAt)}</span>
                        <span>${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"}</span>
                    </div>
                </article>
            `;
              })
              .join("")
        : `
            <div class="support-empty">
                <strong>${searchQuery ? "No tickets found." : "No tickets yet."}</strong>
                <p class="subtle">${
                    searchQuery
                        ? "Try a different word or clear your search."
                        : "Submit a request and it will show up here for tracking."
                }</p>
            </div>
        `;

    const typeOptions = TICKET_TYPE_ORDER.map(
        (type) =>
            `<option value="${escapeHtml(type)}">${escapeHtml(
                TICKET_TYPE_LABELS[type]
            )}</option>`
    ).join("");

    const hero = `
        <section class="hero support-hero motion-element">
            <div>
                <h1>Support</h1>
                <p>See your requests and replies in one place.</p>
                <form class="support-search" method="GET" action="/tickets">
                    <input type="search" name="q" placeholder="Search your tickets" aria-label="Search tickets" value="${escapeHtml(
                        searchQuery
                    )}" />
                    <button class="ghost-button" type="submit">Search</button>
                </form>
                <p class="subtle">Tip: search by subject, ticket id, or a keyword.</p>
            </div>
            <div class="support-summary">
                <div class="stat-card">
                    <span class="stat-card-icon" aria-hidden="true">${ICONS.open}</span>
                    <strong>${counts[TicketStatus.OPEN]}</strong>
                    <span>Open</span>
                </div>
                <div class="stat-card">
                    <span class="stat-card-icon" aria-hidden="true">${ICONS.review}</span>
                    <strong>${counts[TicketStatus.IN_REVIEW]}</strong>
                    <span>In Review</span>
                </div>
                <div class="stat-card">
                    <span class="stat-card-icon" aria-hidden="true">${ICONS.closed}</span>
                    <strong>${counts[TicketStatus.CLOSED]}</strong>
                    <span>Closed</span>
                </div>
            </div>
        </section>
    `;

    const staffFields = isStaff
        ? `
                        <div class="form-field">
                            <label for="support-subject">Subject ID</label>
                            <input id="support-subject" name="subjectId" placeholder="Discord ID (optional)" />
                            <small>Useful for user reports.</small>
                        </div>
                        <div class="form-field">
                            <label for="support-queue">Queue</label>
                            <input id="support-queue" name="assignedQueue" list="ticket-queues" placeholder="fraud / admissions / marketplace" />
                            <datalist id="ticket-queues">
                                <option value="management"></option>
                                <option value="fraud"></option>
                                <option value="scam-investigation"></option>
                                <option value="asset-dispute"></option>
                                <option value="asset-listing-report"></option>
                                <option value="portfolio-report"></option>
                                <option value="admissions"></option>
                                <option value="marketplace"></option>
                                <option value="moderation"></option>
                            </datalist>
                            <small>Optional routing hint.</small>
                        </div>
        `
        : "";

    const supportGrid = `
        <div class="support-grid">
            <article class="panel support-panel">
                <header class="support-panel__header">
                    <div>
                        <h2>Submit a ticket</h2>
                        <p class="subtle">Tell us what you need. Add links or proof if you have any.</p>
                    </div>
                    ${renderButton({ label: "View my tickets", href: "#ticket-list", tone: "ghost" })}
                </header>
                <form id="support-ticket-form" class="support-form">
                    <div class="support-form-grid">
                        <div class="form-field">
                            <label for="support-title">Subject<span class="field-required">*</span></label>
                            <input id="support-title" name="title" placeholder="Short title" required />
                            <small>Short and clear.</small>
                        </div>
                        <div class="form-field">
                            <label for="support-type">Ticket type<span class="field-required">*</span></label>
                            <select id="support-type" name="type" required data-select-panel>
                                ${typeOptions}
                            </select>
                            <small>Helps us route you fast.</small>
                        </div>
                        <div class="form-field support-span-2">
                            <label for="support-description">Description<span class="field-required">*</span></label>
                            <textarea id="support-description" name="description" rows="4" placeholder="What happened, when, and what you want us to do." required></textarea>
                        </div>
                        ${staffFields}
                        <div class="form-field support-span-2">
                            <label for="support-attachments">Attachments</label>
                            <input id="support-attachments" name="attachments" placeholder="Paste comma-separated URLs" />
                            <small>Share links, proof, or screenshots.</small>
                        </div>
                    </div>
                    <div class="support-form-actions">
                        <button class="apply-button" type="submit">Send ticket</button>
                        <span class="subtle">We will reply in your ticket.</span>
                    </div>
                    <p class="form-status" id="support-ticket-status" style="display:none;"></p>
                </form>
            </article>
            <article class="panel support-panel" id="ticket-list">
                <header class="support-panel__header">
                    <div>
                        <h2>My tickets</h2>
                        <p class="subtle">Track status, updates, and responses.</p>
                    </div>
                    ${renderButton({ label: "Refresh", href: "/tickets", tone: "ghost" })}
                </header>
                <div class="support-ticket-list">
                    ${ticketCards}
                </div>
            </article>
        </div>
        <section class="support-help">
            <article class="panel support-panel">
                <h3>Popular help topics</h3>
                <div class="support-topic-grid">
                    <div class="support-topic">
                        <span class="support-topic-icon" aria-hidden="true">${ICONS.account}</span>
                        <div>
                            <strong>Account & verification</strong>
                            <p class="subtle">Issues with login, onboarding, or role syncs.</p>
                        </div>
                    </div>
                    <div class="support-topic">
                        <span class="support-topic-icon" aria-hidden="true">${ICONS.safety}</span>
                        <div>
                            <strong>Fraud & safety</strong>
                            <p class="subtle">Report scams, chargebacks, or suspicious activity.</p>
                        </div>
                    </div>
                    <div class="support-topic">
                        <span class="support-topic-icon" aria-hidden="true">${ICONS.marketplace}</span>
                        <div>
                            <strong>Marketplace support</strong>
                            <p class="subtle">Questions about listings, edits, or reviews.</p>
                        </div>
                    </div>
                </div>
            </article>
        </section>
        <script>
            (() => {
                const form = document.getElementById("support-ticket-form");
                const status = document.getElementById("support-ticket-status");
                if (!form || !status) return;
                const submitButton = form.querySelector("button[type='submit']");
                const setStatus = (message, tone) => {
                    status.textContent = message || "";
                    status.style.display = message ? "block" : "none";
                    status.style.color =
                        tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                };

                form.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    if (submitButton) submitButton.setAttribute("disabled", "true");
                    setStatus("Submitting ticket...", "info");

                    try {
                        const payload = Object.fromEntries(new FormData(form));
                        const response = await fetch("/api/tickets", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "include",
                            body: JSON.stringify(payload),
                        });
                        const result = await response.json().catch(() => null);
                        if (!response.ok || !result?.success) {
                            throw new Error(result?.error || "Failed to submit ticket.");
                        }
                        const ticketId = result?.ticket?.id;
                        if (ticketId) {
                            window.location.href = "/tickets/" + encodeURIComponent(ticketId);
                            return;
                        }
                        setStatus("Ticket submitted.", "success");
                        form.reset();
                    } catch (error) {
                        setStatus(
                            error && error.message ? error.message : "Unable to submit ticket.",
                            "error"
                        );
                    } finally {
                        if (submitButton) submitButton.removeAttribute("disabled");
                    }
                });
            })();
        </script>
    `;

    const page = renderPage({
        ...shell,
        body: `${hero}${supportGrid}`,
    });

    return res.send(page);
}
