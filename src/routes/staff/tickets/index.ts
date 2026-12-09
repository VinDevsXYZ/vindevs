import type { Request, Response } from "express";
import {
    escapeHtml,
    renderButton,
    renderHero,
    renderPage,
    renderSection,
} from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/tickets";
import { respondStaffNonView } from "../_denied";

const formatDate = (value: Date | string | null | undefined) => {
    if (!value) return "-";
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime())
        ? "-"
        : date.toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
          });
};

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return void respondStaffNonView(result, res);
    const { shell, data } = result.envelope;

    if (data.state === "sign_in") {
        return res.status(401).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Tickets",
                    title: "Staff access required",
                    description:
                        "Sign in with a staffed Discord account to manage tickets.",
                    actions: [
                        renderButton({
                            label: "Sign in",
                            href: "/login/start",
                            tone: "primary",
                        }),
                    ],
                }),
            })
        );
    }

    if (data.state === "forbidden") {
        return res.status(403).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Tickets",
                    title: "Ticket access required",
                    description:
                        "Moderation, Administration, Community Representatives, or Scam Investigation access is required to manage tickets.",
                }),
            })
        );
    }

    const {
        tickets, counts, scamTicketCount, isScamFocused, scamQueues,
        statusFilter, typeFilter, queueQuery, searchQuery,
    } = data;

    const rows = tickets.length
        ? tickets
              .map((ticket) => {
                  const { statusLabel, typeLabel } = ticket;
                  const queueLabel = ticket.queue ?? "Unassigned";
                  const assigneeLabel = ticket.assigneeId ?? "Unassigned";
                  return `
                <tr>
                    <td><a href="/staff/tickets/${escapeHtml(ticket.id)}" class="ghost-link">${escapeHtml(
                        ticket.id
                    )}</a></td>
                    <td>${escapeHtml(ticket.title)}</td>
                    <td>${escapeHtml(typeLabel)}</td>
                    <td><span class="status-pill" data-status="${escapeHtml(
                        statusLabel
                    )}">${escapeHtml(statusLabel)}</span></td>
                    <td>${escapeHtml(queueLabel)}</td>
                    <td>${escapeHtml(ticket.requesterId)}</td>
                    <td>${escapeHtml(assigneeLabel)}</td>
                    <td>${escapeHtml(formatDate(ticket.updatedAt))}</td>
                    <td class="table-actions">
                        <a class="apply-button" href="/staff/tickets/${escapeHtml(
                            ticket.id
                        )}">Open</a>
                    </td>
                </tr>
            `;
              })
              .join("")
        : `
            <tr>
                <td colspan="9" class="subtle">No tickets match these filters.</td>
            </tr>
        `;

    const statusOptions = [
        `<option value="">All statuses</option>`,
        ...data.statusOptions.map(
            ({ value: status, label }) =>
                `<option value="${escapeHtml(status)}"${ 
                    status === statusFilter ? " selected" : ""
                }>${escapeHtml(label)}</option>`
        ),
    ].join("");

    const typeOptions = [
        `<option value="">All types</option>`,
        ...data.typeOptions.map(
            ({ value: type, label }) =>
                `<option value="${escapeHtml(type)}"${ 
                    type === typeFilter ? " selected" : ""
                }>${escapeHtml(label)}</option>`
        ),
    ].join("");

    const hero = renderHero({
        eyebrow: "Staff",
        title: isScamFocused ? "Scam Investigation Issues" : "Ticket management",
        description:
            isScamFocused
                ? "Fraud reports, marketplace disputes, and scam evidence routed for investigation."
                : "Triaging every request across fraud, admissions, marketplace, and safety queues.",
        actions: [
            renderButton({ label: "Open support", href: "/tickets", tone: "ghost" }),
        ],
    });

    const scamQueueLinks = scamQueues.map((queue) => {
        const href = `/staff/tickets?queue=${encodeURIComponent(queue)}`;
        return `<a class="ticket-queue-chip" href="${escapeHtml(href)}">${escapeHtml(
            queue
        )}</a>`;
    }).join("");

    const filters = renderSection({
        title: "Queue filters",
        subtitle: "Narrow down the ticket list by status, type, queue, or keyword.",
        tone: "surface",
        body: `
            <form class="ticket-filter-form" method="GET" action="/staff/tickets">
                <div class="form-field">
                    <label for="filter-status">Status</label>
                    <select id="filter-status" name="status" data-select-panel>
                        ${statusOptions}
                    </select>
                </div>
                <div class="form-field">
                    <label for="filter-type">Type</label>
                    <select id="filter-type" name="type" data-select-panel>
                        ${typeOptions}
                    </select>
                </div>
                <div class="form-field">
                    <label for="filter-queue">Queue</label>
                    <input id="filter-queue" name="queue" placeholder="fraud / admissions / marketplace" value="${escapeHtml(
                        queueQuery
                    )}" />
                </div>
                <div class="form-field">
                    <label for="filter-search">Search</label>
                    <input id="filter-search" name="q" placeholder="Ticket ID, requester, or keyword" value="${escapeHtml(
                        searchQuery
                    )}" />
                </div>
                <div class="ticket-filter-actions">
                    <button class="apply-button" type="submit">Apply filters</button>
                    ${renderButton({
                        label: "Reset",
                        href: "/staff/tickets",
                        tone: "ghost",
                        size: "sm",
                    })}
                </div>
            </form>
            <div class="ticket-queue-chips" aria-label="Scam investigation queues">
                <span>Scam queues</span>
                ${scamQueueLinks}
            </div>
        `,
    });

    const queueSection = renderSection({
        title: "All tickets",
        subtitle: `Showing ${tickets.length} ticket${tickets.length === 1 ? "" : "s"}.`,
        tone: "surface",
        body: `
            <div class="ticket-management-stats">
                <div class="stat-card">
                    <strong>${counts.OPEN}</strong>
                    <span>Open</span>
                </div>
                <div class="stat-card">
                    <strong>${counts.IN_REVIEW}</strong>
                    <span>In Review</span>
                </div>
                <div class="stat-card">
                    <strong>${counts.CLOSED}</strong>
                    <span>Closed</span>
                </div>
                <div class="stat-card">
                    <strong>${scamTicketCount}</strong>
                    <span>Scam-related</span>
                </div>
            </div>
            <div class="table-wrapper">
                <table>
                    <thead>
                        <tr>
                            <th>Ticket ID</th>
                            <th>Subject</th>
                            <th>Type</th>
                            <th>Status</th>
                            <th>Queue</th>
                            <th>Requester</th>
                            <th>Assignee</th>
                            <th>Updated</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows}
                    </tbody>
                </table>
            </div>
        `,
    });

    const body = `
        ${hero}
        <div class="section-group">
            ${filters}
            ${queueSection}
        </div>
    `;

    return res.send(
        renderPage({
            ...shell,
            body,
        })
    );
}
