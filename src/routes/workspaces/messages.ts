import type { Request, Response } from "express";
import { escapeHtml } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load, type WorkspaceConversation } from "@/views/workspaces/messages";
import { renderCaseMessage } from "@/utils/caseMessageMarkup";
import { UI_ICONS } from "@/utils/streamlineIcons";
import {
    renderWorkspaceOs,
    initials,
    formatRelativeTime,
} from "./_shell";
import { WORKSPACES_ASSET_VERSION } from "./_shell";

const convoMarkup = (w: WorkspaceConversation, activeId: string | null) => `
    <a class="chat-convo${w.id === activeId ? " is-active" : ""}" href="/workspaces/messages?w=${encodeURIComponent(w.id)}">
        <span class="chat-convo__av">${escapeHtml(initials(w.title))}</span>
        <span class="chat-convo__body">
            <span class="chat-convo__top">
                <span class="chat-convo__name">${escapeHtml(w.title)}</span>
                <span class="chat-convo__time">${escapeHtml(formatRelativeTime(w.lastActivityAt))}</span>
            </span>
            <span class="chat-convo__last">${escapeHtml(w.lastMessagePreview || "No messages yet")}</span>
        </span>
        ${w.unreadMessages > 0 ? `<span class="chat-convo__unread">${w.unreadMessages}</span>` : ""}
    </a>`;

/* Skeleton rows match the real message geometry (avatar gutter + meta line +
   text lines) so the thread does not reflow when messages land. Widths vary per
   row because a column of identical bars reads as a spinner, not as content. */
