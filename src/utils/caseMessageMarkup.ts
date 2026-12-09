export { resolveMessageBlockMedia } from "@/services/MiddlemanService/attachments";
import { escapeHtml } from "@/utils/render";
import { UI_ICONS } from "@/utils/streamlineIcons";
import { resolveMiddlemanAttachmentUrl } from "@/services/MiddlemanService/attachments";
import {
    resolveMiddlemanDisplayText,
    resolveMiddlemanReplyExcerpt,
    type MiddlemanMessageAttachment,
    type MiddlemanMessageConcept,
    type MiddlemanMessageDocEmbed,
    type MiddlemanMessageModelReview,
    type MiddlemanMessagePayload,
    type MiddlemanMessagePaymentCard,
} from "@/services/MiddlemanService/messagePayload";
import type { MiddlemanReactionSummary } from "@/services/MiddlemanService/reactions";

/**
 * Server-side markup for one message in a deal thread.
 *
 * This used to live inside src/routes/cases/[caseId].ts, which meant
 * /workspaces/messages could not server-render a thread at all: it shipped a
 * skeleton and let public/ux/workspace-chat.js rebuild every message from
 * JSON, with its own opinion of what a payment card or a doc embed looks
 * like. Two renderers over one API is how payment cards ended up as a line of
 * grey italic text in the Workspace OS. Both surfaces import this now.
 *
 * public/ux/case-room.js is the third copy, it re-renders live messages
 * client-side and is deliberately kept byte-compatible with the markup below.
 * If you change a class name or an element here, change it there too.
 */

export const formatMessageTime = (value: Date | string | null | undefined) =>
    value
        ? new Date(value).toLocaleTimeString("en-US", {
              hour: "numeric",
              minute: "2-digit",
          })
        : "";

export const initials = (value: string) =>
    (value || "U")
        .split(/\s+/)
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();

export const renderAvatar = (user: { username: string; avatarUrl: string | null }) =>
    user.avatarUrl
        ? `<img src="${escapeHtml(user.avatarUrl)}" alt="${escapeHtml(user.username)}" loading="lazy" />`
        : `<span>${escapeHtml(initials(user.username))}</span>`;

export const ROLE_LABELS: Record<string, string> = {
    DEVELOPER: "Developer",
    CLIENT: "Client",
    MIDDLEMAN: "Dispute staff",
};

export type CaseAuthor = { username: string; avatarUrl: string | null };
export type CaseAuthorMap = Map<string, CaseAuthor>;

export const escapeAttr = (value: string) => escapeHtml(value).replace(/`/g, "&#96;");

export const formatBytes = (size: number | null | undefined) => {
    if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) {
        return "";
    }
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

export const fileExtensionLabel = (name: string | null | undefined) => {
    const match = /\.([a-z0-9]{1,6})(?:\?|#|$)/i.exec(String(name ?? ""));
    return match ? match[1].toUpperCase() : "FILE";
};

const INLINE_FORMATS = [
    { marker: "**", tag: "strong" },
    { marker: "__", tag: "strong" },
    { marker: "~~", tag: "del" },
    { marker: "`", tag: "code" },
    { marker: "*", tag: "em" },
    { marker: "_", tag: "em" },
] as const;

const findInlineToken = (value: string, start: number) => {
    let winner: {
        index: number;
        end: number;
        marker: string;
        tag: (typeof INLINE_FORMATS)[number]["tag"];
    } | null = null;
    for (const format of INLINE_FORMATS) {
        const index = value.indexOf(format.marker, start);
        if (index < 0) continue;
        const innerStart = index + format.marker.length;
        const end = value.indexOf(format.marker, innerStart);
        if (end <= innerStart) continue;
        if (!winner || index < winner.index) {
            winner = { index, end, marker: format.marker, tag: format.tag };
        }
    }
    return winner;
};

