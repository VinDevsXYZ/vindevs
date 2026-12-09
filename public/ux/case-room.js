/**
 * Case room chat controller.
 *
 * Drives the live middleman conversation rendered by src/routes/cases/[caseId].ts.
 * The server renders the initial thread; this script handles sending messages,
 * uploading attachments, replying, and pulling new messages when the tab regains
 * focus. All user-supplied text is inserted with textContent (never innerHTML),
 * so the renderer is XSS-safe by construction.
 */
/* global Blob, File, MediaRecorder, document, fetch, navigator, window */
(function () {
    "use strict";

    var root = document.querySelector("[data-case-room]");
    if (!root) return;

    var caseId = root.getAttribute("data-case-id") || "";
    if (!caseId) return;

    var viewerId = root.getAttribute("data-viewer-id") || "";
    var canPost = root.getAttribute("data-can-post") === "true";

    var feed = root.querySelector("[data-case-feed]");
    var form = root.querySelector("[data-case-composer]");
    if (!feed || !form) return;

    var input = form.querySelector("[data-composer-input]");
    var sendBtn = form.querySelector("[data-composer-send]");
    var fileInput = form.querySelector("[data-file-input]");
    var statusEl = form.querySelector("[data-composer-status]");
    var countEl = form.querySelector("[data-composer-count]");
    var previewEl = form.querySelector("[data-composer-preview]");
    var composerRow = form.querySelector(".deal-composer-row");
    var replyBanner = form.querySelector("[data-reply-banner]");
    var replyNameEl = form.querySelector("[data-reply-name]");
    var replyExcerptEl = form.querySelector("[data-reply-excerpt]");
    var replyCancel = form.querySelector("[data-reply-cancel]");
    var attachmentList = form.querySelector("[data-attachment-list]");
    var voiceBtn = form.querySelector("[data-voice-record]");

    var MAX_LEN = 4000;
    var ENDPOINT = "/api/middleman/case/" + encodeURIComponent(caseId) + "/message";
    var ATTACH_ENDPOINT = ENDPOINT + "-attachment";
    var MILESTONE_ENDPOINT = "/api/middleman/case/" + encodeURIComponent(caseId) + "/milestones";
    var MILESTONE_TRANSITION_ENDPOINT =
        "/api/middleman/case/" + encodeURIComponent(caseId) + "/milestone-transition";
    var REACTION_ENDPOINT = "/api/middleman/case/" + encodeURIComponent(caseId) + "/reaction";
    var TASK_ENDPOINT = "/api/middleman/case/" + encodeURIComponent(caseId) + "/tasks";
    var INVITE_ENDPOINT = "/api/middleman/case/" + encodeURIComponent(caseId) + "/invitations";
    var viewerRole = root.getAttribute("data-viewer-role") || "";
    var URL_RE = /(https?:\/\/[^\s<]+[^\s<.,!?)\]])/g;
    var INLINE_FORMATS = [
        { marker: "**", tag: "strong" },
        { marker: "__", tag: "strong" },
        { marker: "~~", tag: "del" },
        { marker: "`", tag: "code" },
        { marker: "*", tag: "em" },
        { marker: "_", tag: "em" },
    ];
    var DEFAULT_REACTIONS = ["👍", "👀", "✅", "🔥", "🙏"];

    var ROLE_LABELS = {
        DEVELOPER: "Developer",
        CLIENT: "Client",
        MIDDLEMAN: "Dispute staff",
    };

    var REPLY_ICON =
        '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
        '<path d="M9 7 4 12l5 5M4.5 12H14a6 6 0 0 1 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    var REACT_ICON =
        '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/>' +
        '<path d="M8.5 14.5a4 4 0 0 0 7 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
        '<circle cx="9" cy="10" r="1" fill="currentColor"/><circle cx="15" cy="10" r="1" fill="currentColor"/></svg>';

    /* Block header icons. One family (Streamline core-line, 1.7 stroke, 24-grid)
     * matching src/utils/streamlineIcons.ts, the server renders the same shapes
     * for SSR'd messages, so a hydrated message and a live one look identical.
     * Reaction glyphs above stay emoji on purpose: those are content, not chrome. */
    var BLOCK_ICONS = {
        doc:
            '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M14.4 2.8H6.8a2 2 0 0 0-2 2v14.4a2 2 0 0 0 2 2h10.4a2 2 0 0 0 2-2V7.6Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.4 2.8v4.8h4.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.6 13.2h6.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.6 16.6h4.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        cube:
            '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20.6 7.9v8.2a1.8 1.8 0 0 1-.9 1.6l-6.8 3.9a1.8 1.8 0 0 1-1.8 0l-6.8-3.9a1.8 1.8 0 0 1-.9-1.6V7.9a1.8 1.8 0 0 1 .9-1.6l6.8-3.9a1.8 1.8 0 0 1 1.8 0l6.8 3.9a1.8 1.8 0 0 1 .9 1.6Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="m3.6 6.9 8.4 4.8 8.4-4.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 21.4v-9.7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        palette:
            '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21.2a9.2 9.2 0 1 1 9.2-9.2c0 1.7-1.4 2.6-3.1 2.6h-1.8a2.6 2.6 0 0 0-1.8 4.4 1.7 1.7 0 0 1-1.2 2.2 9.6 9.6 0 0 1-1.3 0Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7.6" cy="12" r="1.15" fill="currentColor"/><circle cx="9.9" cy="7.9" r="1.15" fill="currentColor"/><circle cx="14.4" cy="7.4" r="1.15" fill="currentColor"/></svg>',
    };

    /* An author-chosen doc icon is user data and stays textContent; only our own
     * constant SVG is ever written as markup. */
    function blockIcon(className, authorIcon, fallbackKey) {
        var node = el("span", className);
        node.setAttribute("aria-hidden", "true");
        if (authorIcon) node.textContent = authorIcon;
        else node.innerHTML = BLOCK_ICONS[fallbackKey];
        return node;
    }

    var STATUS_LABELS = {
        PENDING: "Pending",
        FUNDED: "Funded",
        SUBMITTED: "Submitted",
        IN_REVIEW: "In review",
        RELEASED: "Released",
        CANCELLED: "Cancelled",
    };

    var state = {
        since: "",
        seen: Object.create(null),
        pending: [],
        reply: null,
        sending: false,
        uploading: 0,
        refreshing: false,
        reactionPicker: null,
        recorder: null,
        voiceChunks: [],
    };

    /* ---------- small helpers ---------- */

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    function formatBytes(size) {
        var n = Number(size);
        if (!isFinite(n) || n <= 0) return "";
        if (n < 1024) return n + " B";
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
        return (n / (1024 * 1024)).toFixed(1) + " MB";
    }

    function fileExt(name) {
        var m = /\.([a-z0-9]{1,6})(?:\?|#|$)/i.exec(String(name || ""));
        return m ? m[1].toUpperCase() : "FILE";
    }

    function formatTime(iso) {
        var d = new Date(iso);
        if (isNaN(d.getTime())) return "";
        // Time only, the feed's day separators carry the date.
        return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    }

    function formatDate(iso) {
        var d = new Date(iso);
        if (isNaN(d.getTime())) return "";
        return d.toLocaleDateString("en-US");
    }

    function cssEscape(value) {
        if (window.CSS && typeof window.CSS.escape === "function") {
            return window.CSS.escape(value);
        }
        return String(value).replace(/["\\]/g, "\\$&");
    }

    function findInlineUrl(str, start) {
        URL_RE.lastIndex = start;
        var match = URL_RE.exec(str);
        return match ? { index: match.index, url: match[0] } : null;
    }

    function findInlineToken(str, start) {
        var winner = null;
        for (var i = 0; i < INLINE_FORMATS.length; i++) {
            var format = INLINE_FORMATS[i];
            var index = str.indexOf(format.marker, start);
            if (index < 0) continue;
            var innerStart = index + format.marker.length;
            var end = str.indexOf(format.marker, innerStart);
            if (end <= innerStart) continue;
            if (!winner || index < winner.index) {
                winner = {
                    index: index,
                    end: end,
                    marker: format.marker,
                    tag: format.tag,
                };
            }
        }
        return winner;
    }

    function appendFormattedText(parent, text) {
        var str = String(text == null ? "" : text);
        var cursor = 0;
        while (cursor < str.length) {
            var nextUrl = findInlineUrl(str, cursor);
            var nextToken = findInlineToken(str, cursor);
            if (nextToken && (!nextUrl || nextToken.index <= nextUrl.index)) {
                if (nextToken.index > cursor) {
                    parent.appendChild(document.createTextNode(str.slice(cursor, nextToken.index)));
                }
                var inlineNode = document.createElement(nextToken.tag);
                inlineNode.textContent = str.slice(
                    nextToken.index + nextToken.marker.length,
                    nextToken.end
                );
                parent.appendChild(inlineNode);
                cursor = nextToken.end + nextToken.marker.length;
                continue;
            }
            if (nextUrl) {
                if (nextUrl.index > cursor) {
                    parent.appendChild(document.createTextNode(str.slice(cursor, nextUrl.index)));
                }
                var a = el("a", "case-msg-link", nextUrl.url);
                a.href = nextUrl.url;
                a.target = "_blank";
                a.rel = "noopener noreferrer";
                parent.appendChild(a);
                cursor = nextUrl.index + nextUrl.url.length;
                continue;
            }
            parent.appendChild(document.createTextNode(str.slice(cursor)));
            break;
        }
    }

    function avatarNode(className, name, avatarUrl) {
        var span = el("span", className);
        if (avatarUrl) {
            var img = document.createElement("img");
            img.src = avatarUrl;
            img.alt = name || "";
            img.loading = "lazy";
            span.appendChild(img);
        } else {
            span.appendChild(el("span", null, initials(name)));
        }
        return span;
    }

    function initials(name) {
        var parts = String(name || "U").trim().split(/\s+/);
        var out = "";
        for (var i = 0; i < parts.length && out.length < 2; i++) {
            if (parts[i][0]) out += parts[i][0];
        }
        return (out || "U").slice(0, 2).toUpperCase();
    }

    function nearBottom() {
        return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 96;
    }

    function scrollToBottom() {
        feed.scrollTop = feed.scrollHeight;
    }

    function parseJson(res, fallback) {
        return res.json().catch(function () {
            return fallback || { success: false, error: "Request failed." };
        });
    }

    function postJson(url, payload) {
        if (!url) return Promise.resolve({ success: false, error: "Missing endpoint." });
        return fetch(url, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload || {}),
        }).then(function (res) {
            return parseJson(res);
        });
    }

    /* Tabs. [data-tab] is also used by shortcut buttons in the rail and the
     * top bar ("View payment details", "Fund escrow"), which are NOT tabs,
     * aria-selected/tabindex belong only to the real ones inside [role=tablist]. */
    function tabButtons() {
        return root.querySelectorAll('[role="tablist"] [role="tab"]');
    }

    function setActiveTab(tabName, moveFocus) {
        if (!tabName) return;
        var tabs = tabButtons();
        var panels = root.querySelectorAll("[data-tab-panel]");
        for (var i = 0; i < tabs.length; i++) {
            var active = tabs[i].getAttribute("data-tab") === tabName;
            tabs[i].classList.toggle("is-active", active);
            tabs[i].setAttribute("aria-selected", active ? "true" : "false");
            tabs[i].tabIndex = active ? 0 : -1;
            if (active && moveFocus) tabs[i].focus();
        }
        for (var j = 0; j < panels.length; j++) {
            var panelActive = panels[j].getAttribute("data-tab-panel") === tabName;
            panels[j].classList.toggle("is-active", panelActive);
            panels[j].hidden = !panelActive;
        }
        if (tabName === "chat" && input) input.focus();
    }

    var TAB_KEY_STEP = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

    function onTabKeydown(event) {
        var current = event.target.closest
            ? event.target.closest('[role="tablist"] [role="tab"]')
            : null;
        if (!current) return;
        var tabs = Array.prototype.slice.call(tabButtons());
        var index = tabs.indexOf(current);
        if (index < 0) return;
        var next = null;
        if (event.key === "Home") next = tabs[0];
        else if (event.key === "End") next = tabs[tabs.length - 1];
        else if (TAB_KEY_STEP[event.key]) {
            next = tabs[(index + TAB_KEY_STEP[event.key] + tabs.length) % tabs.length];
        }
        if (!next) return;
        event.preventDefault();
        setActiveTab(next.getAttribute("data-tab"), true);
    }

    function setOverviewCollapsed(collapsed) {
        root.classList.toggle("is-overview-collapsed", collapsed);
        var btn = root.querySelector("[data-toggle-overview]");
        if (btn) {
            btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
            btn.textContent = collapsed ? "Show overview" : "Hide overview";
        }
        try {
            window.localStorage.setItem("vd.case." + caseId + ".overview", collapsed ? "collapsed" : "open");
        } catch (e) {}
    }

    function initLayoutPrefs() {
        try {
            var overview = window.localStorage.getItem("vd.case." + caseId + ".overview");
            setOverviewCollapsed(overview ? overview === "collapsed" : true);
            if (window.localStorage.getItem("vd.case." + caseId + ".pinned") === "dismissed") {
                var pinned = root.querySelector(".deal-pinned");
                if (pinned) pinned.hidden = true;
            }
        } catch (e) {
            setOverviewCollapsed(true);
        }
    }

    /* ---------- message rendering (mirrors the server markup) ---------- */

    function buildReactions(messageId, reactions) {
        if (!reactions || !reactions.length) return null;
        var wrap = el("div", "case-message-reactions");
        wrap.setAttribute("data-reactions-for", messageId || "");
        reactions.forEach(function (reaction) {
            var btn = el("button", "case-reaction-pill" + (reaction.mine ? " is-mine" : ""));
            btn.type = "button";
            btn.setAttribute("data-reaction-toggle", "");
            btn.setAttribute("data-message-id", messageId || "");
            btn.setAttribute("data-emoji", reaction.emoji || "");
            btn.appendChild(document.createTextNode((reaction.emoji || "") + " "));
            btn.appendChild(el("strong", null, String(reaction.count || 0)));
            wrap.appendChild(btn);
        });
        return wrap;
    }

    function updateReactions(messageId, reactions) {
        if (!messageId) return;
        var article = feed.querySelector('.case-message[data-message-id="' + cssEscape(messageId) + '"]');
        if (!article) return;
        var body = article.querySelector(".case-message-body");
        if (!body) return;
        var existing = body.querySelector("[data-reactions-for]");
        var next = buildReactions(messageId, reactions || []);
        if (existing && next) existing.replaceWith(next);
        else if (existing) existing.remove();
        else if (next) body.appendChild(next);
    }

    function buildAttachments(attachments) {
        if (!attachments || !attachments.length) return null;
        var wrap = el("div", "case-message-attachments");
        attachments.forEach(function (att) {
            var url = att && att.url ? att.url : "";
            if (!url) return;
            var name = (att.name && String(att.name).trim()) || "Attachment";
            var sizeLabel = formatBytes(att.size);
            var meta;
            if (att.kind === "image") {
                var imgLink = el("a", "case-message-asset case-message-asset-image");
                imgLink.href = url;
                imgLink.target = "_blank";
                imgLink.rel = "noopener noreferrer";
                var imgMedia = el("span", "case-message-asset-media");
                var img = document.createElement("img");
                img.src = url;
                img.alt = name;
                img.loading = "lazy";
                imgMedia.appendChild(img);
                imgLink.appendChild(imgMedia);
                meta = el("span", "case-message-asset-meta");
                meta.appendChild(el("strong", null, name));
                if (sizeLabel) meta.appendChild(el("span", null, sizeLabel));
                imgLink.appendChild(meta);
                wrap.appendChild(imgLink);
            } else if (att.kind === "video") {
                var vWrap = el("div", "case-message-asset case-message-asset-image");
                var vMedia = el("span", "case-message-asset-media");
                var video = document.createElement("video");
                video.src = url;
                video.controls = true;
                video.preload = "metadata";
                vMedia.appendChild(video);
                vWrap.appendChild(vMedia);
                meta = el("span", "case-message-asset-meta");
                meta.appendChild(el("strong", null, name));
                if (sizeLabel) meta.appendChild(el("span", null, sizeLabel));
                vWrap.appendChild(meta);
                wrap.appendChild(vWrap);
            } else if (att.kind === "audio") {
                var audioWrap = el("div", "case-message-asset case-message-asset-audio");
                audioWrap.appendChild(el("span", "case-message-asset-icon", "AUD"));
                meta = el("span", "case-message-asset-meta");
                meta.appendChild(el("strong", null, name));
                var audio = document.createElement("audio");
                audio.src = url;
                audio.controls = true;
                audio.preload = "metadata";
                meta.appendChild(audio);
                audioWrap.appendChild(meta);
                wrap.appendChild(audioWrap);
            } else if (att.kind === "model") {
                var modelLink = el("a", "case-message-asset case-message-asset-file case-message-asset-model");
                modelLink.href = url;
                modelLink.target = "_blank";
                modelLink.rel = "noopener noreferrer";
                modelLink.appendChild(el("span", "case-message-asset-icon", "3D"));
                meta = el("span", "case-message-asset-meta");
                meta.appendChild(el("strong", null, name));
                var modelBits = ["3D model"];
                if (sizeLabel) modelBits.push(sizeLabel);
                meta.appendChild(el("span", null, modelBits.join(" - ")));
                modelLink.appendChild(meta);
                wrap.appendChild(modelLink);
            } else {
                var fileLink = el("a", "case-message-asset case-message-asset-file");
                fileLink.href = url;
                fileLink.target = "_blank";
                fileLink.rel = "noopener noreferrer";
                fileLink.appendChild(el("span", "case-message-asset-icon", fileExt(name)));
                meta = el("span", "case-message-asset-meta");
                meta.appendChild(el("strong", null, name));
                var bits = [fileExt(name)];
                if (sizeLabel) bits.push(sizeLabel);
                meta.appendChild(el("span", null, bits.join(" - ")));
                fileLink.appendChild(meta);
                wrap.appendChild(fileLink);
            }
        });
        return wrap.childNodes.length ? wrap : null;
    }

    function buildPaymentCard(card) {
        if (!card) return null;
        var wrap = el("div", "case-payment-card");
        var head = el("div", "case-payment-card-head");
        var copy = el("div", "case-payment-card-copy");
        if (card.provider) copy.appendChild(el("span", "case-payment-card-provider", card.provider));
        if (card.title) copy.appendChild(el("strong", null, card.title));
        if (card.subject) copy.appendChild(el("p", null, card.subject));
        head.appendChild(copy);
        if (card.actionUrl) {
            var action = el("a", "apply-button case-payment-card-action", card.actionLabel || "Open");
            action.href = card.actionUrl;
            action.target = "_blank";
            action.rel = "noopener noreferrer";
            head.appendChild(action);
        }
        wrap.appendChild(head);
        if (card.facts && card.facts.length) {
            var facts = el("div", "case-payment-card-facts");
            card.facts.forEach(function (fact) {
                var f = el("div", "case-payment-card-fact");
                f.appendChild(el("span", null, fact.label));
                f.appendChild(el("strong", null, fact.value));
                facts.appendChild(f);
            });
            wrap.appendChild(facts);
        }
        return wrap;
    }

    // Mirrors renderDocEmbed in src/routes/cases/[caseId].ts. snapshotHtml is produced +
    // sanitized on the SERVER (renderBlocksHtml -> sanitizeDocumentHtml) and delivered by our own
    // API, so this is the one justified innerHTML insertion, never feed it client-authored HTML.
    function buildDocEmbed(embed) {
        if (!embed || !embed.snapshotHtml) return null;
        var wrap = el("div", "case-doc-embed");
        wrap.setAttribute("data-doc-embed", "");
        var head = el("div", "case-doc-embed-head");
        head.appendChild(blockIcon("case-doc-embed-icon", embed.icon, "doc"));
        var titles = el("span", "case-doc-embed-titles");
        titles.appendChild(el("strong", null, embed.title || "Document excerpt"));
        var countLabel = embed.blockCount
            ? embed.blockCount + " block" + (embed.blockCount === 1 ? "" : "s")
            : "";
        titles.appendChild(
            el("span", "case-doc-embed-sub", "From document" + (countLabel ? " - " + countLabel : ""))
        );
        head.appendChild(titles);
        if (embed.sourceHref) {
            var open = el("a", "case-doc-embed-open", "Open live doc ↗");
            open.href = embed.sourceHref;
            open.target = "_blank";
            open.rel = "noopener noreferrer";
            head.appendChild(open);
        }
        wrap.appendChild(head);
        var bodyNode = el("div", "case-doc-embed-body");
        bodyNode.innerHTML = embed.snapshotHtml;
        wrap.appendChild(bodyNode);
        return wrap;
    }

    // Mirrors renderModelReview. Builds the container + JSON island; case-3d.js hydrates it.
    function buildModelReview(review, messageId) {
        if (!review || !review.attachmentUrl) return null;
        var wrap = el("div", "case-model-review");
        wrap.setAttribute("data-model-review", "");
        var head = el("div", "case-model-review-head");
        head.appendChild(blockIcon("case-model-review-icon", null, "cube"));
        var titles = el("span", "case-model-review-titles");
        titles.appendChild(el("strong", null, "3D model review"));
        var pins = review.pins || [];
        var openIssues = pins.filter(function (p) {
            return p.status === "issue";
        }).length;
        var pinLabel = pins.length
            ? " - " + pins.length + " pin" + (pins.length === 1 ? "" : "s") + (openIssues ? ", " + openIssues + " open" : "")
            : "";
        titles.appendChild(
            el("span", "case-model-review-sub", (review.fileName || "3D model") + pinLabel)
        );
        head.appendChild(titles);
        wrap.appendChild(head);
        var stage = el("div", "case-3d-stage");
        stage.setAttribute("data-3d-stage", "");
        wrap.appendChild(stage);
        var island = document.createElement("script");
        island.type = "application/json";
        island.setAttribute("data-model-state", "");
        island.textContent = JSON.stringify({
            messageId: messageId || "",
            caseId: caseId,
            modelUrl: review.attachmentUrl,
            format: review.format || "glb",
            fileName: review.fileName || "model",
            fileSize: review.fileSize || 0,
            posterUrl: review.posterUrl || null,
            canAnnotate: canPost,
            viewerId: viewerId,
            viewerName: root.getAttribute("data-viewer-name") || "",
            pins: pins,
            endpoint: "/api/middleman/case/" + encodeURIComponent(caseId) + "/model-pins",
            csrfToken: readCsrfToken(),
        });
        wrap.appendChild(island);
        return wrap;
    }

    // Mirrors renderConcept. Image card + an "Edit / iterate" affordance that reopens the pad from
    // the sibling scene island.
    function buildConcept(concept) {
        if (!concept || !concept.imageUrl) return null;
        var wrap = el("div", "case-concept");
        wrap.setAttribute("data-concept", "");
        var head = el("div", "case-concept-head");
        head.appendChild(blockIcon("case-concept-icon", null, "palette"));
        var titles = el("span", "case-concept-titles");
        titles.appendChild(el("strong", null, concept.title || "Concept sketch"));
        var editable = concept.scene != null;
        titles.appendChild(el("span", "case-concept-sub", "Concept" + (editable ? " - editable" : "")));
        head.appendChild(titles);
        if (editable) {
            var editBtn = el("button", "case-concept-edit", "Edit / iterate");
            editBtn.type = "button";
            editBtn.setAttribute("data-concept-edit", "");
            head.appendChild(editBtn);
        }
        wrap.appendChild(head);
        var media = el("a", "case-concept-media");
        media.href = concept.imageUrl;
        media.target = "_blank";
        media.rel = "noopener noreferrer";
        var img = document.createElement("img");
        img.src = concept.imageUrl;
        img.alt = concept.title || "Concept sketch";
        img.loading = "lazy";
        media.appendChild(img);
        wrap.appendChild(media);
        if (editable) {
            var sceneIsland = document.createElement("script");
            sceneIsland.type = "application/json";
            sceneIsland.setAttribute("data-concept-scene", "");
            sceneIsland.textContent = JSON.stringify(concept.scene);
            wrap.appendChild(sceneIsland);
        }
        return wrap;
    }

    function readCsrfToken() {
        var meta = document.querySelector('meta[name="csrf-token"]');
        return meta ? meta.getAttribute("content") || null : null;
    }

    function buildMessage(msg) {
        var isSelf = msg.authorId && msg.authorId === viewerId;
        var article = el("article", "case-message" + (isSelf ? " case-message-self" : ""));
        article.setAttribute("data-message-id", msg.id || "");
        article.setAttribute("data-author-id", msg.authorId || "");
        article.setAttribute("data-created-at", msg.createdAt || "");
        if (msg.id) article.id = "message-" + msg.id;

        article.appendChild(avatarNode("case-message-avatar", msg.authorName, msg.authorAvatarUrl));

        var body = el("div", "case-message-body");
        var meta = el("div", "case-message-meta");
        var metaMain = el("span", "case-message-meta-main", msg.authorName || "User");
        metaMain.appendChild(el("span", "case-message-role-badge", ROLE_LABELS[msg.authorRole] || msg.authorRole || ""));
        meta.appendChild(metaMain);
        meta.appendChild(el("span", "case-message-time", formatTime(msg.createdAt)));
        body.appendChild(meta);

        if (msg.replyTo) {
            var reply = el("div", "case-message-reply");
            reply.appendChild(el("strong", null, msg.replyTo.authorName || "Someone"));
            reply.appendChild(el("span", null, msg.replyTo.excerpt || "Replied message"));
            body.appendChild(reply);
        }

        var hasText = msg.text && String(msg.text).trim().length;
        var card = buildPaymentCard(msg.paymentCard);
        var docEmbed = buildDocEmbed(msg.docEmbed);
        var modelReview = buildModelReview(msg.modelReview, msg.id);
        var concept = buildConcept(msg.concept);
        var attachments = buildAttachments(msg.attachments);

        if (hasText) {
            var p = el("p", "case-message-text");
            appendFormattedText(p, msg.text);
            body.appendChild(p);
        }
        if (card) body.appendChild(card);
        if (docEmbed) body.appendChild(docEmbed);
        if (modelReview) body.appendChild(modelReview);
        if (concept) body.appendChild(concept);
        if (attachments) body.appendChild(attachments);
        if (!hasText && !card && !docEmbed && !modelReview && !concept && !attachments) {
            body.appendChild(el("p", "case-message-text case-message-text-muted", msg.content || "Update posted."));
        }
        var reactionRow = buildReactions(msg.id, msg.reactions);
        if (reactionRow) body.appendChild(reactionRow);

        article.appendChild(body);

        var actions = el("div", "case-message-actions");
        var reactBtn = el("button", "case-message-reply-btn");
        reactBtn.type = "button";
        reactBtn.setAttribute("data-react-trigger", "");
        reactBtn.setAttribute("data-message-id", msg.id || "");
        reactBtn.setAttribute("aria-label", "React to message");
        var reactIcon = el("span", "case-message-reply-icon");
        reactIcon.innerHTML = REACT_ICON;
        reactBtn.appendChild(reactIcon);
        actions.appendChild(reactBtn);
        var replyBtn = el("button", "case-message-reply-btn");
        replyBtn.type = "button";
        replyBtn.setAttribute("data-reply-trigger", "");
        replyBtn.setAttribute("data-reply-id", msg.id || "");
        replyBtn.setAttribute("data-reply-name", msg.authorName || "User");
        replyBtn.setAttribute("data-reply-excerpt", msg.excerpt || msg.content || "");
        replyBtn.setAttribute("aria-label", "Reply to " + (msg.authorName || "message"));
        var icon = el("span", "case-message-reply-icon");
        icon.innerHTML = REPLY_ICON;
        replyBtn.appendChild(icon);
        actions.appendChild(replyBtn);
        article.appendChild(actions);

        return article;
    }

    /* ---------- feed decoration: day separators + message grouping ---------- */

    var GROUP_WINDOW_MS = 5 * 60 * 1000;

    function dayKey(iso) {
        var d = new Date(iso);
        if (isNaN(d.getTime())) return "";
        return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
    }

    function dayLabel(iso) {
        var d = new Date(iso);
        if (isNaN(d.getTime())) return "";
        var now = new Date();
        var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        var that = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        var diffDays = Math.round((today - that) / 86400000);
        if (diffDays === 0) return "Today";
        if (diffDays === 1) return "Yesterday";
        return d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
    }

    function shortTime(iso) {
        var d = new Date(iso);
        if (isNaN(d.getTime())) return "";
        return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    }

    function decorateFeed() {
        if (!feed) return;
        var messages = feed.querySelectorAll(".case-message[data-message-id]");
        var prevAuthor = null;
        var prevTime = 0;
        var prevDay = "";
        for (var i = 0; i < messages.length; i++) {
            var node = messages[i];
            var author = node.getAttribute("data-author-id") || "";
            var iso = node.getAttribute("data-created-at") || "";
            var time = new Date(iso).getTime() || 0;
            var day = dayKey(iso);

            if (day && day !== prevDay) {
                var prevSibling = node.previousElementSibling;
                if (!prevSibling || !prevSibling.hasAttribute("data-day-sep") || prevSibling.getAttribute("data-day-sep") !== day) {
                    var sep = el("div", "case-day-sep");
                    sep.setAttribute("data-day-sep", day);
                    sep.appendChild(el("span", null, dayLabel(iso)));
                    node.parentNode.insertBefore(sep, node);
                }
                prevAuthor = null;
            }

            var grouped =
                author &&
                author === prevAuthor &&
                time - prevTime > 0 &&
                time - prevTime < GROUP_WINDOW_MS;
            node.classList.toggle("case-message--grouped", Boolean(grouped));
            if (grouped && !node.hasAttribute("data-hover-time")) {
                node.setAttribute("data-hover-time", shortTime(iso));
            }

            prevAuthor = author;
            prevTime = time;
            prevDay = day || prevDay;
        }
    }

    /* ---------- thread state ---------- */

    function indexExisting() {
        var nodes = feed.querySelectorAll(".case-message[data-message-id]");
        for (var i = 0; i < nodes.length; i++) {
            var id = nodes[i].getAttribute("data-message-id");
            if (id) state.seen[id] = true;
            var ts = nodes[i].getAttribute("data-created-at");
            if (ts && ts > state.since) state.since = ts;
        }
    }

    function appendMessage(msg, opts) {
        if (!msg || !msg.id || state.seen[msg.id]) return false;
        var empty = feed.querySelector("[data-thread-empty]");
        if (empty) empty.remove();
        var stick = opts && opts.force ? true : nearBottom();
        feed.appendChild(buildMessage(msg));
        state.seen[msg.id] = true;
        if (msg.createdAt && msg.createdAt > state.since) state.since = msg.createdAt;
        decorateFeed();
        // Newly appended 3D-model blocks need hydration (idempotent, skips ready viewers).
        if (msg.modelReview && window.VinCase3D) {
            try {
                window.VinCase3D.hydrateAll(feed);
            } catch (e) {}
        }
        if (stick) scrollToBottom();
        return true;
    }

    function announceIncomingMessage(msg) {
        if (!msg || !msg.id || msg.authorId === viewerId) return;
        try {
            window.dispatchEvent(
                new CustomEvent("vindevs:notification:new", {
                    detail: {
                        id: "case-message-" + msg.id,
                        kind: "CASE_MESSAGE",
                        title: "New deal message",
                        body:
                            (msg.authorName || "Deal participant") +
                            ": " +
                            (msg.excerpt || msg.content || msg.text || "Update posted."),
                        targetHref: "/cases/" + encodeURIComponent(caseId) + "#message-" + encodeURIComponent(msg.id),
                        createdAt: msg.createdAt || new Date().toISOString(),
                    },
                })
            );
        } catch (error) {}
    }

    /* ---------- reply ---------- */

    function setReply(messageId, name, excerpt) {
        if (!messageId) return;
        state.reply = { messageId: messageId, authorName: name || "", excerpt: excerpt || "" };
        if (replyNameEl) replyNameEl.textContent = name || "message";
        if (replyExcerptEl) replyExcerptEl.textContent = excerpt || "";
        if (replyBanner) replyBanner.hidden = false;
        if (input) input.focus();
    }

    function clearReply() {
        state.reply = null;
        if (replyBanner) replyBanner.hidden = true;
    }

    /* ---------- attachments ---------- */

    function renderPending() {
        if (!attachmentList) return;
        attachmentList.innerHTML = "";
        if (!state.pending.length) {
            attachmentList.hidden = true;
            return;
        }
        attachmentList.hidden = false;
        state.pending.forEach(function (att, index) {
            var chip = el("div", "case-message-attachment-chip");
            var preview = el("span", "case-message-attachment-preview");
            if (att.kind === "image" && att.url) {
                var img = document.createElement("img");
                img.src = att.url;
                img.alt = att.name || "";
                preview.appendChild(img);
            } else {
                preview.appendChild(el("span", "case-message-attachment-icon", fileExt(att.name)));
            }
            chip.appendChild(preview);
            var meta = el("span", "case-message-attachment-meta u-stack-2");
            meta.appendChild(el("strong", null, att.name || "Attachment"));
            meta.appendChild(el("span", null, formatBytes(att.size) || (att.mimeType || "file")));
            chip.appendChild(meta);
            var remove = el("button", "case-message-attachment-remove", "Remove");
            remove.type = "button";
            remove.setAttribute("data-remove-attachment", String(index));
            chip.appendChild(remove);
            attachmentList.appendChild(chip);
        });
    }

    function uploadFiles(fileList) {
        if (!fileList || !fileList.length) return;
        var files = Array.prototype.slice.call(fileList);
        files.forEach(function (file) {
            if (state.pending.length >= 8) {
                setStatus("Up to 8 attachments per message.", true);
                return;
            }
            state.uploading += 1;
            updateSendState();
            setStatus("Uploading " + file.name + "…");
            fetch(ATTACH_ENDPOINT + "?filename=" + encodeURIComponent(file.name), {
                method: "POST",
                credentials: "same-origin",
                headers: { "X-Middleman-Filename": encodeURIComponent(file.name) },
                body: file,
            })
                .then(function (res) {
                    return res.json().catch(function () {
                        return { success: false, error: "Upload failed." };
                    });
                })
                .then(function (data) {
                    if (data && data.success && data.attachment) {
                        state.pending.push(data.attachment);
                        renderPending();
                        setStatus("");
                    } else {
                        setStatus((data && data.error) || "Could not upload file.", true);
                    }
                })
                .catch(function () {
                    setStatus("Could not upload file.", true);
                })
                .then(function () {
                    state.uploading = Math.max(0, state.uploading - 1);
                    updateSendState();
                });
        });
    }

    /* ---------- composer ---------- */

    function setStatus(text, isError) {
        if (!statusEl) return;
        statusEl.textContent = text || "";
        statusEl.classList.toggle("is-error", !!isError);
    }

    function updateCount() {
        if (!countEl || !input) return;
        countEl.textContent = input.value.length + " / " + MAX_LEN;
        renderComposerPreview();
    }

    function autoGrow() {
        if (!input) return;
        input.style.height = "auto";
        input.style.height = Math.min(input.scrollHeight, 200) + "px";
    }

    function renderComposerPreview() {
        if (!previewEl || !input) return;
        previewEl.textContent = "";
        var value = input.value;
        var visible = value.trim().length > 0;
        if (visible) {
            appendFormattedText(previewEl, value);
        }
        previewEl.hidden = !visible;
        if (composerRow) composerRow.classList.toggle("has-preview", visible);
    }

    function updateSendState() {
        if (!sendBtn) return;
        var busy = state.sending || state.uploading > 0;
        sendBtn.disabled = busy || !canPost;
        sendBtn.textContent = state.sending ? "Sending…" : "Send";
    }

    function resetComposer() {
        if (input) {
            input.value = "";
            autoGrow();
        }
        state.pending = [];
        renderPending();
        clearReply();
        updateCount();
    }

    function parseSendResponse(res) {
        return res
            .json()
            .catch(function () {
                return {
                    success: false,
                    error: res.ok
                        ? "Could not read message response."
                        : "Could not send message. Server returned " + res.status + ".",
                };
            })
            .then(function (data) {
                if (!res.ok && data && data.success !== true) {
                    data.error = data.error || "Could not send message. Server returned " + res.status + ".";
                }
                return data;
            });
    }

    function send() {
        if (state.sending || !canPost) return;
        var text = input ? input.value.trim() : "";
        if (!text && state.pending.length === 0) {
            setStatus("Write a message or attach a file.", true);
            return;
        }
        if (state.uploading > 0) {
            setStatus("Wait for uploads to finish.", true);
            return;
        }
        state.sending = true;
        updateSendState();
        setStatus("");

        // A dropped/attached 3D model is promoted to a pinnable modelReview block. Only one
        // modelReview fits per message, so the first model becomes the viewer and any extra models
        // ride as normal attachments (download cards) rather than being dropped.
        var models = [];
        var others = [];
        state.pending.forEach(function (att) {
            (att.kind === "model" ? models : others).push(att);
        });
        if (models.length > 1) others = others.concat(models.slice(1));
        var payload = { content: text, attachments: others };
        if (state.reply) payload.replyToMessageId = state.reply.messageId;
        if (models.length) {
            var m = models[0];
            payload.modelReview = {
                storagePath: m.storagePath || null,
                attachmentUrl: m.url || null,
                fileName: m.name || "model",
                fileSize: m.size || 0,
                format: fileExt(m.name).toLowerCase(),
                pins: [],
            };
        }

        fetch(ENDPOINT, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        })
            .then(function (res) {
                return parseSendResponse(res);
            })
            .then(function (data) {
                if (data && data.success) {
                    appendMessage(data, { force: true });
                    resetComposer();
                } else {
                    setStatus((data && data.error) || "Could not send message.", true);
                }
            })
            .catch(function () {
                setStatus("Network error. Try again.", true);
            })
            .then(function () {
                state.sending = false;
                updateSendState();
            });
    }

    /* ---------- rich inserts: doc / 3D model / conceptualizer ---------- */

    var DOC_IMPORT_ENDPOINT =
        "/api/middleman/case/" + encodeURIComponent(caseId) + "/doc-import";

    // Hidden input dedicated to 3D model files (kept separate from the generic attach input so the
    // "3D model" action only surfaces model types). Uploaded models land in state.pending and are
    // promoted to a modelReview block on send().
    var modelInput = null;
    if (form) {
        modelInput = document.createElement("input");
        modelInput.type = "file";
        modelInput.accept = ".glb,.gltf,.fbx,.obj,.stl,.ply,model/gltf-binary";
        modelInput.style.display = "none";
        form.appendChild(modelInput);
        modelInput.addEventListener("change", function () {
            if (modelInput.files && modelInput.files.length) {
                uploadFiles(modelInput.files);
                setStatus("Model attached, add a note if you like, then Send to post it with pins.");
            }
            modelInput.value = "";
        });
    }

    function uploadBlob(blob, filename) {
        return fetch(ATTACH_ENDPOINT + "?filename=" + encodeURIComponent(filename), {
            method: "POST",
            credentials: "same-origin",
            headers: { "X-Middleman-Filename": encodeURIComponent(filename) },
            body: blob,
        })
            .then(function (res) {
                return res.json().catch(function () {
                    return null;
                });
            })
            .then(function (data) {
                return data && data.success ? data.attachment : null;
            });
    }

    function openCaseModal(opts) {
        opts = opts || {};
        var scrim = el("div", "case-modal-scrim");
        var modal = el("div", "case-modal" + (opts.wide ? " is-wide" : ""));
        var head = el("div", "case-modal-head");
        head.appendChild(el("strong", null, opts.title || ""));
        var closeBtn = el("button", "case-modal-close", "×");
        closeBtn.type = "button";
        closeBtn.setAttribute("aria-label", "Close");
        head.appendChild(closeBtn);
        modal.appendChild(head);
        var bodyNode = el("div", "case-modal-body");
        modal.appendChild(bodyNode);
        var footNode = el("div", "case-modal-foot");
        modal.appendChild(footNode);
        scrim.appendChild(modal);
        document.body.appendChild(scrim);
        var closed = false;
        function close() {
            if (closed) return;
            closed = true;
            document.removeEventListener("keydown", onKey);
            scrim.remove();
            if (typeof opts.onClose === "function") {
                try {
                    opts.onClose();
                } catch (e) {}
            }
        }
        function onKey(e) {
            if (e.key === "Escape") close();
        }
        document.addEventListener("keydown", onKey);
        closeBtn.addEventListener("click", close);
        scrim.addEventListener("mousedown", function (e) {
            if (e.target === scrim) close();
        });
        return { scrim: scrim, modal: modal, body: bodyNode, foot: footNode, close: close };
    }

    function openDocPicker() {
        var modal = openCaseModal({ title: "Share a document" });
        modal.body.appendChild(
            el("p", "case-modal-note", "Pick one of your documents, then choose which parts to share.")
        );
        var listWrap = el("div", "case-doc-picker");
        modal.body.appendChild(listWrap);
        listWrap.appendChild(el("div", "case-modal-empty", "Loading your documents…"));
        fetch(DOC_IMPORT_ENDPOINT, { method: "GET", credentials: "same-origin" })
            .then(function (r) {
                return r.json().catch(function () {
                    return null;
                });
            })
            .then(function (data) {
                listWrap.innerHTML = "";
                if (!data || !data.success || !data.docs || !data.docs.length) {
                    listWrap.appendChild(
                        el("div", "case-modal-empty", (data && data.error) || "You have no documents to share yet.")
                    );
                    return;
                }
                data.docs.forEach(function (doc) {
                    var btn = el("button", "case-doc-pick");
                    btn.type = "button";
                    btn.appendChild(blockIcon("case-doc-pick-icon", doc.icon, "doc"));
                    var titles = el("span", "case-doc-pick-titles");
                    titles.appendChild(el("strong", null, doc.title || "Untitled document"));
                    titles.appendChild(el("span", null, doc.summary || "Document"));
                    btn.appendChild(titles);
                    btn.addEventListener("click", function () {
                        modal.close();
                        openDocBlockPicker(doc);
                    });
                    listWrap.appendChild(btn);
                });
            })
            .catch(function () {
                listWrap.innerHTML = "";
                listWrap.appendChild(el("div", "case-modal-empty", "Could not load documents."));
            });
    }

    function openDocBlockPicker(doc) {
        var modal = openCaseModal({ title: doc.title || "Choose what to share" });
        var toolbar = el("div", "case-pick-toolbar");
        var selectAll = el("button", "case-pick-link", "Select all");
        var selectNone = el("button", "case-pick-link", "Clear");
        selectAll.type = "button";
        selectNone.type = "button";
        toolbar.appendChild(selectAll);
        toolbar.appendChild(selectNone);
        modal.body.appendChild(toolbar);
        var listWrap = el("div", "case-block-list");
        modal.body.appendChild(listWrap);
        listWrap.appendChild(el("div", "case-modal-empty", "Loading blocks…"));

        var shareBtn = el("button", "case-modal-btn is-primary", "Share to chat");
        shareBtn.type = "button";
        shareBtn.disabled = true;
        var isFull = false;
        modal.foot.appendChild(el("span", "case-modal-note", "A snapshot is posted, it won't change if you later edit the doc."));
        modal.foot.appendChild(shareBtn);

        function checkedIds() {
            var ids = [];
            listWrap.querySelectorAll("input[type=checkbox]:checked").forEach(function (cb) {
                ids.push(cb.value);
            });
            return ids;
        }
        function updateShareBtn() {
            if (isFull) return;
            var n = checkedIds().length;
            shareBtn.disabled = n === 0;
            shareBtn.textContent = n ? "Share " + n + " block" + (n === 1 ? "" : "s") : "Share to chat";
        }

        fetch(DOC_IMPORT_ENDPOINT + "?docId=" + encodeURIComponent(doc.id), {
            method: "GET",
            credentials: "same-origin",
        })
            .then(function (r) {
                return r.json().catch(function () {
                    return null;
                });
            })
            .then(function (data) {
                listWrap.innerHTML = "";
                if (!data || !data.success) {
                    listWrap.appendChild(el("div", "case-modal-empty", (data && data.error) || "Could not load the document."));
                    return;
                }
                if (!data.blocks || !data.blocks.length) {
                    isFull = true;
                    toolbar.hidden = true;
                    listWrap.appendChild(el("div", "case-modal-empty", "This document will be shared in full."));
                    shareBtn.disabled = false;
                    shareBtn.textContent = "Share document";
                    return;
                }
                data.blocks.forEach(function (block) {
                    var label = el("label", "case-block-pick");
                    var cb = document.createElement("input");
                    cb.type = "checkbox";
                    cb.value = block.id;
                    cb.checked = true;
                    label.appendChild(cb);
                    var copy = el("span", "case-block-pick-copy");
                    copy.appendChild(el("span", "case-block-pick-type", block.type || "block"));
                    copy.appendChild(el("span", "case-block-pick-preview", block.preview || ""));
                    label.appendChild(copy);
                    listWrap.appendChild(label);
                });
                updateShareBtn();
            })
            .catch(function () {
                listWrap.innerHTML = "";
                listWrap.appendChild(el("div", "case-modal-empty", "Could not load the document."));
            });

        listWrap.addEventListener("change", updateShareBtn);
        selectAll.addEventListener("click", function () {
            listWrap.querySelectorAll("input[type=checkbox]").forEach(function (cb) {
                cb.checked = true;
            });
            updateShareBtn();
        });
        selectNone.addEventListener("click", function () {
            listWrap.querySelectorAll("input[type=checkbox]").forEach(function (cb) {
                cb.checked = false;
            });
            updateShareBtn();
        });
        shareBtn.addEventListener("click", function () {
            var ids = checkedIds();
            if (!isFull && !ids.length) return;
            shareBtn.disabled = true;
            shareBtn.textContent = "Sharing…";
            postJson(DOC_IMPORT_ENDPOINT, { docId: doc.id, blockIds: isFull ? [] : ids })
                .then(function (data) {
                    if (data && data.success) {
                        appendMessage(data, { force: true });
                        modal.close();
                    } else {
                        setStatus((data && data.error) || "Could not share the document.", true);
                        shareBtn.disabled = false;
                        updateShareBtn();
                    }
                })
                .catch(function () {
                    setStatus("Could not share the document.", true);
                    shareBtn.disabled = false;
                });
        });
    }

    function openConceptModal(scene) {
        if (!window.VinConceptPad) {
            setStatus("Conceptualizer is still loading, try again in a moment.", true);
            return;
        }
        var pad = null;
        var modal = openCaseModal({
            title: scene ? "Edit concept" : "Conceptualize",
            wide: true,
            onClose: function () {
                if (pad && pad.destroy) {
                    try {
                        pad.destroy();
                    } catch (e) {}
                }
            },
        });
        modal.modal.classList.add("case-modal--concept");
        var host = el("div", "case-concept-pad-host");
        modal.body.appendChild(host);
        pad = window.VinConceptPad.mount(host, { scene: scene || null });

        var cancelBtn = el("button", "case-modal-btn", "Cancel");
        cancelBtn.type = "button";
        var sendBtn = el("button", "case-modal-btn is-primary", "Send to chat");
        sendBtn.type = "button";
        modal.foot.appendChild(el("span", "case-modal-note", "Sketch UI ideas, layers, shapes, text, or trace an imported image."));
        modal.foot.appendChild(cancelBtn);
        modal.foot.appendChild(sendBtn);
        cancelBtn.addEventListener("click", modal.close);
        sendBtn.addEventListener("click", function () {
            if (!pad) return;
            sendBtn.disabled = true;
            cancelBtn.disabled = true;
            sendBtn.textContent = "Rendering…";
            pad
                .exportPngBlob(2)
                .then(function (blob) {
                    sendBtn.textContent = "Uploading…";
                    return uploadBlob(blob, "concept-" + new Date().getTime() + ".png");
                })
                .then(function (att) {
                    if (!att) throw new Error("upload failed");
                    sendBtn.textContent = "Sending…";
                    var dims = pad.getDimensions();
                    var noteText = (pad.getNote ? pad.getNote() : "").trim();
                    return postJson(ENDPOINT, {
                        content: noteText,
                        concept: {
                            storagePath: att.storagePath || null,
                            imageUrl: att.url || null,
                            title: noteText.slice(0, 120) || "Concept sketch",
                            width: dims.width,
                            height: dims.height,
                            scene: pad.getScene(),
                        },
                    });
                })
                .then(function (data) {
                    if (data && data.success) {
                        appendMessage(data, { force: true });
                        modal.close();
                    } else {
                        setStatus((data && data.error) || "Could not send concept.", true);
                        sendBtn.disabled = false;
                        cancelBtn.disabled = false;
                        sendBtn.textContent = "Send to chat";
                    }
                })
                .catch(function () {
                    setStatus("Could not send concept.", true);
                    sendBtn.disabled = false;
                    cancelBtn.disabled = false;
                    sendBtn.textContent = "Send to chat";
                });
        });
    }

    var insertMenu = form ? form.querySelector("[data-insert-menu]") : null;
    var insertToggle = form ? form.querySelector("[data-insert-toggle]") : null;
    var insertPop = form ? form.querySelector("[data-insert-pop]") : null;

    function closeInsertMenu() {
        if (insertPop) insertPop.hidden = true;
        if (insertToggle) insertToggle.setAttribute("aria-expanded", "false");
    }

    /* ---------- reactions ---------- */

    function closeReactionPicker() {
        if (state.reactionPicker) {
            state.reactionPicker.remove();
            state.reactionPicker = null;
        }
    }

    function toggleReaction(messageId, emoji) {
        if (!messageId || !emoji) return;
        postJson(REACTION_ENDPOINT, { messageId: messageId, emoji: emoji })
            .then(function (data) {
                if (data && data.success) {
                    updateReactions(data.messageId || messageId, data.reactions || []);
                } else {
                    setStatus((data && data.error) || "Could not update reaction.", true);
                }
            })
            .catch(function () {
                setStatus("Could not update reaction.", true);
            });
    }

    function openReactionPicker(trigger) {
        var messageId = trigger.getAttribute("data-message-id") || "";
        if (!messageId) return;
        closeReactionPicker();
        var picker = el("div", "case-reaction-picker");
        picker.setAttribute("role", "menu");
        picker.setAttribute("data-reaction-picker", "");
        DEFAULT_REACTIONS.forEach(function (emoji) {
            var btn = el("button", null, emoji);
            btn.type = "button";
            btn.setAttribute("data-picker-emoji", emoji);
            btn.setAttribute("aria-label", "React with " + emoji);
            picker.appendChild(btn);
        });
        picker.addEventListener("click", function (event) {
            var btn = event.target.closest ? event.target.closest("[data-picker-emoji]") : null;
            if (!btn) return;
            toggleReaction(messageId, btn.getAttribute("data-picker-emoji") || "");
            closeReactionPicker();
        });
        document.body.appendChild(picker);
        var rect = trigger.getBoundingClientRect();
        picker.style.left = Math.max(8, rect.left + window.scrollX - 70) + "px";
        picker.style.top = rect.bottom + window.scrollY + 8 + "px";
        state.reactionPicker = picker;
    }

    /* ---------- milestones ---------- */

    function milestoneActions(status) {
        var isClient = viewerRole === "CLIENT";
        var isDeveloper = viewerRole === "DEVELOPER";
        var isAdmin = viewerRole === "MIDDLEMAN";
        var out = [];
        if (status === "PENDING" && (isClient || isAdmin)) out.push(["FUNDED", "Fund escrow"]);
        if (status === "FUNDED" && (isDeveloper || isAdmin)) out.push(["SUBMITTED", "Mark submitted"]);
        if (status === "SUBMITTED" && (isDeveloper || isAdmin)) out.push(["IN_REVIEW", "Start client review"]);
        if (status === "IN_REVIEW" && (isClient || isAdmin)) out.push(["RELEASED", "Release escrow"]);
        if (status === "IN_REVIEW" && isAdmin) out.push(["SUBMITTED", "Return to dev"]);
        return out;
    }

    function amountLabel(milestone) {
        if (milestone.amountRobux) {
            return Number(milestone.amountRobux).toLocaleString("en-US") + " Robux";
        }
        if (milestone.amountUsd != null) {
            return "$" + Number(milestone.amountUsd).toLocaleString("en-US");
        }
        return "Amount TBD";
    }

    function renderMilestoneActions(container, status, milestoneId) {
        container.innerHTML = "";
        milestoneActions(status).forEach(function (action) {
            var btn = el("button", "deal-mini-btn", action[1]);
            btn.type = "button";
            btn.setAttribute("data-milestone-action", "");
            btn.setAttribute("data-milestone-id", milestoneId);
            btn.setAttribute("data-status", action[0]);
            container.appendChild(btn);
        });
    }

    function buildMilestone(milestone) {
        var article = el("article", "deal-milestone");
        article.setAttribute("data-milestone-id", milestone.id || "");

        var head = el("div", "deal-milestone-head");
        head.appendChild(el("span", "deal-milestone-index", String((milestone.orderIndex || 0) + 1)));
        var copy = el("div", "deal-milestone-copy");
        copy.appendChild(el("strong", null, milestone.title || "Milestone"));
        if (milestone.description) copy.appendChild(el("p", null, milestone.description));
        head.appendChild(copy);
        var status = milestone.status || "PENDING";
        var statusPill = el("span", "deal-milestone-status", milestone.statusLabel || STATUS_LABELS[status] || status);
        statusPill.setAttribute("data-status", status);
        statusPill.setAttribute("data-milestone-status", "");
        head.appendChild(statusPill);
        article.appendChild(head);

        var foot = el("div", "deal-milestone-foot");
        foot.appendChild(el("span", "deal-milestone-amount", amountLabel(milestone)));
        foot.appendChild(el("span", "deal-milestone-due", milestone.dueAt ? "Due " + formatDate(milestone.dueAt) : "No due date"));
        var actions = el("div", "deal-milestone-actions");
        actions.setAttribute("data-milestone-actions", "");
        renderMilestoneActions(actions, status, milestone.id || "");
        foot.appendChild(actions);
        article.appendChild(foot);
        return article;
    }

    function updateMilestoneCount(delta) {
        var count = root.querySelector('[data-tab="milestones"] i');
        if (!count) return;
        var current = parseInt(count.textContent || "0", 10);
        count.textContent = String((isNaN(current) ? 0 : current) + delta);
    }

    function submitMilestone(event) {
        event.preventDefault();
        var msForm = event.currentTarget;
        var title = msForm.querySelector("[data-ms-title]");
        var usd = msForm.querySelector("[data-ms-usd]");
        var robux = msForm.querySelector("[data-ms-robux]");
        var due = msForm.querySelector("[data-ms-due]");
        var cleanTitle = title && title.value ? title.value.trim() : "";
        if (!cleanTitle) {
            setStatus("A milestone title is required.", true);
            return;
        }
        var submit = msForm.querySelector('[type="submit"]');
        if (submit) submit.disabled = true;
        postJson(MILESTONE_ENDPOINT, {
            title: cleanTitle,
            amountUsd: usd && usd.value ? usd.value : null,
            amountRobux: robux && robux.value ? robux.value : null,
            dueAt: due && due.value ? due.value : null,
        })
            .then(function (data) {
                if (data && data.success && data.milestone) {
                    var stack = root.querySelector("[data-milestone-stack]");
                    if (stack) {
                        var empty = stack.querySelector(".deal-empty");
                        if (empty) empty.remove();
                        stack.appendChild(buildMilestone(data.milestone));
                    }
                    msForm.reset();
                    updateMilestoneCount(1);
                    setStatus("Milestone added.");
                    setActiveTab("milestones");
                } else {
                    setStatus((data && data.error) || "Could not add milestone.", true);
                }
            })
            .catch(function () {
                setStatus("Could not add milestone.", true);
            })
            .then(function () {
                if (submit) submit.disabled = false;
            });
    }

    function transitionMilestone(btn) {
        var milestoneId = btn.getAttribute("data-milestone-id") || "";
        var status = btn.getAttribute("data-status") || "";
        if (!milestoneId || !status) return;
        btn.disabled = true;
        postJson(MILESTONE_TRANSITION_ENDPOINT, { milestoneId: milestoneId, status: status })
            .then(function (data) {
                if (data && data.success && data.milestone) {
                    var card = root.querySelector('.deal-milestone[data-milestone-id="' + cssEscape(milestoneId) + '"]');
                    if (card) {
                        var pill = card.querySelector("[data-milestone-status]");
                        if (pill) {
                            pill.textContent =
                                data.milestone.statusLabel ||
                                STATUS_LABELS[data.milestone.status] ||
                                data.milestone.status;
                            pill.setAttribute("data-status", data.milestone.status);
                        }
                        var actions = card.querySelector("[data-milestone-actions]");
                        if (actions) renderMilestoneActions(actions, data.milestone.status, milestoneId);
                    }
                    setStatus("Milestone updated.");
                } else {
                    setStatus((data && data.error) || "Could not update milestone.", true);
                }
            })
            .catch(function () {
                setStatus("Could not update milestone.", true);
            })
            .then(function () {
                btn.disabled = false;
            });
    }

    /* ---------- tasks ---------- */

    function taskCounts() {
        var items = root.querySelectorAll("[data-task-id]");
        var checked = root.querySelectorAll(".deal-task-item.is-checked").length;
        return { checked: checked, total: items.length };
    }

    function updateTaskCounts() {
        var counts = taskCounts();
        var label = counts.checked + "/" + counts.total;
        var badge = root.querySelector("[data-task-count]");
        var summary = root.querySelector("[data-task-summary]");
        if (badge) badge.textContent = label;
        if (summary) summary.textContent = label + " checked";
    }

    function buildTask(task) {
        var label = el("label", "deal-task-item" + (task.checked ? " is-checked" : ""));
        label.setAttribute("data-task-id", task.id || "");
        var checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.setAttribute("data-task-check", task.id || "");
        checkbox.checked = !!task.checkedByMe;
        label.appendChild(checkbox);
        label.appendChild(el("span", "deal-task-box", "✓"));
        var copy = el("span", "deal-task-copy");
        copy.appendChild(el("strong", "deal-task-title", task.title || "Task"));
        var meta = el("small", "deal-task-meta");
        var assignees = Array.isArray(task.assignedToIds) ? task.assignedToIds : [];
        meta.appendChild(el("span", null, assignees.length ? "Assigned" : "Unassigned"));
        meta.appendChild(el("span", null, task.dueAt ? "Due " + formatDate(task.dueAt) : "Added by " + String(task.createdByRole || "developer").toLowerCase()));
        meta.appendChild(el("span", "deal-task-priority is-" + (task.priority || "normal"), task.priority || "normal"));
        if (task.checked) meta.appendChild(el("span", null, "Checked by " + (task.checkedByIds || []).length));
        copy.appendChild(meta);
        label.appendChild(copy);
        return label;
    }

    function renderTaskUpdate(task) {
        if (!task || !task.id) return;
        var existing = root.querySelector('.deal-task-item[data-task-id="' + cssEscape(task.id) + '"]');
        var next = buildTask(task);
        if (existing) existing.replaceWith(next);
        else {
            var list = root.querySelector("[data-task-list]");
            if (!list) return;
            var empty = list.querySelector(".deal-empty");
            if (empty) empty.remove();
            list.appendChild(next);
        }
        updateTaskCounts();
    }

    function submitTask(event) {
        event.preventDefault();
        var taskForm = event.currentTarget;
        var title = taskForm.querySelector("[data-task-title]");
        var assignee = taskForm.querySelector("[data-task-assignee]");
        var priority = taskForm.querySelector("[data-task-priority]");
        var due = taskForm.querySelector("[data-task-due]");
        var cleanTitle = title && title.value ? title.value.trim() : "";
        if (!cleanTitle) {
            setStatus("Task title is required.", true);
            return;
        }
        var submit = taskForm.querySelector('[type="submit"]');
        if (submit) submit.disabled = true;
        postJson(TASK_ENDPOINT, {
            title: cleanTitle,
            assignedToIds: assignee && assignee.value ? [assignee.value] : [],
            priority: priority && priority.value ? priority.value : "normal",
            dueAt: due && due.value ? due.value : null,
        })
            .then(function (data) {
                if (data && data.success && data.task) {
                    renderTaskUpdate(data.task);
                    taskForm.reset();
                    setStatus("Task added.");
                } else {
                    setStatus((data && data.error) || "Could not add task.", true);
                }
            })
            .catch(function () {
                setStatus("Could not add task.", true);
            })
            .then(function () {
                if (submit) submit.disabled = false;
            });
    }

    function submitPaymentRequest(event) {
        event.preventDefault();
        var paymentForm = event.currentTarget;
        var submit = paymentForm.querySelector('[type="submit"]');
        var action = paymentForm.getAttribute("action") || "";
        if (!action) return;
        var payload = {};
        Array.prototype.slice.call(paymentForm.elements || []).forEach(function (field) {
            if (!field.name || field.disabled) return;
            if (field.type === "checkbox") payload[field.name] = !!field.checked;
            else payload[field.name] = field.value;
        });
        if (submit) submit.disabled = true;
        setStatus("Posting payment request…");
        fetch(action, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify(payload),
        })
            .then(function (res) {
                return parseJson(res).then(function (data) {
                    if (!res.ok && data) data.error = data.error || "Payment request failed.";
                    return data;
                });
            })
            .then(function (data) {
                if (data && data.success) {
                    paymentForm.reset();
                    setStatus("Payment request posted.");
                    setActiveTab("chat");
                    refresh();
                } else {
                    setStatus((data && data.error) || "Payment request failed.", true);
                }
            })
            .catch(function () {
                setStatus("Payment request failed.", true);
            })
            .then(function () {
                if (submit) submit.disabled = false;
            });
    }

    function submitInvite(event) {
        event.preventDefault();
        var inviteForm = event.currentTarget;
        var submit = inviteForm.querySelector('[type="submit"]');
        var result = root.querySelector("[data-invite-result]");
        var payload = {};
        Array.prototype.slice.call(inviteForm.elements || []).forEach(function (field) {
            if (!field.name || field.disabled) return;
            payload[field.name] = field.value;
        });
        if (submit) submit.disabled = true;
        setStatus("Creating invite…");
        postJson(INVITE_ENDPOINT, payload)
            .then(function (data) {
                if (data && data.success) {
                    if (result) {
                        result.hidden = false;
                        result.textContent = data.inviteUrl || "Invite created.";
                    }
                    if (data.inviteUrl && navigator.clipboard && payload.mode === "link") {
                        navigator.clipboard.writeText(data.inviteUrl).catch(function () {});
                    }
                    inviteForm.reset();
                    setStatus(payload.mode === "dm" ? "Invite DM sent." : "Invite link created and copied.");
                    refresh();
                } else {
                    setStatus((data && data.error) || "Could not create invite.", true);
                }
            })
            .catch(function () {
                setStatus("Could not create invite.", true);
            })
            .then(function () {
                if (submit) submit.disabled = false;
            });
    }

    function toggleTask(inputEl) {
        var taskId = inputEl.getAttribute("data-task-check") || "";
        if (!taskId) return;
        inputEl.disabled = true;
        fetch(TASK_ENDPOINT, {
            method: "PATCH",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ taskId: taskId, checked: inputEl.checked }),
        })
            .then(function (res) {
                return parseJson(res);
            })
            .then(function (data) {
                if (data && data.success && data.task) {
                    renderTaskUpdate(data.task);
                } else {
                    inputEl.checked = !inputEl.checked;
                    setStatus((data && data.error) || "Could not update task.", true);
                }
            })
            .catch(function () {
                inputEl.checked = !inputEl.checked;
                setStatus("Could not update task.", true);
            })
            .then(function () {
                inputEl.disabled = false;
            });
    }

    /* ---------- quick actions and voice notes ---------- */

    function insertPrompt(text) {
        setActiveTab("chat");
        if (!input) return;
        input.value = text;
        updateCount();
        autoGrow();
        input.focus();
    }

    function handleQuickAction(btn) {
        var action = btn.getAttribute("data-quick") || "";
        closeInsertMenu();
        if (action === "share-doc") {
            openDocPicker();
            return;
        }
        if (action === "share-model") {
            if (modelInput) modelInput.click();
            return;
        }
        if (action === "conceptualize") {
            openConceptModal(null);
            return;
        }
        if (action === "attach-file") {
            if (fileInput) fileInput.click();
            return;
        }
        if (action === "request-changes") {
            insertPrompt("Requesting changes: ");
        } else if (action === "add-evidence") {
            setActiveTab("chat");
            if (fileInput) fileInput.click();
        } else if (action === "escalate") {
            window.VinDialog.prompt({
                title: "Escalate this deal",
                label: "Why should this deal be escalated?",
                multiline: true
            }).then(function (reason) {
                if (!reason) return;
                postJson(btn.getAttribute("data-dispute-url") || "", { reason: reason })
                    .then(function (data) {
                        if (data && data.success) {
                            setStatus(data.ticketId ? "Dispute opened: " + data.ticketId : "Dispute opened.");
                            refresh();
                        } else {
                            setStatus((data && data.error) || "Could not escalate this deal.", true);
                        }
                    })
                    .catch(function () {
                        setStatus("Could not escalate this deal.", true);
                    });
            });
        } else if (action === "close-case") {
            // Two-step confirm: first click arms the button and explains the
            // outcome, second click within 6s executes. Released payment means
            // COMPLETED; otherwise closing cancels the case.
            var released = btn.getAttribute("data-payment-released") === "true";
            if (btn.getAttribute("data-armed") !== "true") {
                btn.setAttribute("data-armed", "true");
                btn.__closeLabel = btn.textContent;
                btn.textContent = released ? "Confirm close" : "Confirm cancel";
                // Consequence first, then the exact control to press. Naming the
                // control beats "click again" for anyone not using a mouse.
                setStatus(
                    released
                        ? "Payment has been released. Closing marks this deal completed. Select Confirm close to continue."
                        : "Payment has not been released. Closing cancels this deal. Select Confirm cancel to continue.",
                    !released
                );
                window.setTimeout(function () {
                    if (btn.getAttribute("data-armed") === "true") {
                        btn.removeAttribute("data-armed");
                        btn.textContent = btn.__closeLabel || "Close deal";
                        setStatus("");
                    }
                }, 6000);
                return;
            }
            btn.removeAttribute("data-armed");
            btn.disabled = true;
            setStatus("Closing deal…");
            postJson(btn.getAttribute("data-status-url") || "", {
                status: released ? "COMPLETED" : "CANCELLED",
            })
                .then(function (data) {
                    if (data && data.success) {
                        setStatus(released ? "Deal marked completed." : "Deal cancelled.");
                        window.setTimeout(function () {
                            window.location.reload();
                        }, 700);
                    } else {
                        btn.disabled = false;
                        btn.textContent = btn.__closeLabel || "Close deal";
                        setStatus((data && data.error) || "Could not close this deal.", true);
                    }
                })
                .catch(function () {
                    btn.disabled = false;
                    btn.textContent = btn.__closeLabel || "Close deal";
                    setStatus("Could not close this deal.", true);
                });
        }
    }

    /* ---------- voice notes, hold to record (WhatsApp-style) ----------
       Release to auto-send - slide up to review before sending - slide left
       to cancel. The recording bar is centered above the composer. */

    function uploadAttachment(file) {
        var headers = { "X-Middleman-Filename": encodeURIComponent(file.name) };
        if (file.type) headers["Content-Type"] = file.type;
        return fetch(ATTACH_ENDPOINT + "?filename=" + encodeURIComponent(file.name), {
            method: "POST",
            credentials: "same-origin",
            headers: headers,
            body: file,
        })
            .then(function (res) {
                return res.json().catch(function () {
                    return {
                        success: false,
                        error: res.ok ? "Upload response could not be read." : "Upload failed.",
                    };
                }).then(function (data) {
                    if (res.ok && data && data.success && data.attachment) {
                        return data.attachment;
                    }
                    throw new Error((data && data.error) || "Upload failed.");
                });
            });
    }

    function sendVoiceNote(file) {
        if (!canPost || !file) return;
        state.uploading += 1;
        updateSendState();
        setStatus("Sending voice note…");
        uploadAttachment(file)
            .then(function (att) {
                return postJson(ENDPOINT, { content: "", attachments: [att] }).then(function (data) {
                    if (data && data.success) {
                        appendMessage(data, { force: true });
                        setStatus("");
                    } else {
                        setStatus((data && data.error) || "Voice note could not be sent.", true);
                    }
                });
            })
            .catch(function (error) {
                setStatus(
                    (error && error.message) || "Voice note could not be sent.",
                    true
                );
            })
            .then(function () {
                state.uploading = Math.max(0, state.uploading - 1);
                updateSendState();
            });
    }

    function resolveRecorderOptions() {
        if (!window.MediaRecorder || typeof window.MediaRecorder.isTypeSupported !== "function") {
            return {};
        }
        var candidates = [
            "audio/webm;codecs=opus",
            "audio/webm",
            "audio/ogg;codecs=opus",
            "audio/mp4",
        ];
        for (var i = 0; i < candidates.length; i++) {
            if (window.MediaRecorder.isTypeSupported(candidates[i])) {
                return { mimeType: candidates[i] };
            }
        }
        return {};
    }

    function extensionForAudioType(mimeType) {
        var type = String(mimeType || "").toLowerCase();
        if (type.indexOf("ogg") >= 0) return "ogg";
        if (type.indexOf("mp4") >= 0) return "m4a";
        if (type.indexOf("mpeg") >= 0) return "mp3";
        if (type.indexOf("wav") >= 0) return "wav";
        return "webm";
    }

    function ensureVoiceBar() {
        if (state.voiceBar) return state.voiceBar;
        var bar = el("div", "deal-voice-bar");
        bar.hidden = true;
        var rec = el("div", "deal-voice-rec");
        rec.appendChild(el("span", "deal-voice-dot"));
        var time = el("span", "deal-voice-time", "0:00");
        var hint = el("span", "deal-voice-hint", "Release to send - pull up to review - slide left to cancel");
        rec.appendChild(time);
        rec.appendChild(hint);
        bar.appendChild(rec);
        var review = el("div", "deal-voice-review");
        review.hidden = true;
        var del = el("button", "deal-voice-del", "Delete");
        del.type = "button";
        var audio = document.createElement("audio");
        audio.controls = true;
        var sendNote = el("button", "apply-button deal-voice-send", "Send note");
        sendNote.type = "button";
        review.appendChild(del);
        review.appendChild(audio);
        review.appendChild(sendNote);
        bar.appendChild(review);
        form.insertBefore(bar, form.firstChild);
        state.voiceBar = bar;
        state.voiceEls = { rec: rec, time: time, hint: hint, review: review, del: del, audio: audio };
        del.addEventListener("click", discardVoiceReview);
        sendNote.addEventListener("click", confirmVoiceReview);
        return bar;
    }

    function setVoiceTime() {
        if (!state.voiceEls) return;
        var secs = Math.floor((Date.now() - state.voiceStartTime) / 1000);
        var s = secs % 60;
        state.voiceEls.time.textContent = Math.floor(secs / 60) + ":" + (s < 10 ? "0" + s : s);
    }

    function hideVoiceBar() {
        if (state.voiceTimer) {
            window.clearInterval(state.voiceTimer);
            state.voiceTimer = null;
        }
        if (state.voiceBar) {
            state.voiceBar.hidden = true;
            state.voiceBar.classList.remove("is-recording", "is-review", "will-review", "will-cancel");
        }
        if (state.voiceReviewUrl) {
            try {
                window.URL.revokeObjectURL(state.voiceReviewUrl);
            } catch (e) {}
            state.voiceReviewUrl = null;
        }
        state.voiceReviewFile = null;
    }

    function startVoiceRecording(event) {
        if (!canPost) return;
        if (state.recorder && state.recorder.state === "recording") return;
        if (!navigator.mediaDevices || !window.MediaRecorder) {
            setStatus("Voice recording is not available in this browser.", true);
            return;
        }
        event.preventDefault();
        if (voiceBtn.setPointerCapture && event.pointerId != null) {
            try {
                voiceBtn.setPointerCapture(event.pointerId);
            } catch (e) {}
        }
        state.voiceMode = "send";
        state.voicePendingStop = false;
        state.voiceStartY = event.clientY || 0;
        state.voiceStartX = event.clientX || 0;
        state.voiceStartTime = Date.now();
        navigator.mediaDevices
            .getUserMedia({ audio: true })
            .then(function (stream) {
                state.voiceChunks = [];
                state.voiceStream = stream;
                state.recorder = new MediaRecorder(stream, resolveRecorderOptions());
                state.recorder.addEventListener("dataavailable", function (ev) {
                    if (ev.data && ev.data.size) state.voiceChunks.push(ev.data);
                });
                state.recorder.addEventListener("stop", onVoiceStop);
                if (voiceBtn) voiceBtn.classList.add("is-recording");
                ensureVoiceBar();
                state.voiceBar.hidden = false;
                state.voiceBar.classList.add("is-recording");
                state.voiceBar.classList.remove("is-review", "will-review", "will-cancel");
                state.voiceEls.rec.hidden = false;
                state.voiceEls.review.hidden = true;
                state.voiceEls.hint.textContent = "Release to send - pull up to review - slide left to cancel";
                setVoiceTime();
                state.voiceTimer = window.setInterval(setVoiceTime, 500);
                state.recorder.start();
                if (state.voicePendingStop) {
                    state.voicePendingStop = false;
                    stopVoiceRecording();
                }
            })
            .catch(function () {
                setStatus("Microphone permission was denied.", true);
                hideVoiceBar();
            });
    }

    function updateVoiceGesture(event) {
        if (!state.recorder || state.recorder.state !== "recording" || !state.voiceEls) return;
        var dy = state.voiceStartY - (event.clientY || 0);
        var dx = (event.clientX || 0) - state.voiceStartX;
        var bar = state.voiceBar;
        if (dx < -80) {
            state.voiceMode = "cancel";
            bar.classList.add("will-cancel");
            bar.classList.remove("will-review");
            state.voiceEls.hint.textContent = "Release to cancel";
        } else if (dy > 50) {
            state.voiceMode = "review";
            bar.classList.add("will-review");
            bar.classList.remove("will-cancel");
            state.voiceEls.hint.textContent = "Release to review before sending";
        } else {
            state.voiceMode = "send";
            bar.classList.remove("will-review", "will-cancel");
            state.voiceEls.hint.textContent = "Release to send - pull up to review - slide left to cancel";
        }
    }

    function stopVoiceRecording() {
        if (state.recorder && state.recorder.state === "recording") {
            state.recorder.stop();
        } else {
            state.voicePendingStop = true;
        }
    }

    function onVoiceStop() {
        if (state.voiceStream) {
            state.voiceStream.getTracks().forEach(function (t) {
                t.stop();
            });
            state.voiceStream = null;
        }
        if (voiceBtn) voiceBtn.classList.remove("is-recording");
        if (state.voiceTimer) {
            window.clearInterval(state.voiceTimer);
            state.voiceTimer = null;
        }
        var mimeType = (state.recorder && state.recorder.mimeType) || "audio/webm";
        var blob = new Blob(state.voiceChunks || [], { type: mimeType });
        var tooShort = Date.now() - state.voiceStartTime < 600;
        if (state.voiceMode === "cancel" || !blob.size || tooShort) {
            hideVoiceBar();
            if (tooShort && state.voiceMode !== "cancel") setStatus("Hold the mic to record.", false);
            return;
        }
        var fileName = "voice-note-" + Date.now() + "." + extensionForAudioType(mimeType);
        var file = typeof File === "function" ? new File([blob], fileName, { type: mimeType }) : blob;
        if (!file.name) file.name = fileName;
        if (state.voiceMode === "review") {
            ensureVoiceBar();
            state.voiceReviewFile = file;
            state.voiceBar.hidden = false;
            state.voiceBar.classList.remove("is-recording", "will-review", "will-cancel");
            state.voiceBar.classList.add("is-review");
            state.voiceEls.rec.hidden = true;
            state.voiceEls.review.hidden = false;
            if (state.voiceReviewUrl) {
                try {
                    window.URL.revokeObjectURL(state.voiceReviewUrl);
                } catch (e) {}
            }
            state.voiceReviewUrl = window.URL.createObjectURL(blob);
            state.voiceEls.audio.src = state.voiceReviewUrl;
            setStatus("Review your note, then send.");
        } else {
            hideVoiceBar();
            sendVoiceNote(file);
        }
    }

    function confirmVoiceReview() {
        var file = state.voiceReviewFile;
        hideVoiceBar();
        if (file) sendVoiceNote(file);
    }

    function discardVoiceReview() {
        hideVoiceBar();
        setStatus("");
    }

    /* ---------- refresh on focus ---------- */

    function refresh() {
        if (state.refreshing) return;
        state.refreshing = true;
        var url = ENDPOINT + (state.since ? "?since=" + encodeURIComponent(state.since) : "");
        fetch(url, { method: "GET", credentials: "same-origin" })
            .then(function (res) {
                return res.json().catch(function () {
                    return null;
                });
            })
            .then(function (data) {
                if (data && data.success && data.messages && data.messages.length) {
                    var stick = nearBottom();
                    data.messages.forEach(function (msg) {
                        if (appendMessage(msg, { force: false })) {
                            announceIncomingMessage(msg);
                        }
                    });
                    if (stick) scrollToBottom();
                }
            })
            .catch(function () {})
            .then(function () {
                state.refreshing = false;
            });
    }

    /* ---------- wiring ---------- */

    indexExisting();
    decorateFeed();
    initLayoutPrefs();

    if (!canPost) {
        form.classList.add("is-disabled");
        if (input) input.disabled = true;
        if (fileInput) fileInput.disabled = true;
        if (sendBtn) sendBtn.disabled = true;
        setStatus("You can view this deal but cannot post here.");
    }

    feed.addEventListener("click", function (event) {
        var react = event.target.closest ? event.target.closest("[data-react-trigger]") : null;
        if (react) {
            openReactionPicker(react);
            return;
        }
        var reaction = event.target.closest ? event.target.closest("[data-reaction-toggle]") : null;
        if (reaction) {
            toggleReaction(
                reaction.getAttribute("data-message-id"),
                reaction.getAttribute("data-emoji")
            );
            return;
        }
        var trigger = event.target.closest ? event.target.closest("[data-reply-trigger]") : null;
        if (trigger) {
            setReply(
                trigger.getAttribute("data-reply-id"),
                trigger.getAttribute("data-reply-name"),
                trigger.getAttribute("data-reply-excerpt")
            );
        }
    });

    root.addEventListener("keydown", onTabKeydown);

    root.addEventListener("click", function (event) {
        var tab = event.target.closest ? event.target.closest("[data-tab]") : null;
        if (tab) {
            setActiveTab(tab.getAttribute("data-tab"));
            return;
        }
        var focusTarget = event.target.closest ? event.target.closest("[data-tab-focus]") : null;
        if (focusTarget) {
            setActiveTab("chat");
            return;
        }
        var quick = event.target.closest ? event.target.closest("[data-quick]") : null;
        if (quick) {
            handleQuickAction(quick);
            return;
        }
        var pinnedDismiss = event.target.closest ? event.target.closest("[data-dismiss-pinned]") : null;
        if (pinnedDismiss) {
            var pinned = root.querySelector(".deal-pinned");
            if (pinned) pinned.hidden = true;
            try {
                window.localStorage.setItem("vd.case." + caseId + ".pinned", "dismissed");
            } catch (e) {}
            return;
        }
        var overviewToggle = event.target.closest ? event.target.closest("[data-toggle-overview]") : null;
        if (overviewToggle) {
            setOverviewCollapsed(!root.classList.contains("is-overview-collapsed"));
            return;
        }
        var cardToggle = event.target.closest ? event.target.closest("[data-card-toggle]") : null;
        if (cardToggle) {
            var card = cardToggle.closest("[data-collapsible-card]");
            if (card) {
                card.classList.toggle("is-collapsed");
                cardToggle.textContent = card.classList.contains("is-collapsed") ? "+" : "−";
            }
            return;
        }
        var milestoneAction = event.target.closest
            ? event.target.closest("[data-milestone-action]")
            : null;
        if (milestoneAction) {
            transitionMilestone(milestoneAction);
        }
    });

    var milestoneForm = root.querySelector("[data-milestone-form]");
    if (milestoneForm) {
        milestoneForm.addEventListener("submit", submitMilestone);
    }

    var taskForm = root.querySelector("[data-task-form]");
    if (taskForm) {
        taskForm.addEventListener("submit", submitTask);
    }

    root.querySelectorAll("[data-payment-request-form]").forEach(function (paymentForm) {
        paymentForm.addEventListener("submit", submitPaymentRequest);
    });

    var inviteForm = root.querySelector("[data-invite-form]");
    if (inviteForm) {
        inviteForm.addEventListener("submit", submitInvite);
    }

    root.addEventListener("change", function (event) {
        var task = event.target.closest ? event.target.closest("[data-task-check]") : null;
        if (task) toggleTask(task);
    });

    if (replyCancel) {
        replyCancel.addEventListener("click", clearReply);
    }

    if (attachmentList) {
        attachmentList.addEventListener("click", function (event) {
            var btn = event.target.closest ? event.target.closest("[data-remove-attachment]") : null;
            if (!btn) return;
            var index = parseInt(btn.getAttribute("data-remove-attachment"), 10);
            if (!isNaN(index)) {
                state.pending.splice(index, 1);
                renderPending();
            }
        });
    }

    if (fileInput) {
        fileInput.addEventListener("change", function () {
            uploadFiles(fileInput.files);
            fileInput.value = "";
        });
    }

    if (insertToggle && insertPop) {
        insertToggle.addEventListener("click", function (event) {
            event.stopPropagation();
            var willOpen = insertPop.hidden;
            insertPop.hidden = !willOpen;
            insertToggle.setAttribute("aria-expanded", willOpen ? "true" : "false");
        });
        document.addEventListener("click", function (event) {
            if (!insertMenu || insertPop.hidden) return;
            if (insertMenu.contains(event.target)) return;
            closeInsertMenu();
        });
    }

    // "Edit / iterate" on a concept block reopens the pad seeded from the sibling scene island.
    root.addEventListener("click", function (event) {
        var editBtn = event.target.closest ? event.target.closest("[data-concept-edit]") : null;
        if (!editBtn) return;
        var block = editBtn.closest("[data-concept]");
        var sceneEl = block ? block.querySelector("[data-concept-scene]") : null;
        var scene = null;
        if (sceneEl) {
            try {
                scene = JSON.parse(sceneEl.textContent);
            } catch (e) {
                scene = null;
            }
        }
        openConceptModal(scene);
    });

    // Drag-and-drop files onto the chat panel, and paste images into the composer.
    var chatPanel = root.querySelector('[data-tab-panel="chat"]');
    if (chatPanel && canPost) {
        var dropDepth = 0;
        chatPanel.addEventListener("dragenter", function (event) {
            if (event.dataTransfer && Array.prototype.indexOf.call(event.dataTransfer.types || [], "Files") !== -1) {
                event.preventDefault();
                dropDepth += 1;
                chatPanel.classList.add("is-drop-active");
            }
        });
        chatPanel.addEventListener("dragover", function (event) {
            if (event.dataTransfer && Array.prototype.indexOf.call(event.dataTransfer.types || [], "Files") !== -1) {
                event.preventDefault();
            }
        });
        chatPanel.addEventListener("dragleave", function () {
            dropDepth = Math.max(0, dropDepth - 1);
            if (dropDepth === 0) chatPanel.classList.remove("is-drop-active");
        });
        chatPanel.addEventListener("drop", function (event) {
            if (!event.dataTransfer || !event.dataTransfer.files || !event.dataTransfer.files.length) return;
            event.preventDefault();
            dropDepth = 0;
            chatPanel.classList.remove("is-drop-active");
            uploadFiles(event.dataTransfer.files);
        });
    }

    if (input && canPost) {
        input.addEventListener("paste", function (event) {
            var items = event.clipboardData && event.clipboardData.items;
            if (!items) return;
            var files = [];
            for (var i = 0; i < items.length; i++) {
                if (items[i].kind === "file") {
                    var f = items[i].getAsFile();
                    if (f) files.push(f);
                }
            }
            if (files.length) {
                event.preventDefault();
                uploadFiles(files);
            }
        });
    }

    if (voiceBtn) {
        voiceBtn.addEventListener("pointerdown", startVoiceRecording);
        voiceBtn.addEventListener("pointermove", updateVoiceGesture);
        voiceBtn.addEventListener("pointerup", function (event) {
            event.preventDefault();
            stopVoiceRecording();
        });
        voiceBtn.addEventListener("pointercancel", function () {
            state.voiceMode = "cancel";
            stopVoiceRecording();
        });
        voiceBtn.addEventListener("keydown", function (event) {
            if (event.key !== " " && event.key !== "Enter") return;
            event.preventDefault();
            if (state.recorder && state.recorder.state === "recording") {
                stopVoiceRecording();
            } else {
                startVoiceRecording({
                    preventDefault: function () {},
                    clientX: 0,
                    clientY: 0,
                });
            }
        });
    }

    if (input) {
        input.addEventListener("input", function () {
            updateCount();
            autoGrow();
        });
        input.addEventListener("keydown", function (event) {
            if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                send();
            }
        });
    }

    form.addEventListener("submit", function (event) {
        event.preventDefault();
        send();
    });

    document.addEventListener("click", function (event) {
        if (!state.reactionPicker) return;
        var clickedPicker = event.target.closest && event.target.closest("[data-reaction-picker]");
        var clickedTrigger = event.target.closest && event.target.closest("[data-react-trigger]");
        if (!clickedPicker && !clickedTrigger) closeReactionPicker();
    });

    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape") closeReactionPicker();
    });

    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible") refresh();
    });
    window.setInterval(function () {
        if (document.visibilityState === "visible") refresh();
    }, 10000);

    updateCount();
    autoGrow();
    updateSendState();
    scrollToBottom();
})();