const SKELETON_WIDTHS = ["72%", "48%", "88%", "36%"];
const chatSkeleton = `<div class="chat-skeleton" data-chat-loading aria-hidden="true">${SKELETON_WIDTHS.map(
    (width) => `
        <div class="chat-skeleton__row">
            <span class="chat-skeleton__av"></span>
            <span class="chat-skeleton__body">
                <span class="chat-skeleton__meta"></span>
                <span class="chat-skeleton__line" style="width:${width}"></span>
            </span>
        </div>`
).join("")}</div>`;

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(result.status).send(result.message);
    const { shell, data: { active, workspaces, posting, thread, viewerId, viewerName, csrfToken } } = result.envelope;

    const convos = workspaces.length
        ? workspaces.map((w) => convoMarkup(w, active ? active.id : null)).join("")
        : `<div class="chat-empty">
                <strong>No workspaces yet</strong>
                <p>A workspace opens when you hire a developer or accept a deal. Its conversation appears here.</p>
                <a class="apply-button" href="/marketplace">Browse marketplace</a>
           </div>`;

    const authors = new Map(thread?.authors);
    const threadMarkup = thread ? thread.messages
        .map((message) => renderCaseMessage(
            message,
            message.payload,
            viewerId,
            authors,
            message.reactions,
            { caseId: thread.id, viewerName: viewerName || "You", canPost: posting.canPost },
        )).join("") : "";

    const pane = active
        ? `
        <div class="chat-pane" data-chat
             data-case-id="${escapeHtml(active.id)}"
             data-viewer-id="${escapeHtml(viewerId)}"
             data-viewer-name="${escapeHtml(viewerName)}"
             data-can-post="${posting.canPost ? "1" : "0"}"
             data-post-block-reason="${escapeHtml(posting.blockReason ?? "")}"
             data-endpoint="/api/middleman/case/${encodeURIComponent(active.id)}/message">
            <div class="chat-pane__head">
                <button class="vd-iconbtn chat-pane__back" type="button" data-chat-back aria-label="All conversations" data-vd-tip="All conversations">${UI_ICONS.chevronLeft}</button>
                <span class="chat-convo__av">${escapeHtml(initials(active.title))}</span>
                <span class="chat-pane__title">
                    <strong>${escapeHtml(active.title)}</strong>
                    <small>${escapeHtml(active.client.username)} - ${escapeHtml(active.developer.username)}</small>
                </span>
                <a class="vd-iconbtn chat-pane__open" href="/cases/${encodeURIComponent(active.id)}" aria-label="Open full workspace" data-vd-tip="Open full workspace">${UI_ICONS.external}</a>
            </div>
            <div class="chat-log" data-chat-log role="log" aria-live="polite" aria-busy="${threadMarkup ? "false" : "true"}" tabindex="0" aria-label="Conversation">
                ${
                    threadMarkup ||
                    (thread
                        ? `<div class="case-thread-empty" data-thread-empty><strong>No messages yet</strong><br /><span>Anything sent here stays attached to this deal, including files and voice notes.</span></div>`
                        : chatSkeleton)
                }
            </div>
            <form class="chat-composer" data-chat-form>
                <div class="wchat-chips" data-attach-list hidden></div>
                <div class="wchat-row">
                    <div class="wchat-insert" data-insert-menu>
                        <button class="vd-iconbtn vd-iconbtn--lg wchat-tool" type="button" data-insert-toggle aria-haspopup="true" aria-expanded="false" aria-label="Insert doc, 3D model, or concept" data-vd-tip="Insert">${UI_ICONS.plus}</button>
                        <div class="wchat-insert-pop" data-insert-pop hidden role="menu">
                            <button type="button" data-quick="conceptualize" role="menuitem"><span class="wchat-insert-icon" aria-hidden="true">${UI_ICONS.palette}</span>Conceptualize</button>
                            <button type="button" data-quick="share-model" role="menuitem"><span class="wchat-insert-icon" aria-hidden="true">${UI_ICONS.cube}</span>3D model + pins</button>
                            <button type="button" data-quick="attach-file" role="menuitem"><span class="wchat-insert-icon" aria-hidden="true">${UI_ICONS.attach}</span>Attach file</button>
                        </div>
                    </div>
                    <textarea data-chat-input placeholder="Message ${escapeHtml(active.client.username)} and ${escapeHtml(active.developer.username)}…" maxlength="4000" rows="1"${posting.canPost ? "" : " disabled"}></textarea>
                    <button class="vd-iconbtn vd-iconbtn--lg chat-send" type="submit" data-chat-send aria-label="Send message" data-vd-tip="Send message" data-vd-tip-kbd="↵"${posting.canPost ? "" : " disabled"}>${UI_ICONS.send}</button>
                </div>
                <p class="chat-status" data-chat-status role="status" aria-live="polite"${posting.blockReason ? "" : " hidden"}>${escapeHtml(posting.blockReason ?? "")}</p>
            </form>
        </div>`
        : `<div class="chat-pane"><div class="chat-empty"><strong>Nothing selected</strong><p>Pick a workspace on the left to open its conversation.</p></div></div>`;

    const main = `
        <div class="hq-head">
            <div>
                <span class="hq-head__eyebrow">Messages</span>
                <h1>Conversations</h1>
                <p>Each workspace has one conversation. It is the same thread as the deal room, so messages, files, and voice notes stay on the record either way.</p>
            </div>
        </div>
        <div class="chat-shell${active ? "" : " show-convos"}">
            <div class="chat-convos">
                <div class="chat-convos__head">Workspaces</div>
                ${convos}
            </div>
            ${pane}
        </div>
        <link rel="stylesheet" href="/ux/case-blocks.css?v=${WORKSPACES_ASSET_VERSION}" />
        <script src="/ux/concept-pad.js?v=${WORKSPACES_ASSET_VERSION}" defer></script>
        <script src="/ux/case-3d.js?v=${WORKSPACES_ASSET_VERSION}" defer></script>
        <script src="/ux/workspace-chat.js?v=${WORKSPACES_ASSET_VERSION}" defer></script>
    `;

    return res.send(
        renderWorkspaceOs({
            activeSection: "messages",
            sessionUser: shell.sessionUser,
            workspaces,
            activeWorkspaceId: active ? active.id : null,
            title: shell.title,
            description: shell.description,
            main,
            csrfToken,
        })
    );
}
