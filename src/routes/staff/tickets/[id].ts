import type { Request, Response } from "express";
import {
    escapeHtml,
    renderButton,
    renderHero,
    renderPage,
    serializeJsonForScript,
} from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/staff/tickets/[id]";
import { respondStaffNonView } from "../_denied";

const formatDateTime = (value: Date | string | null | undefined) => {
    if (!value) return "-";
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime())
        ? "-"
        : date.toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
          });
};

const renderAttachmentList = (attachments: string[]) => {
    if (!attachments.length) {
        return '<p class="subtle">No attachments.</p>';
    }
    const items = attachments
        .map(
            (item) => {
                const trimmed = String(item ?? "").trim();
                const safeLabel = escapeHtml(trimmed || "Attachment");
                const isLink = /^https?:\/\//i.test(trimmed);
                return isLink
                    ? `<li><a href="${safeLabel}" target="_blank" rel="noopener">${safeLabel}</a></li>`
                    : `<li><span>${safeLabel}</span></li>`;
            }
        )
        .join("");
    return `<ul class="ticket-attachment-list">${items}</ul>`;
};

const buildFallbackAvatar = (discordId: string) => {
    const numericId = Number(discordId);
    if (!Number.isFinite(numericId)) return null;
    return `https://cdn.discordapp.com/embed/avatars/${numericId % 5}.png`;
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

    if (data.state === "not_found") {
        return res.status(404).send(
            renderPage({
                ...shell,
                body: `
                    <section class="panel">
                        <h2>Ticket not found</h2>
                        <p class="subtle">We could not find that ticket.</p>
                        ${renderButton({
                            label: "Back to ticket queue",
                            href: "/staff/tickets",
                            tone: "ghost",
                        })}
                    </section>
                `,
            })
        );
    }

    if (data.state === "restricted") {
        return res.status(403).send(
            renderPage({
                ...shell,
                body: renderHero({
                    eyebrow: "Tickets",
                    title: "Access restricted",
                    description:
                        "This ticket is outside your staff department's ticket queue.",
                }),
            })
        );
    }

    const { ticket } = data;
    const {
        statusLabel, typeLabel, isAssetDispute, isScamRelated,
        title: safeTitle, description: safeDescription, requesterId: requesterLabel,
    } = ticket;
    const subjectLabel = ticket.displayedSubjectId ?? "-";
    const queueLabel = ticket.assignedQueue ?? "Unassigned";
    const assignedTo = ticket.assigneeId ?? "Unassigned";
    const turnLabel = { open: "Open", buyer: "Buyer", seller: "Seller", participant: "Participant" }[ticket.turn];

    const commentCards = ticket.comments?.length
        ? ticket.comments
              .map((comment) => {
                  const { authorId: author, authorName } = comment;
                  const avatarUrl = comment.avatarUrl ?? (author ? buildFallbackAvatar(author) : null);
                  const avatarMarkup = avatarUrl
                      ? `<span class="ticket-comment__avatar"><img src="${escapeHtml(
                            avatarUrl
                        )}" alt="${escapeHtml(authorName)}" /></span>`
                      : `<span class="ticket-comment__avatar">${escapeHtml(
                            authorName?.slice(0, 1).toUpperCase() ?? "?"
                        )}</span>`;
                  const authorIdMarkup =
                      comment.hasDisplayName && author
                          ? `<span class="ticket-comment__author-id">${escapeHtml(author)}</span>`
                          : "";
                  const createdAt = formatDateTime(comment.createdAt);
                  const attachmentList = (comment.attachments?.length ?? 0)
                      ? renderAttachmentList(comment.attachments ?? [])
                      : "";
                  const safeBody = comment.body;
                  return `
                    <article class="ticket-comment">
                        <header class="ticket-comment__header">
                            <div class="ticket-comment__author">
                                ${avatarMarkup}
                                <div class="ticket-comment__author-meta">
                                    <strong>${escapeHtml(authorName ?? "Unknown")}</strong>
                                    ${authorIdMarkup}
                                </div>
                            </div>
                            <span class="ticket-comment__timestamp">${escapeHtml(createdAt)}</span>
                        </header>
                        <p>${escapeHtml(safeBody)}</p>
                        ${attachmentList}
                    </article>
                `;
              })
              .join("")
        : '<p class="subtle">No updates yet. Add the first reply below.</p>';

    const turnControls = isAssetDispute
        ? `
            <article class="panel">
                <h3>Turn control</h3>
                <p class="subtle">Current turn: <strong>${escapeHtml(turnLabel)}</strong></p>
                <div class="ticket-turn-actions">
                    <button type="button" class="apply-button" data-turn-owner="${escapeHtml(
                        ticket.createdById
                    )}">Buyer</button>
                    <button type="button" class="apply-button" data-turn-owner="${escapeHtml(
                        ticket.subjectId ?? ""
                    )}" ${ticket.subjectId ? "" : "disabled"}>Seller</button>
                    <button type="button" class="ghost-button" data-turn-owner="">Open</button>
                </div>
                <p class="form-status" data-turn-status style="display:none;margin:10px 0 0;"></p>
            </article>
        `
        : "";

    const statusOptions = ticket.statusOptions.map(
        ({ value: status, label }) =>
            `<option value="${escapeHtml(status)}"${ 
                status === ticket.status ? " selected" : ""
            }>${escapeHtml(label)}</option>`
    ).join("");

    const typeOptions = ticket.typeOptions.map(
        ({ value: type, label }) =>
            `<option value="${escapeHtml(type)}"${ 
                type === ticket.type ? " selected" : ""
            }>${escapeHtml(label)}</option>`
    ).join("");

    const body = `
        <section class="ticket-detail">
            <header class="ticket-detail__header">
                <div>
                    <div class="subtle">Ticket ${escapeHtml(ticket.id)}</div>
                <h1>${escapeHtml(safeTitle)}</h1>
                <p class="ticket-detail__subtitle">${escapeHtml(typeLabel)} | ${escapeHtml(
        queueLabel
    )}</p>
                    ${
                        isScamRelated
                            ? '<div class="ticket-investigation-badge">Scam investigation related</div>'
                            : ""
                    }
                </div>
                <div class="ticket-detail__status">
                    <span class="status-pill" data-status="${escapeHtml(
                        statusLabel
                    )}">${escapeHtml(statusLabel)}</span>
                </div>
            </header>
            <div class="ticket-detail-grid">
                <div class="ticket-detail-thread">
                    <article class="panel">
                        <h2>Request details</h2>
                        <p>${escapeHtml(safeDescription)}</p>
                        ${renderAttachmentList(ticket.attachments ?? [])}
                    </article>
                    <article class="panel">
                        <h2>Conversation</h2>
                        <div class="ticket-comment-list u-stack-12">
                            ${commentCards}
                        </div>
                    </article>
                    <article class="panel">
                        <h2>Reply to requester</h2>
                        <form id="ticket-reply-form u-stack-12" class="ticket-reply-form u-stack-12">
                            <div class="form-field">
                                <label for="ticket-reply-body">Message</label>
                                <textarea id="ticket-reply-body" name="body" rows="4" required></textarea>
                            </div>
                            <div class="form-field">
                                <label for="ticket-reply-attachments">Attachments</label>
                                <input id="ticket-reply-attachments" name="attachments" placeholder="Comma-separated URLs" />
                            </div>
                            <div class="ticket-reply-actions">
                                <button type="submit" class="apply-button">Send reply</button>
                                <span class="subtle">Replies are visible to the requester.</span>
                            </div>
                            <p class="form-status" id="ticket-reply-status" style="display:none;"></p>
                        </form>
                    </article>
                </div>
                <aside class="ticket-detail-sidebar">
                    <article class="panel">
                        <h3>Ticket info</h3>
                        <div class="ticket-detail-meta">
                            <div>
                                <span class="subtle">Requester</span>
                                <strong>${escapeHtml(requesterLabel)}</strong>
                            </div>
                            <div>
                                <span class="subtle">Subject</span>
                                <strong>${escapeHtml(subjectLabel)}</strong>
                            </div>
                            <div>
                                <span class="subtle">Queue</span>
                                <strong>${escapeHtml(queueLabel)}</strong>
                            </div>
                            <div>
                                <span class="subtle">Assigned to</span>
                                <strong>${escapeHtml(assignedTo)}</strong>
                            </div>
                            <div>
                                <span class="subtle">Status</span>
                                <strong>${escapeHtml(statusLabel)}</strong>
                            </div>
                            <div>
                                <span class="subtle">Created</span>
                                <strong>${escapeHtml(formatDateTime(ticket.createdAt))}</strong>
                            </div>
                            <div>
                                <span class="subtle">Last updated</span>
                                <strong>${escapeHtml(formatDateTime(ticket.updatedAt))}</strong>
                            </div>
                        </div>
                    </article>
                    ${turnControls}
                    <article class="panel">
                        <h3>Staff controls</h3>
                        <form id="ticket-status-form" class="ticket-control-form">
                            <div class="form-field">
                                <label for="ticket-status">Status</label>
                                <select id="ticket-status" name="status" data-select-panel>
                                    ${statusOptions}
                                </select>
                            </div>
                            <button class="apply-button" type="submit">Update status</button>
                        </form>
                        <button class="ghost-button" type="button" data-assign-ticket>Assign to me</button>
                        <form id="ticket-details-form" class="ticket-control-form" style="margin-top:12px;">
                            <div class="form-field">
                                <label for="ticket-type">Type</label>
                                <select id="ticket-type" name="type" data-select-panel>
                                    ${typeOptions}
                                </select>
                            </div>
                            <div class="form-field">
                                <label for="ticket-queue">Queue</label>
                                <input id="ticket-queue" name="assignedQueue" value="${escapeHtml(
                                    ticket.assignedQueue ?? ""
                                )}" placeholder="fraud / admissions / marketplace" />
                            </div>
                            <div class="form-field">
                                <label for="ticket-subject">Subject ID</label>
                                <input id="ticket-subject" name="subjectId" value="${escapeHtml(
                                    ticket.subjectId ?? ""
                                )}" placeholder="Discord ID" />
                            </div>
                            <button class="ghost-button" type="submit">Update details</button>
                        </form>
                        ${renderButton({
                            label: "Back to Ticket Management",
                            href: "/staff/tickets",
                            tone: "ghost",
                            size: "sm",
                        })}
                        <p class="form-status" id="ticket-staff-status" style="display:none;"></p>
                    </article>
                </aside>
            </div>
        </section>
        <script>
            (() => {
                const ticketId = ${serializeJsonForScript(ticket.id)};
                const replyForm = document.getElementById("ticket-reply-form u-stack-12");
                const replyStatus = document.getElementById("ticket-reply-status");
                const statusForm = document.getElementById("ticket-status-form");
                const detailsForm = document.getElementById("ticket-details-form");
                const staffStatus = document.getElementById("ticket-staff-status");
                const assignButton = document.querySelector("[data-assign-ticket]");
                const turnButtons = document.querySelectorAll("[data-turn-owner]");
                const turnStatus = document.querySelector("[data-turn-status]");

                const setStatus = (el, message, tone) => {
                    if (!el) return;
                    el.textContent = message || "";
                    el.style.display = message ? "block" : "none";
                    el.style.color =
                        tone === "error" ? "#ff5c5c" : tone === "success" ? "#16f59b" : "#c5c7ce";
                };

                if (replyForm && replyStatus) {
                    const submitButton = replyForm.querySelector("button[type='submit']");
                    replyForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        if (submitButton) submitButton.setAttribute("disabled", "true");
                        setStatus(replyStatus, "Sending reply...", "info");

                        try {
                            const payload = Object.fromEntries(new FormData(replyForm));
                            const response = await fetch("/api/tickets/" + ticketId + "/comment", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                credentials: "include",
                                body: JSON.stringify(payload),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Failed to post reply.");
                            }
                            window.location.reload();
                        } catch (error) {
                            setStatus(
                                replyStatus,
                                error && error.message ? error.message : "Unable to post reply.",
                                "error"
                            );
                        } finally {
                            if (submitButton) submitButton.removeAttribute("disabled");
                        }
                    });
                }

                if (statusForm && staffStatus) {
                    statusForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        const submitButton = statusForm.querySelector("button[type='submit']");
                        if (submitButton) submitButton.setAttribute("disabled", "true");
                        setStatus(staffStatus, "Updating status...", "info");

                        try {
                            const payload = Object.fromEntries(new FormData(statusForm));
                            const response = await fetch("/api/tickets/" + ticketId + "/status", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                credentials: "include",
                                body: JSON.stringify(payload),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Failed to update status.");
                            }
                            window.location.reload();
                        } catch (error) {
                            setStatus(
                                staffStatus,
                                error && error.message ? error.message : "Unable to update status.",
                                "error"
                            );
                        } finally {
                            if (submitButton) submitButton.removeAttribute("disabled");
                        }
                    });
                }

                if (assignButton && staffStatus) {
                    assignButton.addEventListener("click", async () => {
                        assignButton.setAttribute("disabled", "true");
                        setStatus(staffStatus, "Assigning ticket...", "info");
                        try {
                            const response = await fetch("/api/tickets/" + ticketId + "/assign", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                credentials: "include",
                                body: JSON.stringify({}),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Failed to assign ticket.");
                            }
                            window.location.reload();
                        } catch (error) {
                            setStatus(
                                staffStatus,
                                error && error.message ? error.message : "Unable to assign ticket.",
                                "error"
                            );
                            assignButton.removeAttribute("disabled");
                        }
                    });
                }

                if (turnButtons.length && turnStatus) {
                    turnButtons.forEach((button) => {
                        button.addEventListener("click", async () => {
                            const turnOwnerId = button.getAttribute("data-turn-owner") || "";
                            button.setAttribute("disabled", "true");
                            setStatus(turnStatus, "Updating turn...", "info");

                            try {
                                const response = await fetch("/api/tickets/" + ticketId + "/turn", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    credentials: "include",
                                    body: JSON.stringify({ turnOwnerId }),
                                });
                                const result = await response.json().catch(() => null);
                                if (!response.ok || !result?.success) {
                                    throw new Error(result?.error || "Failed to update turn.");
                                }
                                window.location.reload();
                            } catch (error) {
                                setStatus(
                                    turnStatus,
                                    error && error.message ? error.message : "Unable to update turn.",
                                    "error"
                                );
                            } finally {
                                button.removeAttribute("disabled");
                            }
                        });
                    });
                }

                if (detailsForm && staffStatus) {
                    detailsForm.addEventListener("submit", async (event) => {
                        event.preventDefault();
                        const submitButton = detailsForm.querySelector("button[type='submit']");
                        if (submitButton) submitButton.setAttribute("disabled", "true");
                        setStatus(staffStatus, "Updating details...", "info");

                        try {
                            const payload = Object.fromEntries(new FormData(detailsForm));
                            const response = await fetch("/api/tickets/" + ticketId + "/update", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                credentials: "include",
                                body: JSON.stringify(payload),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Failed to update details.");
                            }
                            window.location.reload();
                        } catch (error) {
                            setStatus(
                                staffStatus,
                                error && error.message ? error.message : "Unable to update details.",
                                "error"
                            );
                        } finally {
                            if (submitButton) submitButton.removeAttribute("disabled");
                        }
                    });
                }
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
