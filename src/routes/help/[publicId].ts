import type { Request, Response } from "express";
import { PUBLIC_DISCUSSION_ALLOW_DOWNVOTES } from "@/services/PublicKnowledgeService";
import { Prisma } from "@utils/prisma";
import { renderUserMarkdown } from "@/utils/markdown";
import { escapeHtml, renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load as loadHelpEntryView } from "@/views/help/[publicId]";
import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";
import {
    FIX_STATES,
    renderNotificationCenter,
    META_SEPARATOR,
    fixStateLabel,
    joinMeta,
    kindLabel,
    kindNoun,
} from "./_copy";

export async function GET(req: Request, res: Response) {
    // Reads, the reply moderation filter and the entry fallback live in
    // src/views/help/[publicId].ts. The view-count increment stays here: it is
    // a write, and a loader is a read.
    const view = await loadHelpEntryView(buildViewContext(req));
    if (view.kind === "error") {
        return res.status(view.status).send(view.message);
    }
    if (view.kind !== "view") {
        return res.status(500).send("This entry is unavailable.");
    }
    const { shell } = view.envelope;
    const {
        entry,
        storedEntryId,
        category,
        messages,
        entryScore,
        entryReputation,
        creatorIdentities: creatorIdentityMap,
        premiumActive,
        entryDescription,
        relatedEntries,
        viewerId,
    } = view.envelope.data;
    const session = shell.sessionUser ? { user: shell.sessionUser } : null;
    const creatorIdentities = new Map(Object.entries(creatorIdentityMap));
    const entryIdentity = entry.authorId
        ? creatorIdentities.get(entry.authorId)
        : null;

    if (storedEntryId) {
        void Prisma.publicKnowledgeEntry
            .update({
                where: { id: storedEntryId },
                data: { viewCount: { increment: 1 } },
            })
            .catch(() => null);
    }

    const messageById = new Map(
        messages.map((message) => [message.id, message]),
    );
    const arrayIncludes = (values: unknown, userId: string | null) =>
        Boolean(userId && Array.isArray(values) && values.includes(userId));
    const renderVoteControls = (
        target: "entry" | "message",
        id: string,
        item: any,
    ) => {
        const score =
            Number(item.upvoteCount ?? 0) - Number(item.downvoteCount ?? 0);
        const upActive = arrayIncludes(item.upvoterIds, viewerId);
        const downActive = arrayIncludes(item.downvoterIds, viewerId);
        const helpfulActive = arrayIncludes(item.helpfulVoterIds, viewerId);
        return `
            <div class="hc-votes" data-vote-target="${target}" data-vote-id="${escapeHtml(id)}">
                <button type="button" data-vote="up" class="${upActive ? "is-active" : ""}" ${session ? "" : "disabled"} aria-label="Upvote">${UI_ICONS.chevronUp}</button>
                <strong data-vote-score>${score}</strong>
                ${
                    PUBLIC_DISCUSSION_ALLOW_DOWNVOTES
                        ? `<button type="button" data-vote="down" class="${downActive ? "is-active" : ""}" ${session ? "" : "disabled"} aria-label="Downvote">${UI_ICONS.chevronDown}</button>`
                        : ""
                }
                <button type="button" data-vote="helpful" class="hc-helpful-vote ${
                    helpfulActive ? "is-active" : ""
                }" ${session ? "" : "disabled"}><span data-helpful-count>${Number(
                    item.helpfulCount ?? 0,
                )}</span> helpful</button>
            </div>`;
    };
    const formatMessageTime = (value: Date | string) =>
        new Date(value).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
        });
    const solutionMeta = (message: any) => {
        const attachments = Array.isArray(message.attachments)
            ? message.attachments
            : [];
        const raw =
            attachments.find((item: any) => item?.kind === "solution_meta") ??
            {};
        return {
            state: raw.state ?? null,
            workedUserIds: Array.isArray(raw.workedUserIds)
                ? raw.workedUserIds
                : [],
            didNotWorkUserIds: Array.isArray(raw.didNotWorkUserIds)
                ? raw.didNotWorkUserIds
                : [],
        };
    };
    const solutionCounts = (message: any) => {
        const meta = solutionMeta(message);
        const worked = meta.workedUserIds.length;
        const didNotWork = meta.didNotWorkUserIds.length;
        return {
            worked,
            didNotWork,
            successRate:
                worked + didNotWork > 0
                    ? Math.round((worked / (worked + didNotWork)) * 100)
                    : null,
            viewerWorked: arrayIncludes(meta.workedUserIds, viewerId),
            viewerDidNotWork: arrayIncludes(meta.didNotWorkUserIds, viewerId),
        };
    };
    const hasAttachments = (value: unknown) =>
        Array.isArray(value) && value.length > 0;
    const hasMajorContent = (message: any) =>
        hasAttachments(message.attachments) ||
        Boolean(message.acceptedAnswer) ||
        String(message.moderationStatus ?? "APPROVED") !== "APPROVED" ||
        /```/.test(String(message.body ?? ""));
    const isDirectReplyOrQuote = (message: any) =>
        Boolean(message.parentId) ||
        String(message.body ?? "")
            .trim()
            .startsWith(">");
    const shouldStartNewGroup = (previous: any | null, current: any) => {
        if (!previous) return true;
        if (previous.authorId !== current.authorId) return true;
        if (hasMajorContent(previous) || hasMajorContent(current)) return true;
        if (isDirectReplyOrQuote(current)) return true;
        const previousTime = new Date(previous.createdAt).getTime();
        const currentTime = new Date(current.createdAt).getTime();
        return Math.abs(currentTime - previousTime) > 10 * 60 * 1000;
    };
    const renderAttachments = (value: unknown) => {
        const attachments = Array.isArray(value) ? value : [];
        if (!attachments.length) return "";
        return `<div class="hc-attachments">${attachments
            .map((item) => {
                const record =
                    item && typeof item === "object"
                        ? (item as Record<string, any>)
                        : {};
                if (record.kind !== "image" || typeof record.url !== "string")
                    return "";
                return `<a href="${escapeHtml(record.url)}" class="hc-attachment" target="_blank" rel="noopener"><img src="${escapeHtml(
                    record.url,
                )}" alt="${escapeHtml(record.name ?? "Attached image")}" loading="lazy" /><span>${escapeHtml(
                    record.name ?? "Image",
                )}</span></a>`;
            })
            .join("")}</div>`;
    };
    const replyPreview = (message: any) =>
        String(message.body ?? "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 140);

    const renderSolutionControls = (message: any) => {
        const counts = solutionCounts(message);
        const meta = solutionMeta(message);
        const label = fixStateLabel(meta.state);
        const stateSelect =
            session &&
            (viewerId === message.authorId || viewerId === entry.authorId)
                ? `<select data-solution-state="${escapeHtml(message.id)}" aria-label="Fix status">
                    <option value="">Not marked as a fix</option>
                    ${FIX_STATES.map(
                            (state) =>
                                `<option value="${state}" ${
                                    meta.state === state ? "selected" : ""
                                }>${escapeHtml(fixStateLabel(state) ?? state)}</option>`,
                    ).join("")}
                </select>`
                : "";
        return `<div class="hc-solution-actions" data-solution-controls="${escapeHtml(message.id)}">
            ${label ? `<b class="hc-solution-badge">${escapeHtml(label)}</b>` : ""}
            ${counts.successRate !== null ? `<span class="hc-solution-score">${joinMeta(`${counts.successRate}% success`, `${counts.worked} worked`, `${counts.didNotWork} did not`)}</span>` : `<span class="hc-solution-prompt">Tried this fix?</span>`}
            <button type="button" data-solution-worked="${escapeHtml(message.id)}" class="${counts.viewerWorked ? "is-active" : ""}" ${session ? "" : "disabled"}>Worked for me</button>
            <button type="button" data-solution-failed="${escapeHtml(message.id)}" class="${counts.viewerDidNotWork ? "is-active" : ""}" ${session ? "" : "disabled"}>Didn't work</button>
            ${stateSelect}
        </div>`;
    };
    const renderMessageActions = (message: any) => {
        const identity = creatorIdentities.get(message.authorId);
        return `<span class="hc-message__actions"><button type="button" data-reply-to="${escapeHtml(
            message.id,
        )}" data-reply-author="${escapeHtml(
            identity?.displayName ?? message.authorName ?? "Community member",
        )}" data-reply-body="${escapeHtml(replyPreview(message))}">Reply</button>${
            viewerId === entry.authorId
                ? `<button type="button" class="hc-accept-answer" data-accept-answer="${escapeHtml(
                      message.id,
                  )}">${message.acceptedAnswer ? "Accepted" : "Accept answer"}</button>`
                : ""
        }</span>`;
    };
    // "lead" = first message of a group: the group header already shows the
    // author, time, and actions, so the line renders content only. Followups
    // get a slim stamp row with their own time + actions.
    const renderMessageLine = (message: any, mode: "lead" | "followup") => {
        const parent = message.parentId
            ? messageById.get(message.parentId)
            : null;
        const parentIdentity = parent
            ? creatorIdentities.get(parent.authorId)
            : null;
        return `
            <div id="reply-${escapeHtml(message.id)}" class="hc-message-line${mode === "followup" ? " hc-message-line--compact" : " hc-message-line--lead"}${message.acceptedAnswer ? " is-accepted" : ""}${parent ? " has-parent" : ""}" data-message-id="${escapeHtml(
                message.id,
            )}">
                ${
                    mode === "followup"
                        ? `<div class="hc-message-line__stamp"><time>${escapeHtml(
                              formatMessageTime(message.createdAt),
                          )}</time>${renderMessageActions(message)}</div>`
                        : ""
                }
                ${
                    message.acceptedAnswer
                        ? `<b class="hc-accepted-badge">${STREAMLINE_ICONS.shieldCheck} Accepted answer</b>`
                        : ""
                }
                ${
                    parent
                        ? `<a class="hc-reply-context" href="#reply-${escapeHtml(
                              parent.id,
                          )}"><span class="hc-reply-context__arrow" aria-hidden="true">${UI_ICONS.reply}</span> ${escapeHtml(
                              parentIdentity?.displayName ??
                                  parent.authorName ??
                                  "Community member",
                          )}${
                              replyPreview(parent)
                                  ? ` <em>“${escapeHtml(replyPreview(parent).slice(0, 90))}”</em>`
                                  : ""
                          }</a>`
                        : ""
                }
                <div class="markdown-body">${renderUserMarkdown(message.body)}</div>
                ${renderAttachments((message as any).attachments)}
                ${renderVoteControls("message", message.id, message)}
                ${renderSolutionControls(message)}
            </div>`;
    };
    const messageGroups = messages.reduce((groups: any[][], message: any) => {
        const current = groups.at(-1);
        const previous = current?.at(-1) ?? null;
        if (!current || shouldStartNewGroup(previous, message))
            groups.push([message]);
        else current.push(message);
        return groups;
    }, []);
    const messagesMarkup = messageGroups.length
        ? messageGroups
              .map((group) => {
                  const first = group[0];
                  const identity = creatorIdentities.get(first.authorId);
                  return `
                    <article class="hc-message${group.some((message: any) => message.acceptedAnswer) ? " is-accepted" : ""}" data-message-group="${escapeHtml(
                        first.authorId,
                    )}">
                        <div class="hc-message__row">
                            <a class="hc-author-avatar" href="/help/creators/${encodeURIComponent(
                                first.authorId,
                            )}" data-profile-link data-user-id="${escapeHtml(first.authorId)}"><img src="${escapeHtml(
                                identity?.avatarUrl ?? "",
                            )}" alt="${escapeHtml(identity?.displayName ?? first.authorName ?? "Creator avatar")}" loading="lazy" /></a>
                            <div class="hc-message__content">
                                <div class="hc-message-group__meta"><a href="/help/creators/${encodeURIComponent(
                                    first.authorId,
                                )}" data-profile-link data-user-id="${escapeHtml(first.authorId)}"><strong>${escapeHtml(
                                    identity?.displayName ??
                                        first.authorName ??
                                        "Community member",
                                )}</strong></a><time>${escapeHtml(formatMessageTime(first.createdAt))}</time>${
                                    group.length > 1
                                        ? `<span>${group.length} messages</span>`
                                        : ""
                                }${renderMessageActions(first)}</div>
                                ${group.map((message: any, index: number) => renderMessageLine(message, index === 0 ? "lead" : "followup")).join("")}
                            </div>
                        </div>
                    </article>`;
              })
              .join("")
        : `<div class="hc-thread-empty"><strong>No replies yet.</strong><p>Be the first person to add a useful response.</p></div>`;
    const solutionMessages = messages
        .filter((message) => {
            const counts = solutionCounts(message);
            return (
                message.acceptedAnswer ||
                solutionMeta(message).state ||
                counts.worked ||
                counts.didNotWork
            );
        })
        .sort((left, right) => {
            const leftCounts = solutionCounts(left);
            const rightCounts = solutionCounts(right);
            const leftScore =
                (left.acceptedAnswer ? 10_000 : 0) +
                (solutionMeta(left).state === "FINAL_FIX" ? 5_000 : 0) +
                leftCounts.worked * 100 -
                leftCounts.didNotWork * 40 +
                Number(left.helpfulCount ?? 0) * 12;
            const rightScore =
                (right.acceptedAnswer ? 10_000 : 0) +
                (solutionMeta(right).state === "FINAL_FIX" ? 5_000 : 0) +
                rightCounts.worked * 100 -
                rightCounts.didNotWork * 40 +
                Number(right.helpfulCount ?? 0) * 12;
            return rightScore - leftScore;
        });
    const bestSolution = solutionMessages[0] ?? null;
    const solutionTreeMarkup = solutionMessages.length
        ? solutionMessages
              .slice(0, 6)
              .map((message) => {
                  const counts = solutionCounts(message);
                  const label =
                      fixStateLabel(solutionMeta(message).state) ??
                      (message.acceptedAnswer
                          ? "Confirmed fix"
                          : "Possible fix");
                  return `<a class="hc-solution-node" href="#reply-${escapeHtml(message.id)}">
                    <span>${escapeHtml(label)}</span>
                    <strong>${escapeHtml(replyPreview(message) || "Open this reply")}</strong>
                    <small>${joinMeta(`${counts.worked} worked`, `${counts.didNotWork} did not`, counts.successRate !== null ? `${counts.successRate}% success` : "")}</small>
                  </a>`;
              })
              .join("")
        : "";
    const acceptedCount = messages.filter(
        (message) => message.acceptedAnswer,
    ).length;
    const totalHelpful = messages.reduce(
        (sum, message) => sum + Number(message.helpfulCount ?? 0),
        Number(entry.helpfulCount ?? 0),
    );
    const threadHealth =
        acceptedCount > 0
            ? "Resolved"
            : solutionMessages.length > 0
              ? "Testing fixes"
              : messages.length >= 3
                ? "Needs confirmation"
                : "Open";

    // `replyCount` is a denormalised counter that can drift from the messages
    // we can actually render (moderation holds, the 100-row cap, imports).
    // Trusting it printed "12 replies" directly above "No replies yet." Prefer
    // what is on the page, and only fall back to the counter when the thread
    // genuinely has messages we did not load.
    const visibleReplies = messages.length;
    const replyCount =
        visibleReplies > 0
            ? Math.max(visibleReplies, Number(entry.replyCount ?? 0))
            : visibleReplies;
    const replyCountLabel = `${replyCount} ${replyCount === 1 ? "reply" : "replies"}`;

    // The hero summary and the body are the same string on entries that were
    // created without a distinct body; rendering the fallback repeated the
    // sentence twice, one above the other.
    const summaryText = String(entry.summary ?? "").trim();
    const bodyText = String(entry.body ?? "").trim();
    const bodyMarkup =
        bodyText && bodyText !== summaryText
            ? renderUserMarkdown(bodyText)
            : "";
    const entryAttachments = renderAttachments((entry as any).attachments);

    // Same rule as the hub feed: a metric sitting at zero is noise, not
    // information. Views always has a value, so the line is never empty.
    const entryStats = [
        entryScore !== 0
            ? `<b>${entryScore}</b> net ${Math.abs(entryScore) === 1 ? "vote" : "votes"}`
            : "",
        Number(entry.helpfulCount ?? 0) > 0
            ? `<b>${Number(entry.helpfulCount)}</b> helpful`
            : "",
        `<b>${(Number(entry.viewCount ?? 0) + 1).toLocaleString("en-US")}</b> views`,
    ]
        .filter(Boolean)
        .join(" - ");

    // "Related guides and discussions will appear here as the Knowledge Base
    // grows" was a permanent placeholder. The hub already has every published
    // entry in memory, so show the real neighbours or show nothing.
    const relatedMarkup = relatedEntries
        .map(
            (item) =>
                `<a class="hc-related__item" href="/help/${item.publicId}"><span>${escapeHtml(
                    String(item.publicId),
                )}</span><strong>${escapeHtml(item.title)}</strong></a>`,
        )
        .join("");

    const body = `
        <link rel="stylesheet" href="/ux/help-community.css?v=20261110-devforum" />
        <div class="hc-detail" data-help-detail data-public-id="${entry.publicId}" data-signed-in="${
            session ? "true" : "false"
        }" data-premium-access="${premiumActive ? "true" : "false"}">
            ${renderNotificationCenter(Boolean(session), STREAMLINE_ICONS.announcements)}
            <a class="hc-detail__back" href="/help">${UI_ICONS.chevronLeft}<span>Roblox Creator Discussions</span></a>
            <header class="hc-detail__hero">
                <div>
                    <span class="hc-detail__id">${escapeHtml(String(entry.publicId))}</span>
                    <span class="hc-detail__kind">${escapeHtml(kindLabel(entry.kind))}</span>
                    <span class="hc-detail__category">${escapeHtml(category?.name ?? "Community")}</span>
                </div>
                <h1>${escapeHtml(entry.title)}</h1>
                <p>${escapeHtml(entry.summary ?? "")}</p>
                <small>Published by ${
                    entryIdentity && entry.authorId
                        ? `<a href="/help/creators/${encodeURIComponent(entry.authorId)}" data-profile-link data-user-id="${escapeHtml(entry.authorId)}">${escapeHtml(
                              entryIdentity.displayName,
                          )}</a>`
                        : escapeHtml(entry.authorName ?? "VinDevs")
                }${META_SEPARATOR}${
                    entryReputation
                        ? escapeHtml(
                              joinMeta(
                                  `${entryReputation.score.toLocaleString("en-US")} reputation`,
                                  entryReputation.level.name,
                              ),
                          )
                        : "Creator reputation"
                }${META_SEPARATOR}Public ${escapeHtml(kindNoun(entry.kind))}</small>
                ${renderVoteControls("entry", String(entry.publicId), entry)}
            </header>
            <div class="hc-detail__layout${bodyMarkup || entryAttachments ? "" : " hc-detail__layout--meta-only"}">
                ${
                    bodyMarkup || entryAttachments
                        ? `<article class="hc-detail__body markdown-body">
                    ${bodyMarkup}
                    ${entryAttachments}
                </article>`
                        : ""
                }
                <aside>
                    <strong>About this post</strong>
                    <p>${entryStats}</p>
                    <p>Filed under <b>${escapeHtml(category?.name ?? "Community")}</b>${META_SEPARATOR}#${escapeHtml(String(entry.publicId))}</p>
                    ${
                        entry.authorId
                            ? `<a href="/help/creators/${encodeURIComponent(entry.authorId)}" data-profile-link data-user-id="${escapeHtml(entry.authorId)}">View creator profile</a>`
                            : `<a href="/help">Browse all posts</a>`
                    }
                </aside>
            </div>
            ${
                entry.kind === "DISCUSSION"
                    ? `<section class="hc-thread">
                        <div class="hc-thread__head"><div><h2>Public discussion</h2><p>Accepted answers and helpful votes earn the author reputation.</p></div><span>${replyCountLabel}</span></div>
                        <div class="hc-thread-layout">
                            <div class="hc-thread-main">
                                ${
                                    bestSolution
                                        ? `<aside class="hc-best-solution">
                                            <span>Most successful fix</span>
                                            <strong>${escapeHtml(fixStateLabel(solutionMeta(bestSolution).state) ?? (bestSolution.acceptedAnswer ? "Accepted answer" : "Possible fix"))}</strong>
                                            <p>${escapeHtml(replyPreview(bestSolution) || "Open the highlighted reply for details.")}</p>
                                            <a href="#reply-${escapeHtml(bestSolution.id)}">Jump to this reply</a>
                                        </aside>`
                                        : ""
                                }
                                <div class="hc-thread__messages">${messagesMarkup}</div>
                                <form class="hc-reply" data-reply-form>
                                    <input type="hidden" name="parentId" value="" />
                                    <div class="hc-reply-target" data-reply-target hidden><span></span><button type="button" data-clear-reply aria-label="Clear reply target">${UI_ICONS.close}</button></div>
                                    <label for="hc-reply-body">Join the discussion</label>
                                    <div class="hc-composer" data-composer>
                                        <div class="hc-formatbar" aria-label="Formatting tools">
                                            <button type="button" data-format="bold" data-vd-tip="Bold" aria-label="Bold" ${session ? "" : "disabled"}><strong>B</strong></button>
                                            <button type="button" data-format="italic" data-vd-tip="Italic" aria-label="Italic" ${session ? "" : "disabled"}><em>I</em></button>
                                            <button type="button" data-format="code" data-vd-tip="Code block" aria-label="Code block" ${session ? "" : "disabled"}><span>&lt;/&gt;</span></button>
                                            <button type="button" class="hc-format-word" data-format="quote" data-vd-tip="Quote the text you selected" aria-label="Quote" ${session ? "" : "disabled"}>Quote</button>
                                            <button type="button" class="hc-format-word" data-format="list" data-vd-tip="Bulleted list" aria-label="Bulleted list" ${session ? "" : "disabled"}>List</button>
                                            <button type="button" class="hc-format-word" data-format="link" data-vd-tip="Insert a link" aria-label="Insert link" ${session ? "" : "disabled"}>Link</button>
                                            <label class="hc-image-attach hc-format-word" data-vd-tip="Attach an image"><input type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif" data-image-input ${session ? "" : "disabled"} />Image</label>
                                        </div>
                                        <textarea id="hc-reply-body" name="body" rows="4" minlength="2" maxlength="8000" required placeholder="${
                                            session
                                                ? "Enter sends. Shift + Enter adds a line."
                                                : "Sign in to join this discussion."
                                        }" ${session ? "" : "disabled"}></textarea>
                                        <div class="hc-attachment-list" data-attachment-list></div>
                                    </div>
                                    <div class="hc-intent-assist" data-intent-assist hidden>
                                        <span>This reads like a hiring request. Marketplace posts reach people looking for work and let you set a budget and deadline.</span>
                                        <button type="button" data-intent-create>Draft a marketplace post</button>
                                        <button type="button" data-intent-keep>Keep as a reply</button>
                                        <button type="button" data-intent-dismiss>Dismiss</button>
                                    </div>
                                    <div><span>${STREAMLINE_ICONS.shieldCheck} Safety review runs after publishing.</span>${
                                        session
                                            ? `<button type="submit">Post reply</button>`
                                            : `<a href="/login/start?next=/help/${entry.publicId}">Sign in to reply</a>`
                                    }</div>
                                    <p class="hc-form-status" data-reply-status aria-live="polite"></p>
                                </form>
                            </div>
                            <aside class="hc-thread-side">
                                <section>
                                    <h3>Discussion status</h3>
                                    <div class="hc-thread-metrics">
                                        <span><small>Status</small><strong>${escapeHtml(threadHealth)}</strong></span>
                                        <span><small>Replies</small><strong>${replyCount.toLocaleString("en-US")}</strong></span>
                                        <span><small>Helpful</small><strong>${totalHelpful.toLocaleString("en-US")}</strong></span>
                                        <span><small>Accepted</small><strong>${acceptedCount ? "Yes" : "No"}</strong></span>
                                    </div>
                                </section>
                                ${
                                    solutionMessages.length
                                        ? `<section>
                                    <h3>Fixes people tried</h3>
                                    <div class="hc-solution-tree">
                                        <span class="hc-solution-root">Question</span>
                                        ${solutionTreeMarkup}
                                    </div>
                                </section>`
                                        : ""
                                }
                                ${
                                    relatedMarkup
                                        ? `<section>
                                    <h3>More in ${escapeHtml(category?.name ?? "this category")}</h3>
                                    <div class="hc-related">${relatedMarkup}</div>
                                </section>`
                                        : ""
                                }
                            </aside>
                        </div>
                    </section>`
                    : ""
            }
            <div class="hc-profile-drawer" data-profile-drawer hidden>
                <button type="button" class="hc-profile-drawer__scrim" data-profile-close aria-label="Close profile"></button>
                <aside class="hc-profile-drawer__panel" aria-label="Creator profile panel">
                    <div data-profile-panel-content></div>
                </aside>
            </div>
        </div>
        <script defer src="/ux/help-community.js?v=20261110-devforum"></script>
    `;

    res.send(
        renderPage({
            ...shell,
            body,
        }),
    );
}