const findInlineUrl = (value: string, start: number) => {
    const urlPattern = /(https?:\/\/[^\s<]+[^\s<.,!?)\]])/g;
    urlPattern.lastIndex = start;
    const match = urlPattern.exec(value);
    return match ? { index: match.index, url: match[0] } : null;
};

// Escape text, preserve newlines, and safely render lightweight Discord-style
// formatting so server-rendered messages match live browser messages.
export const renderRichText = (value: string) => {
    const raw = String(value ?? "");
    let cursor = 0;
    let html = "";
    while (cursor < raw.length) {
        const nextUrl = findInlineUrl(raw, cursor);
        const nextToken = findInlineToken(raw, cursor);
        const tokenWins =
            nextToken && (!nextUrl || nextToken.index <= nextUrl.index);

        if (tokenWins && nextToken) {
            if (nextToken.index > cursor) {
                html += escapeHtml(raw.slice(cursor, nextToken.index));
            }
            const innerStart = nextToken.index + nextToken.marker.length;
            const inner = escapeHtml(raw.slice(innerStart, nextToken.end));
            html += `<${nextToken.tag}>${inner}</${nextToken.tag}>`;
            cursor = nextToken.end + nextToken.marker.length;
            continue;
        }

        if (nextUrl) {
            if (nextUrl.index > cursor) {
                html += escapeHtml(raw.slice(cursor, nextUrl.index));
            }
            html += `<a class="case-msg-link" href="${escapeAttr(nextUrl.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(nextUrl.url)}</a>`;
            cursor = nextUrl.index + nextUrl.url.length;
            continue;
        }

        html += escapeHtml(raw.slice(cursor));
        break;
    }
    return html;
};

export const renderMessageAttachments = (
    attachments: MiddlemanMessageAttachment[],
) => {
    if (!attachments.length) return "";
    const cells = attachments
        .map((attachment) => {
            const url = resolveMiddlemanAttachmentUrl(attachment);
            if (!url) return "";
            const name = attachment.name?.trim() || "Attachment";
            const sizeLabel = formatBytes(attachment.size);
            if (attachment.kind === "image") {
                return `
                    <a class="case-message-asset case-message-asset-image" href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">
                        <span class="case-message-asset-media"><img src="${escapeAttr(url)}" alt="${escapeAttr(name)}" loading="lazy" /></span>
                        <span class="case-message-asset-meta"><strong>${escapeHtml(name)}</strong>${sizeLabel ? `<span>${escapeHtml(sizeLabel)}</span>` : ""}</span>
                    </a>`;
            }
            if (attachment.kind === "video") {
                return `
                    <div class="case-message-asset case-message-asset-image">
                        <span class="case-message-asset-media"><video src="${escapeAttr(url)}" controls preload="metadata"></video></span>
                        <span class="case-message-asset-meta"><strong>${escapeHtml(name)}</strong>${sizeLabel ? `<span>${escapeHtml(sizeLabel)}</span>` : ""}</span>
                    </div>`;
            }
            if (attachment.kind === "audio") {
                return `
                    <div class="case-message-asset case-message-asset-audio">
                        <span class="case-message-asset-icon">🎙</span>
                        <div class="case-message-asset-meta"><strong>${escapeHtml(name)}</strong><audio src="${escapeAttr(url)}" controls preload="metadata"></audio></div>
                    </div>`;
            }
            if (attachment.kind === "model") {
                const modelMeta = ["3D model", sizeLabel]
                    .filter(Boolean)
                    .join(" - ");
                return `
                    <a class="case-message-asset case-message-asset-file case-message-asset-model" href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">
                        <span class="case-message-asset-icon">3D</span>
                        <span class="case-message-asset-meta"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(modelMeta)}</span></span>
                    </a>`;
            }
            const meta = [fileExtensionLabel(name), sizeLabel]
                .filter(Boolean)
                .join(" - ");
            return `
                <a class="case-message-asset case-message-asset-file" href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">
                    <span class="case-message-asset-icon">${escapeHtml(fileExtensionLabel(name))}</span>
                    <span class="case-message-asset-meta"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(meta)}</span></span>
                </a>`;
        })
        .join("");
    return `<div class="case-message-attachments">${cells}</div>`;
};

