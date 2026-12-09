import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadTicketView } from "@/views/tickets/[id]";
import { escapeHtml, renderButton, renderPage } from "@utils/render";
import { formatTicketStatus, formatTicketType } from "@/services/TicketMetadata";
import { TicketStatus } from "@/../generated/prisma";
import { sanitizeUserText } from "@/utils/textFilter";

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
    // Reads and the per-queue access rule live in src/views/tickets/[id].ts.
    const view = await loadTicketView(buildViewContext(req));
    if (view.kind === "redirect") {
        return res.redirect(view.status ?? 302, view.location);
    }
    if (view.kind === "error") {
        const shell = view.shell ?? {};
        return res.status(view.status).send(
            renderPage({
                ...shell,
                title: shell.title ?? "Ticket unavailable",
                body: `
                    <section class="panel">
                        <h2>${escapeHtml(shell.title ?? "Ticket unavailable")}</h2>
                        <p class="subtle">${escapeHtml(view.message)}</p>
                        ${renderButton({ label: "Back to support", href: "/tickets", tone: "ghost" })}
                    </section>
                `,
            }),
        );
    }
    if (view.kind !== "view") {
        return res.status(500).send("This ticket is unavailable.");
    }

    const { shell } = view.envelope;
    const {
        ticket,
        authorProfiles,
        isStaff,
        isAssetDispute,
        turnOwnerId,
        isTurnOwner,
        turnLocked,
    } = view.envelope.data;
    const ticketId = ticket.id;

    const statusLabel = formatTicketStatus(ticket.status);
    const typeLabel = formatTicketType(ticket.type);
    const requesterLabel = ticket.createdBy?.discordId ?? ticket.createdById;
    const subjectLabel = ticket.subject?.discordId ?? ticket.subjectId ?? "-";
    const queueLabel = ticket.assignedQueue ?? "Unassigned";
    const assignedTo =
        ticket.assignments?.[0]?.assignee?.discordId ??
        ticket.assignments?.[0]?.assigneeId ??
        null;
    const safeTitle = sanitizeUserText(ticket.title);
    const safeDescription = sanitizeUserText(ticket.description);
    const turnLabel = turnOwnerId
        ? turnOwnerId === ticket.createdById
            ? "Buyer"
            : turnOwnerId === ticket.subjectId
            ? "Seller"
            : "Participant"
        : "Open";


    const commentCards = ticket.comments?.length
        ? ticket.comments
              .map((comment) => {
                  const author = comment.author?.discordId ?? comment.authorId;
                  const authorProfile = author ? authorProfiles[author] : null;
                  const authorName = sanitizeUserText(
                      authorProfile?.displayName ?? author ?? "Unknown"
                  );
                  const avatarUrl = authorProfile?.avatarUrl ?? (author ? buildFallbackAvatar(author) : null);
                  const avatarMarkup = avatarUrl
                      ? `<span class="ticket-comment__avatar"><img src="${escapeHtml(
                            avatarUrl
                        )}" alt="${escapeHtml(authorName)}" /></span>`
                      : `<span class="ticket-comment__avatar">${escapeHtml(
                            authorName?.slice(0, 1).toUpperCase() ?? "?"
                        )}</span>`;
                  const authorIdMarkup =
                      authorProfile?.displayName && author
                          ? `<span class="ticket-comment__author-id">${escapeHtml(author)}</span>`
                          : "";
                  const createdAt = formatDateTime(comment.createdAt);
                  const attachmentList = (comment.attachments?.length ?? 0)
                      ? renderAttachmentList(comment.attachments ?? [])
                      : "";
                  const safeBody = sanitizeUserText(comment.body ?? "");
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
        : `<div class="community-empty">
                <strong>No updates yet</strong>
                <p>Add the first reply below, the other side is notified right away.</p>
            </div>`;

    const transcriptMessages = ticket.messages ?? [];
    const transcriptCards = transcriptMessages.length
        ? transcriptMessages
              .map((message) => {
                  const authorName = sanitizeUserText(
                      message.authorName ||
                          message.authorTag ||
                          message.authorId ||
                          "Unknown"
                  );
                  const avatarUrl =
                      message.authorAvatar ||
                      (message.authorId
                          ? buildFallbackAvatar(message.authorId)
                          : null);
                  const avatarMarkup = avatarUrl
                      ? `<span class="ticket-comment__avatar"><img src="${escapeHtml(
                            avatarUrl
                        )}" alt="${escapeHtml(authorName ?? "Unknown")}" /></span>`
                      : `<span class="ticket-comment__avatar">${escapeHtml(
                            authorName?.slice(0, 1).toUpperCase() ?? "?"
                        )}</span>`;
                  const botBadge = message.isBot
                      ? `<span class="ticket-comment__author-id">BOT</span>`
                      : message.authorId
                      ? `<span class="ticket-comment__author-id">${escapeHtml(
                            message.authorId
                        )}</span>`
                      : "";
                  const createdAt = formatDateTime(message.sentAt);
                  let attachmentUrls: string[] = [];
                  try {
                      const parsed = JSON.parse(message.attachmentsJson ?? "[]");
                      if (Array.isArray(parsed)) {
                          attachmentUrls = parsed
                              .map((entry) => String(entry?.url ?? ""))
                              .filter((url) => url.length > 0);
                      }
                  } catch {
                      /* ignore malformed attachment json */
                  }
                  const attachmentList = attachmentUrls.length
                      ? renderAttachmentList(attachmentUrls)
                      : "";
                  const bodyText = message.content
                      ? `<p>${escapeHtml(sanitizeUserText(message.content))}</p>`
                      : `<p class="subtle"><em>(no text content)</em></p>`;
                  return `
                    <article class="ticket-comment">
                        <header class="ticket-comment__header">
                            <div class="ticket-comment__author">
                                ${avatarMarkup}
                                <div class="ticket-comment__author-meta">
                                    <strong>${escapeHtml(authorName ?? "Unknown")}</strong>
                                    ${botBadge}
                                </div>
                            </div>
                            <span class="ticket-comment__timestamp">${escapeHtml(createdAt)}</span>
                        </header>
                        ${bodyText}
                        ${attachmentList}
                    </article>
                `;
              })
              .join("")
        : "";

    const transcriptPanel = transcriptCards
        ? `<article class="panel">
                <h2>Transcript</h2>
                <p class="subtle" style="margin:0 0 12px;">Imported${
                    ticket.source ? ` from ${escapeHtml(ticket.source)}` : ""
                } - ${transcriptMessages.length} message${
              transcriptMessages.length === 1 ? "" : "s"
          }.</p>
                <div class="ticket-comment-list u-stack-12">
                    ${transcriptCards}
                </div>
            </article>`
        : "";

    const turnNotice = isAssetDispute
        ? `<p class="subtle" style="margin:0 0 12px;">Turn control: <strong>${escapeHtml(
              turnLabel
          )}</strong>${
              turnLocked ? ". Awaiting staff to switch the turn." : ". You can reply now."
          }</p>`
        : "";

    const actions = `
        <div class="ticket-detail-actions">
            ${renderButton({ label: "Back to Support", href: "/tickets", tone: "ghost", size: "sm" })}
            ${
                ticket.status === TicketStatus.CLOSED
                    ? renderButton({
                          label: "Reopen",
                          tone: "secondary",
                          size: "sm",
                          attributes: { "data-ticket-status": TicketStatus.OPEN },
                      })
                    : renderButton({
                          label: "Close ticket",
                          tone: "ghost",
                          size: "sm",
                          attributes: { "data-ticket-status": TicketStatus.CLOSED },
                      })
            }
        </div>
    `;

    const body = `
        <section class="ticket-detail">
            <header class="ticket-detail__header">
                <div>
                    <div class="subtle">Ticket ${escapeHtml(ticket.id)}</div>
                    <h1>${escapeHtml(safeTitle)}</h1>
                    <p class="ticket-detail__subtitle">${escapeHtml(typeLabel)} | ${escapeHtml(
        queueLabel
    )}</p>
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
                    ${transcriptPanel}
                    <article class="panel">
                        <h2>Conversation</h2>
                        <div class="ticket-comment-list u-stack-12">
                            ${commentCards}
                        </div>
                    </article>
                    <article class="panel">
                        <h2>Add a reply</h2>
                        ${turnNotice}
                        <form id="ticket-reply-form u-stack-12" class="ticket-reply-form u-stack-12">
                            <div class="form-field">
                                <label for="ticket-reply-body">Message</label>
                                <textarea id="ticket-reply-body" name="body" rows="4" required ${turnLocked ? "disabled" : ""}></textarea>
                            </div>
                            <div class="form-field">
                                <label for="ticket-reply-attachments">Attachments</label>
                                <input id="ticket-reply-attachments" name="attachments" placeholder="Comma-separated URLs" ${turnLocked ? "disabled" : ""} />
                            </div>
                            <div class="ticket-reply-actions">
                                <button type="submit" class="apply-button" ${turnLocked ? "disabled" : ""}>Send reply</button>
                                <span class="subtle">Replies are shared with staff.</span>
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
                                <span class="subtle">Assigned to</span>
                                <strong>${escapeHtml(assignedTo ?? "Unassigned")}</strong>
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
                        ${actions}
                    </article>
                </aside>
            </div>
        </section>
        <script>
            (() => {
                const replyForm = document.getElementById("ticket-reply-form u-stack-12");
                const replyStatus = document.getElementById("ticket-reply-status");
                const statusButtons = document.querySelectorAll("[data-ticket-status]");
                const ticketId = ${JSON.stringify(ticket.id)};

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

                statusButtons.forEach((button) => {
                    button.addEventListener("click", async () => {
                        const status = button.getAttribute("data-ticket-status");
                        if (!status) return;
                        button.setAttribute("disabled", "true");
                        try {
                            const response = await fetch("/api/tickets/" + ticketId + "/status", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                credentials: "include",
                                body: JSON.stringify({ status }),
                            });
                            const result = await response.json().catch(() => null);
                            if (!response.ok || !result?.success) {
                                throw new Error(result?.error || "Failed to update status.");
                            }
                            window.location.reload();
                        } catch (error) {
                            void window.VinDialog.alert({
                                title: "Status update failed",
                                body: error && error.message ? error.message : "Failed to update status.",
                                tone: "danger",
                            });
                        } finally {
                            button.removeAttribute("disabled");
                        }
                    });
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