export const renderPaymentCard = (card: MiddlemanMessagePaymentCard | null) => {
    if (!card) return "";
    const provider = card.provider
        ? `<span class="case-payment-card-provider">${escapeHtml(card.provider)}</span>`
        : "";
    const title = card.title
        ? `<strong>${escapeHtml(card.title)}</strong>`
        : "";
    const subject = card.subject ? `<p>${escapeHtml(card.subject)}</p>` : "";
    const action = card.actionUrl
        ? `<a class="apply-button case-payment-card-action" href="${escapeAttr(card.actionUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(card.actionLabel || "Open")}</a>`
        : "";
    const facts = card.facts.length
        ? `<div class="case-payment-card-facts">${card.facts
              .map(
                  (fact) =>
                      `<div class="case-payment-card-fact"><span>${escapeHtml(fact.label)}</span><strong>${escapeHtml(fact.value)}</strong></div>`,
              )
              .join("")}</div>`
        : "";
    return `
        <div class="case-payment-card">
            <div class="case-payment-card-head">
                <div class="case-payment-card-copy">${provider}${title}${subject}</div>
                ${action}
            </div>
            ${facts}
        </div>`;
};

export type CaseMessageBlockContext = {
    caseId: string;
    messageId: string;
    viewerId: string;
    viewerName: string;
    canPost: boolean;
};

/**
 * Inline document excerpt. `snapshotHtml` was produced + sanitized server-side (renderBlocksHtml ->
 * sanitizeDocumentHtml) at insert time and is frozen, so it is the one intentional raw-HTML
 * insertion here, never inject any client-supplied HTML through this path.
 */
export const renderDocEmbed = (embed: MiddlemanMessageDocEmbed | null) => {
    if (!embed || !embed.snapshotHtml) return "";
    // Block headers use the shared Streamline family, never emoji: emoji render
    // per-platform, ignore currentColor, and break the icon set the rest of the
    // product uses. A doc's own author-picked icon still shows if it has one.
    const icon = embed.icon ? escapeHtml(embed.icon) : UI_ICONS.doc;
    const title = escapeHtml(embed.title || "Document excerpt");
    const countLabel = embed.blockCount
        ? `${embed.blockCount} block${embed.blockCount === 1 ? "" : "s"}`
        : "";
    const live = embed.sourceHref
        ? `<a class="case-doc-embed-open" href="${escapeAttr(embed.sourceHref)}" target="_blank" rel="noopener noreferrer">Open live doc ↗</a>`
        : "";
    return `
        <div class="case-doc-embed" data-doc-embed>
            <div class="case-doc-embed-head">
                <span class="case-doc-embed-icon">${icon}</span>
                <span class="case-doc-embed-titles"><strong>${title}</strong><span class="case-doc-embed-sub">From document${countLabel ? ` - ${escapeHtml(countLabel)}` : ""}</span></span>
                ${live}
            </div>
            <div class="case-doc-embed-body">${embed.snapshotHtml}</div>
        </div>`;
};

export const renderModelReview = (
    review: MiddlemanMessageModelReview | null,
    ctx: CaseMessageBlockContext,
) => {
    if (!review || !review.attachmentUrl) return "";
    const pins = review.pins ?? [];
    const openIssues = pins.filter((pin) => pin.status === "issue").length;
    const pinLabel = pins.length
        ? ` - ${pins.length} pin${pins.length === 1 ? "" : "s"}${openIssues ? `, ${openIssues} open` : ""}`
        : "";
    const state = {
        messageId: ctx.messageId,
        caseId: ctx.caseId,
        modelUrl: review.attachmentUrl,
        format: review.format || "glb",
        fileName: review.fileName || "model",
        fileSize: review.fileSize || 0,
        posterUrl: review.posterUrl || null,
        canAnnotate: ctx.canPost,
        viewerId: ctx.viewerId,
        viewerName: ctx.viewerName,
        pins,
        endpoint: `/api/middleman/case/${encodeURIComponent(ctx.caseId)}/model-pins`,
        csrfToken: null,
    };
    // Escape "<" so a pin label can never break out of the JSON island script tag.
    const island = JSON.stringify(state).replace(/</g, "\\u003c");
    return `
        <div class="case-model-review" data-model-review>
            <div class="case-model-review-head">
                <span class="case-model-review-icon" aria-hidden="true">${UI_ICONS.cube}</span>
                <span class="case-model-review-titles"><strong>3D model review</strong><span class="case-model-review-sub">${escapeHtml(review.fileName || "3D model")}${escapeHtml(pinLabel)}</span></span>
            </div>
            <div class="case-3d-stage" data-3d-stage></div>
            <script type="application/json" data-model-state>${island}</script>
        </div>`;
};

export const renderConcept = (concept: MiddlemanMessageConcept | null) => {
    if (!concept || !concept.imageUrl) return "";
    const title = escapeHtml(concept.title || "Concept sketch");
    const editable = concept.scene != null;
    const sceneIsland = editable
        ? `<script type="application/json" data-concept-scene>${JSON.stringify(concept.scene).replace(/</g, "\\u003c")}</script>`
        : "";
    const editBtn = editable
        ? `<button class="case-concept-edit" type="button" data-concept-edit>Edit / iterate</button>`
        : "";
    return `
        <div class="case-concept" data-concept>
            <div class="case-concept-head">
                <span class="case-concept-icon" aria-hidden="true">${UI_ICONS.palette}</span>
                <span class="case-concept-titles"><strong>${title}</strong><span class="case-concept-sub">Concept${editable ? " - editable" : ""}</span></span>
                ${editBtn}
            </div>
            <a class="case-concept-media" href="${escapeAttr(concept.imageUrl)}" target="_blank" rel="noopener noreferrer"><img src="${escapeAttr(concept.imageUrl)}" alt="${title}" loading="lazy" /></a>
            ${sceneIsland}
        </div>`;
};

const REPLY_ICON = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 7 4 12l5 5M4.5 12H14a6 6 0 0 1 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const REACT_ICON = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M8.5 14.5a4 4 0 0 0 7 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="9" cy="10" r="1" fill="currentColor"/><circle cx="15" cy="10" r="1" fill="currentColor"/></svg>`;

export const renderReactions = (
    messageId: string,
    reactions: MiddlemanReactionSummary[],
) => {
    if (!reactions.length) return "";
    const pills = reactions
        .map(
            (reaction) =>
                `<button class="case-reaction-pill${reaction.mine ? " is-mine" : ""}" type="button" data-reaction-toggle data-message-id="${escapeAttr(messageId)}" data-emoji="${escapeAttr(reaction.emoji)}">${escapeHtml(reaction.emoji)} <strong>${reaction.count}</strong></button>`,
        )
        .join("");
    return `<div class="case-message-reactions" data-reactions-for="${escapeAttr(messageId)}">${pills}</div>`;
};

export const renderCaseMessage = (
    message: {
        id: string;
        authorId: string;
        authorRole: string;
        createdAt: Date | string;
    },
    payload: MiddlemanMessagePayload,
    viewerId: string,
    authors: CaseAuthorMap,
    reactions: MiddlemanReactionSummary[] = [],
    blockCtx: { caseId: string; viewerName: string; canPost: boolean } = {
        caseId: "",
        viewerName: "",
        canPost: false,
    },
) => {
    const author = authors.get(message.authorId) ?? {
        username: `User ${message.authorId.slice(0, 6)}`,
        avatarUrl: null,
    };
    const isSelf = message.authorId === viewerId;
    const roleLabel = ROLE_LABELS[message.authorRole] ?? message.authorRole;
    const attachments = payload.attachments;
    const text = payload.text;
    const replyExcerpt = resolveMiddlemanReplyExcerpt(payload);

    const avatar = author.avatarUrl
        ? `<img src="${escapeAttr(author.avatarUrl)}" alt="${escapeAttr(author.username)}" loading="lazy" />`
        : `<span>${escapeHtml(initials(author.username))}</span>`;

    const replyName = payload.replyTo
        ? payload.replyTo.authorName ||
          (payload.replyTo.authorId
              ? (authors.get(payload.replyTo.authorId)?.username ??
                `User ${payload.replyTo.authorId.slice(0, 6)}`)
              : "Someone")
        : null;
    const replyBlock = payload.replyTo
        ? `<div class="case-message-reply"><strong>${escapeHtml(replyName ?? "Someone")}</strong><span>${escapeHtml(payload.replyTo.excerpt || "Replied message")}</span></div>`
        : "";

    const bodyParts: string[] = [];
    if (replyBlock) bodyParts.push(replyBlock);
    if (text)
        bodyParts.push(
            `<p class="case-message-text">${renderRichText(text)}</p>`,
        );
    if (payload.paymentCard)
        bodyParts.push(renderPaymentCard(payload.paymentCard));
    if (payload.docEmbed) bodyParts.push(renderDocEmbed(payload.docEmbed));
    if (payload.modelReview)
        bodyParts.push(
            renderModelReview(payload.modelReview, {
                caseId: blockCtx.caseId,
                messageId: message.id,
                viewerId,
                viewerName: blockCtx.viewerName,
                canPost: blockCtx.canPost,
            }),
        );
    if (payload.concept) bodyParts.push(renderConcept(payload.concept));
    if (attachments.length)
        bodyParts.push(renderMessageAttachments(attachments));
    if (
        !text &&
        !payload.paymentCard &&
        !payload.docEmbed &&
        !payload.modelReview &&
        !payload.concept &&
        !attachments.length
    ) {
        bodyParts.push(
            `<p class="case-message-text case-message-text-muted">${escapeHtml(resolveMiddlemanDisplayText(payload))}</p>`,
        );
    }

    return `
        <article id="message-${escapeAttr(message.id)}" class="case-message${isSelf ? " case-message-self" : ""}" data-message-id="${escapeAttr(message.id)}" data-author-id="${escapeAttr(message.authorId)}" data-created-at="${escapeAttr(new Date(message.createdAt).toISOString())}">
            <span class="case-message-avatar">${avatar}</span>
            <div class="case-message-body">
                <div class="case-message-meta">
                    <span class="case-message-meta-main">${escapeHtml(author.username)}<span class="case-message-role-badge">${escapeHtml(roleLabel)}</span></span>
                    <span class="case-message-time">${escapeHtml(formatMessageTime(message.createdAt))}</span>
                </div>
                ${bodyParts.join("")}
                ${renderReactions(message.id, reactions)}
            </div>
            <div class="case-message-actions">
                <button class="case-message-reply-btn" type="button" data-react-trigger data-message-id="${escapeAttr(message.id)}" aria-label="React to message">
                    <span class="case-message-reply-icon">${REACT_ICON}</span>
                </button>
                <button class="case-message-reply-btn" type="button" data-reply-trigger data-reply-id="${escapeAttr(message.id)}" data-reply-name="${escapeAttr(author.username)}" data-reply-excerpt="${escapeAttr(replyExcerpt)}" aria-label="Reply to ${escapeAttr(author.username)}">
                    <span class="case-message-reply-icon">${REPLY_ICON}</span>
                </button>
            </div>
        </article>`;
};

/* ---------- deal dashboard render helpers ---------- */
