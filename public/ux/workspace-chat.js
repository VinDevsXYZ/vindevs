/* VinDevs Developer OS, workspace chat (rich).
 *
 * A workspace IS a MiddlemanCase, so this reuses the SAME message API the deal
 * room uses (GET/POST /api/middleman/case/:id/message). That endpoint already
 * serializes rich blocks (attachments / 3D model review + pins / concept
 * sketches), this controller renders them and lets you post them too, so the
 * workspace inbox has full parity with the deal room. The heavy engines are the
 * shared globals VinConceptPad (concept-pad.js) and VinCase3D (case-3d.js).
 *
 * Message rows are the SAME `.case-message` structure the deal room renders
 * (avatar gutter, meta line, text, blocks) rather than a second bubble design:
 * one conversation, one visual language, and day separators + author grouping
 * come free from the shared stylesheet.
 *
 * No SSE: initial load + 8s visible-tab poll + focus refresh. All user text is
 * inserted with textContent / text nodes (never innerHTML), so rendering is
 * XSS-safe by construction. */
(function () {
    "use strict";

    var pane = document.querySelector("[data-chat]");
    if (!pane) return;

    var endpoint = pane.getAttribute("data-endpoint");
    var caseId = pane.getAttribute("data-case-id");
    var viewerId = pane.getAttribute("data-viewer-id");
    var viewerName = pane.getAttribute("data-viewer-name") || "";
    var canPost = pane.getAttribute("data-can-post") !== "0";
    // Server-supplied reason this deal is closed to posting ("This offer is
    // closed."). A specific reason beats a generic permission line.
    var postBlockReason = pane.getAttribute("data-post-block-reason") || "";
    var logEl = pane.querySelector("[data-chat-log]");
    var form = pane.querySelector("[data-chat-form]");
    var input = pane.querySelector("[data-chat-input]");
    var sendBtn = pane.querySelector("[data-chat-send]");
    var attachList = pane.querySelector("[data-attach-list]");
    var statusEl = pane.querySelector("[data-chat-status]");
    var csrfToken = (document.querySelector('meta[name="csrf-token"]') || {}).content || "";

    var MODEL_PINS_ENDPOINT = "/api/middleman/case/" + encodeURIComponent(caseId || "") + "/model-pins";
    var ATTACH_ENDPOINT = "/api/middleman/case/" + encodeURIComponent(caseId || "") + "/message-attachment";

    var POLL_INTERVAL_MS = 8000;
    var GROUP_WINDOW_MS = 5 * 60 * 1000; // matches the deal room's grouping window
    var STICK_THRESHOLD_PX = 96;
    var MAX_ATTACHMENTS = 8;
    var COMPOSER_MAX_HEIGHT_PX = 140;

    var cursor = null;
    var seen = {};
    var pending = []; // { url, storagePath, name, size, kind, contentType }
    var uploading = 0;
    var sending = false;

    /* ---------- tiny DOM helper (textContent only) ---------- */
    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }
    function svgIcon(paths) {
        var ns = "http://www.w3.org/2000/svg";
        var s = document.createElementNS(ns, "svg");
        s.setAttribute("viewBox", "0 0 24 24");
        s.setAttribute("fill", "none");
        s.setAttribute("aria-hidden", "true");
        for (var i = 0; i < paths.length; i++) {
            var p = document.createElementNS(ns, "path");
            p.setAttribute("d", paths[i]);
            p.setAttribute("stroke", "currentColor");
            p.setAttribute("stroke-width", "1.8");
            p.setAttribute("stroke-linecap", "round");
            p.setAttribute("stroke-linejoin", "round");
            s.appendChild(p);
        }
        return s;
    }
    function initials(s) {
        return (s || "?").split(/\s+/).map(function (p) { return p[0]; }).join("").slice(0, 2).toUpperCase();
    }
    function fmtTime(iso) {
        var t = new Date(iso).getTime();
        if (!isFinite(t)) return "";
        return new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    }
    function fmtBytes(size) {
        var n = Number(size);
        if (!isFinite(n) || n <= 0) return "";
        if (n < 1024) return n + " B";
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
        return (n / (1024 * 1024)).toFixed(1) + " MB";
    }
    function roleLabel(r) {
        return r === "DEVELOPER" ? "Developer" : r === "CLIENT" ? "Client" : "Dispute staff";
    }
    function fileExt(name) {
        var m = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
        return m ? m[1] : "";
    }
    function readCsrf() {
        return csrfToken || (document.querySelector('meta[name="csrf-token"]') || {}).content || "";
    }

    var URL_RE = /(https?:\/\/[^\s<]+)/g;
    function appendText(node, text) {
        var parts = String(text).split(URL_RE);
        for (var i = 0; i < parts.length; i++) {
            var seg = parts[i];
            if (!seg) continue;
            if (URL_RE.test(seg) && /^https?:\/\//.test(seg)) {
                var a = el("a", "wchat-link", seg);
                a.href = seg;
                a.target = "_blank";
                a.rel = "noopener noreferrer";
                node.appendChild(a);
            } else {
                node.appendChild(document.createTextNode(seg));
            }
            URL_RE.lastIndex = 0;
        }
    }

    /* ---------- block builders (share case-blocks.css) ---------- */
    var IMAGE_EXT = { png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1, avif: 1, svg: 1, bmp: 1 };
    function buildAttachments(list) {
        if (!list || !list.length) return null;
        var wrap = el("div", "wchat-atts");
        for (var i = 0; i < list.length; i++) {
            (function (att) {
                if (!att || !att.url) return;
                var ext = fileExt(att.name || att.fileName || att.url);
                if (IMAGE_EXT[ext]) {
                    var a = el("a", "wchat-att wchat-att--img");
                    a.href = att.url;
                    a.target = "_blank";
                    a.rel = "noopener";
                    var img = el("img");
                    img.src = att.url;
                    img.alt = att.name || "";
                    img.loading = "lazy";
                    a.appendChild(img);
                    wrap.appendChild(a);
                } else {
                    var f = el("a", "wchat-att wchat-att--file");
                    f.href = att.url;
                    f.target = "_blank";
                    f.rel = "noopener";
                    if (att.name) f.setAttribute("download", att.name);
                    f.appendChild(svgIcon(["M14 3v5h5", "M7 3h8l5 5v11a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"]));
                    var meta = el("span", "wchat-att-meta");
                    meta.appendChild(el("span", "wchat-att-name", att.name || "File"));
                    var sz = fmtBytes(att.size || att.fileSize);
                    if (sz) meta.appendChild(el("span", "wchat-att-size", sz));
                    f.appendChild(meta);
                    wrap.appendChild(f);
                }
            })(list[i]);
        }
        return wrap.children.length ? wrap : null;
    }

    /* Block header icons: the same Streamline shapes the deal room and the
     * server render, never emoji, emoji ignore currentColor and vary per OS. */
    var BLOCK_ICONS = {
        cube:
            '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20.6 7.9v8.2a1.8 1.8 0 0 1-.9 1.6l-6.8 3.9a1.8 1.8 0 0 1-1.8 0l-6.8-3.9a1.8 1.8 0 0 1-.9-1.6V7.9a1.8 1.8 0 0 1 .9-1.6l6.8-3.9a1.8 1.8 0 0 1 1.8 0l6.8 3.9a1.8 1.8 0 0 1 .9 1.6Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="m3.6 6.9 8.4 4.8 8.4-4.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 21.4v-9.7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        palette:
            '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21.2a9.2 9.2 0 1 1 9.2-9.2c0 1.7-1.4 2.6-3.1 2.6h-1.8a2.6 2.6 0 0 0-1.8 4.4 1.7 1.7 0 0 1-1.2 2.2 9.6 9.6 0 0 1-1.3 0Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7.6" cy="12" r="1.15" fill="currentColor"/><circle cx="9.9" cy="7.9" r="1.15" fill="currentColor"/><circle cx="14.4" cy="7.4" r="1.15" fill="currentColor"/></svg>',
    };
    function blockIcon(className, key) {
        var node = el("span", className);
        node.setAttribute("aria-hidden", "true");
        node.innerHTML = BLOCK_ICONS[key];
        return node;
    }

    function buildModelReview(review, messageId) {
        if (!review || !review.attachmentUrl) return null;
        var pins = review.pins || [];
        var open = 0;
        for (var i = 0; i < pins.length; i++) if (pins[i] && pins[i].status === "issue") open++;
        var pinLabel = pins.length
            ? " - " + pins.length + " pin" + (pins.length === 1 ? "" : "s") + (open ? ", " + open + " open" : "")
            : "";
        var root = el("div", "case-model-review");
        root.setAttribute("data-model-review", "");
        var head = el("div", "case-model-review-head");
        head.appendChild(blockIcon("case-model-review-icon", "cube"));
        var titles = el("span", "case-model-review-titles");
        titles.appendChild(el("strong", null, "3D model review"));
        titles.appendChild(el("span", "case-model-review-sub", (review.fileName || "3D model") + pinLabel));
        head.appendChild(titles);
        root.appendChild(head);
        root.appendChild(el("div", "case-3d-stage"));
        root.querySelector(".case-3d-stage").setAttribute("data-3d-stage", "");
        var island = document.createElement("script");
        island.type = "application/json";
        island.setAttribute("data-model-state", "");
        island.textContent = JSON.stringify({
            messageId: messageId || "",
            caseId: caseId,
            modelUrl: review.attachmentUrl,
            format: (review.format || "glb"),
            fileName: review.fileName || "model",
            fileSize: review.fileSize || 0,
            posterUrl: review.posterUrl || null,
            canAnnotate: canPost,
            viewerId: viewerId,
            viewerName: viewerName,
            pins: pins,
            endpoint: MODEL_PINS_ENDPOINT,
            csrfToken: readCsrf(),
        });
        root.appendChild(island);
        return root;
    }

    function buildConcept(concept) {
        if (!concept || !concept.imageUrl) return null;
        var root = el("div", "case-concept");
        var head = el("div", "case-concept-head");
        head.appendChild(blockIcon("case-concept-icon", "palette"));
        var titles = el("span", "case-concept-titles");
        titles.appendChild(el("strong", null, concept.title || "Concept sketch"));
        titles.appendChild(el("span", "case-concept-sub", concept.scene != null ? "Concept - editable" : "Concept"));
        head.appendChild(titles);
        if (concept.scene != null && canPost) {
            var edit = el("button", "case-concept-edit", "Edit / iterate");
            edit.type = "button";
            edit.setAttribute("data-concept-edit", "");
            head.appendChild(edit);
        }
        root.appendChild(head);
        var media = el("div", "case-concept-media");
        var a = el("a");
        a.href = concept.imageUrl;
        a.target = "_blank";
        a.rel = "noopener";
        var img = el("img");
        img.src = concept.imageUrl;
        img.alt = concept.title || "Concept sketch";
        img.loading = "lazy";
        a.appendChild(img);
        media.appendChild(a);
        root.appendChild(media);
        if (concept.scene != null) {
            var sceneIsland = document.createElement("script");
            sceneIsland.type = "application/json";
            sceneIsland.setAttribute("data-concept-scene", "");
            sceneIsland.textContent = JSON.stringify(concept.scene);
            root.appendChild(sceneIsland);
        }
        return root;
    }

    /* ---------- message row ----------
     * Structure is identical to the deal room's `.case-message` so both surfaces
     * inherit the same typography, day separators and author grouping. */
    function renderMessage(m) {
        if (!m || !m.id || seen[m.id]) return null;
        seen[m.id] = true;
        var mine = m.authorId && m.authorId === viewerId;
        var text = m.text || m.content || "";
        var hasText = text && String(text).trim().length;

        var attachments = buildAttachments(m.attachments);
        var modelReview = buildModelReview(m.modelReview, m.id);
        var concept = buildConcept(m.concept);
        var hasMedia = !!(attachments || modelReview || concept);

        var row = el("article", "case-message" + (mine ? " case-message-self" : ""));
        row.setAttribute("data-message-id", m.id);
        row.setAttribute("data-author-id", m.authorId || "");
        row.setAttribute("data-created-at", m.createdAt || "");

        var av = el("span", "case-message-avatar");
        if (m.authorAvatarUrl) {
            var aimg = el("img");
            aimg.src = m.authorAvatarUrl;
            aimg.alt = "";
            aimg.loading = "lazy";
            av.appendChild(aimg);
        } else {
            av.appendChild(el("span", null, initials(m.authorName)));
        }
        row.appendChild(av);

        var body = el("div", "case-message-body");
        var meta = el("div", "case-message-meta");
        var metaMain = el("span", "case-message-meta-main", m.authorName || roleLabel(m.authorRole));
        if (m.authorRole) metaMain.appendChild(el("span", "case-message-role-badge", roleLabel(m.authorRole)));
        meta.appendChild(metaMain);
        meta.appendChild(el("span", "case-message-time", fmtTime(m.createdAt)));
        body.appendChild(meta);

        if (m.replyTo && (m.replyTo.text || m.replyTo.authorName)) {
            var q = el("div", "case-message-reply");
            q.appendChild(el("strong", null, m.replyTo.authorName || "Reply"));
            if (m.replyTo.text) q.appendChild(el("span", null, String(m.replyTo.text).slice(0, 140)));
            body.appendChild(q);
        }

        if (hasText) {
            var p = el("p", "case-message-text");
            appendText(p, text);
            body.appendChild(p);
        }
        if (attachments) body.appendChild(attachments);
        if (modelReview) body.appendChild(modelReview);
        if (concept) body.appendChild(concept);
        if (!hasText && !hasMedia) {
            body.appendChild(el("p", "case-message-text case-message-text-muted", m.content || "Update posted."));
        }

        row.appendChild(body);
        return row;
    }

    /* Day separators + collapse of consecutive messages from one author inside
     * GROUP_WINDOW_MS. Mirrors the deal room so `.case-day-sep` and
     * `.case-message--grouped` in the shared stylesheet do the visual work. */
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
        return d.toLocaleDateString(undefined, {
            month: "long",
            day: "numeric",
            year: d.getFullYear() === now.getFullYear() ? undefined : "numeric",
        });
    }
    function decorateFeed() {
        var rows = logEl.querySelectorAll(".case-message[data-message-id]");
        var prevAuthor = null;
        var prevTime = 0;
        var prevDay = "";
        for (var i = 0; i < rows.length; i++) {
            var node = rows[i];
            var author = node.getAttribute("data-author-id") || "";
            var iso = node.getAttribute("data-created-at") || "";
            var time = new Date(iso).getTime() || 0;
            var day = dayKey(iso);

            if (day && day !== prevDay) {
                var prevSibling = node.previousElementSibling;
                if (!prevSibling || prevSibling.getAttribute("data-day-sep") !== day) {
                    var sep = el("div", "case-day-sep");
                    sep.setAttribute("data-day-sep", day);
                    sep.appendChild(el("span", null, dayLabel(iso)));
                    node.parentNode.insertBefore(sep, node);
                }
                prevAuthor = null;
            }

            var grouped = author && author === prevAuthor && time - prevTime > 0 && time - prevTime < GROUP_WINDOW_MS;
            node.classList.toggle("case-message--grouped", Boolean(grouped));
            if (grouped && !node.hasAttribute("data-hover-time")) {
                node.setAttribute("data-hover-time", fmtTime(iso));
            }

            prevAuthor = author;
            prevTime = time;
            prevDay = day || prevDay;
        }
    }

    function atBottom() {
        return logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < STICK_THRESHOLD_PX;
    }
    function appendMessages(messages, opts) {
        opts = opts || {};
        var wasBottom = atBottom();
        var added = 0;
        var hadModel = false;
        for (var i = 0; i < messages.length; i++) {
            var row = renderMessage(messages[i]);
            if (row) {
                logEl.appendChild(row);
                added += 1;
                if (messages[i].modelReview) hadModel = true;
                if (opts.advanceCursor !== false && messages[i].createdAt) cursor = messages[i].createdAt;
            }
        }
        if (added) decorateFeed();
        if (hadModel && window.VinCase3D) { try { window.VinCase3D.hydrateAll(logEl); } catch (e) {} }
        if (added && (wasBottom || !opts.keepScroll)) logEl.scrollTop = logEl.scrollHeight;
        return added;
    }

    /* ---------- composer status ----------
     * One live region carries every recoverable outcome (validation, upload
     * progress, send failure) so nothing fails silently. */
    function setStatus(text, isError) {
        if (!statusEl) return;
        statusEl.textContent = text || "";
        statusEl.classList.toggle("is-error", Boolean(isError && text));
        statusEl.hidden = !text;
    }

    /* ---------- load / refresh ---------- */
    function clearLog() {
        logEl.textContent = "";
    }
    function showEmpty(title, detail) {
        clearLog();
        var box = el("div", "chat-empty");
        box.appendChild(el("strong", null, title));
        if (detail) box.appendChild(el("p", null, detail));
        logEl.appendChild(box);
    }
    /* Failure is a distinct state from "no messages", and it offers the retry
     * rather than making the reader reload the page to find out. */
    function showLoadError() {
        clearLog();
        var box = el("div", "chat-empty is-error");
        box.appendChild(el("strong", null, "Could not load this conversation"));
        box.appendChild(el("p", null, "The messages did not load. Nothing was lost. Try again."));
        var retry = el("button", "apply-button", "Try again");
        retry.type = "button";
        retry.addEventListener("click", function () {
            retry.disabled = true;
            retry.textContent = "Loading…";
            load();
        });
        box.appendChild(retry);
        logEl.appendChild(box);
    }
    /* The server now renders the thread with the same markup this file builds
       (src/utils/caseMessageMarkup.ts). When that markup is already present,
       adopt it and seed the poll cursor from the last row instead of clearing
       the log and re-fetching, refetching threw away a correct payment card
       or doc embed and replaced it with this file's weaker version. */
    function adoptServerRendered() {
        var rows = logEl.querySelectorAll(".case-message[data-created-at]");
        if (!rows.length) return false;
        var last = rows[rows.length - 1].getAttribute("data-created-at");
        if (last) cursor = last;
        logEl.setAttribute("aria-busy", "false");
        logEl.scrollTop = logEl.scrollHeight;
        return true;
    }

    function load() {
        if (adoptServerRendered()) return;
        logEl.setAttribute("aria-busy", "true");
        fetch(endpoint, { headers: { Accept: "application/json" } })
            .then(function (r) { return r.json().catch(function () { return null; }); })
            .then(function (data) {
                if (!data || !data.success) { showLoadError(); return; }
                clearLog();
                if (!data.messages.length) {
                    showEmpty(
                        "No messages yet",
                        "Messages, files, and voice notes posted here stay on the record. You can also send concept sketches and 3D models."
                    );
                    return;
                }
                appendMessages(data.messages);
            })
            .catch(function () { showLoadError(); })
            .then(function () { logEl.setAttribute("aria-busy", "false"); });
    }
    function refresh() {
        var url = cursor ? endpoint + "?since=" + encodeURIComponent(cursor) : endpoint;
        fetch(url, { headers: { Accept: "application/json" } })
            .then(function (r) { return r.json().catch(function () { return null; }); })
            .then(function (data) {
                if (data && data.success && data.messages && data.messages.length) {
                    var empty = logEl.querySelector(".chat-empty");
                    if (empty) empty.remove();
                    appendMessages(data.messages, { keepScroll: true });
                }
            })
            .catch(function () {
                /* A dropped poll is not worth interrupting the reader: the next
                   tick recovers, and a real send failure reports itself. */
            });
    }

    /* ---------- posting ---------- */
    function postJson(body) {
        var headers = { "Content-Type": "application/json" };
        var t = readCsrf();
        if (t) headers["x-csrf-token"] = t;
        return fetch(endpoint, { method: "POST", credentials: "same-origin", headers: headers, body: JSON.stringify(body) })
            .then(function (res) {
                return res
                    .json()
                    .catch(function () {
                        return {
                            success: false,
                            error: res.ok
                                ? "Could not read the server's response."
                                : "Could not send message. Server returned " + res.status + ".",
                        };
                    })
                    .then(function (data) {
                        if (!res.ok && data && data.success !== true) {
                            data.error = data.error || "Could not send message. Server returned " + res.status + ".";
                        }
                        return data;
                    });
            });
    }
    function afterPost(data) {
        if (data && data.success) {
            var empty = logEl.querySelector(".chat-empty");
            if (empty) empty.remove();
            appendMessages([data], { advanceCursor: false });
            refresh();
            return true;
        }
        return false;
    }

    /* The composer clears immediately and the row is shown as pending, so
     * sending feels instant; on failure the row is removed and the exact text
     * and attachments come back so the message is never lost. */
    function optimisticRow(content) {
        if (!content) return null;
        var row = el("article", "case-message case-message-self is-pending");
        row.setAttribute("data-pending", "");
        var av = el("span", "case-message-avatar");
        av.appendChild(el("span", null, initials(viewerName)));
        row.appendChild(av);
        var body = el("div", "case-message-body");
        var meta = el("div", "case-message-meta");
        meta.appendChild(el("span", "case-message-meta-main", viewerName || "You"));
        meta.appendChild(el("span", "case-message-time", "Sending…"));
        body.appendChild(meta);
        var p = el("p", "case-message-text");
        appendText(p, content);
        body.appendChild(p);
        row.appendChild(body);
        var emptyBox = logEl.querySelector(".chat-empty");
        if (emptyBox) emptyBox.remove();
        logEl.appendChild(row);
        logEl.scrollTop = logEl.scrollHeight;
        return row;
    }

    function send() {
        if (sending) return;
        var content = (input.value || "").trim();
        if (!content && !pending.length) {
            setStatus("Write a message or attach a file.", true);
            return;
        }
        if (uploading > 0) {
            setStatus("Wait for uploads to finish.", true);
            return;
        }

        var models = [], others = [];
        pending.forEach(function (att) { (att.kind === "model" ? models : others).push(att); });
        if (models.length > 1) others = others.concat(models.slice(1));
        var payload = { content: content, attachments: others };
        if (models.length) {
            var mdl = models[0];
            payload.modelReview = {
                storagePath: mdl.storagePath || null,
                attachmentUrl: mdl.url || null,
                fileName: mdl.name || "model",
                fileSize: mdl.size || 0,
                format: fileExt(mdl.name).toLowerCase(),
                pins: [],
            };
        }

        var restore = pending.slice();
        sending = true;
        input.value = "";
        autosize();
        pending = [];
        renderPending();
        setStatus("");
        updateSendState();
        var ghost = optimisticRow(content);

        postJson(payload)
            .then(function (data) {
                if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
                if (afterPost(data)) return;
                input.value = content;
                pending = restore;
                renderPending();
                autosize();
                setStatus((data && data.error) || "Could not send message.", true);
            })
            .catch(function () {
                if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
                input.value = content;
                pending = restore;
                renderPending();
                autosize();
                setStatus("Network error. Your message is still in the box. Try again.", true);
            })
            .then(function () {
                sending = false;
                updateSendState();
                try { input.focus(); } catch (e) {}
            });
    }

    function updateSendState() {
        if (!sendBtn) return;
        var blocked = sending || uploading > 0 || !canPost;
        sendBtn.disabled = blocked;
        sendBtn.setAttribute("aria-busy", sending ? "true" : "false");
    }

    /* ---------- uploads ---------- */
    function uploadFiles(fileList) {
        var all = Array.prototype.slice.call(fileList || []);
        var room = MAX_ATTACHMENTS - pending.length - uploading;
        var files = all.slice(0, Math.max(0, room));
        if (all.length > files.length) {
            setStatus("Up to " + MAX_ATTACHMENTS + " attachments per message.", true);
        }
        files.forEach(function (file) {
            var chip = addPendingPlaceholder(file.name);
            uploading += 1;
            updateSendState();
            setStatus("Uploading " + file.name + "…");
            fetch(ATTACH_ENDPOINT + "?filename=" + encodeURIComponent(file.name), {
                method: "POST", credentials: "same-origin",
                headers: { "X-Middleman-Filename": encodeURIComponent(file.name) },
                body: file,
            })
                .then(function (r) { return r.json().catch(function () { return null; }); })
                .then(function (data) {
                    if (data && data.success && data.attachment) {
                        pending.push(data.attachment);
                        setStatus("");
                    } else {
                        // A file that silently disappears reads as a bug; name it.
                        setStatus((data && data.error) || "Could not upload " + file.name + ".", true);
                    }
                })
                .catch(function () {
                    setStatus("Could not upload " + file.name + ". Check your connection.", true);
                })
                .then(function () {
                    uploading -= 1;
                    if (chip && chip.parentNode) chip.parentNode.removeChild(chip);
                    renderPending();
                    updateSendState();
                });
        });
    }
    function addPendingPlaceholder(name) {
        if (!attachList) return null;
        attachList.hidden = false;
        var chip = el("span", "wchat-chip is-loading", name);
        attachList.appendChild(chip);
        return chip;
    }
    function renderPending() {
        if (!attachList) return;
        // Remove non-placeholder chips and rebuild from pending.
        var placeholders = attachList.querySelectorAll(".wchat-chip.is-loading");
        attachList.textContent = "";
        for (var i = 0; i < placeholders.length; i++) attachList.appendChild(placeholders[i]);
        pending.forEach(function (att, idx) {
            var chip = el("span", "wchat-chip" + (att.kind === "model" ? " is-model" : ""));
            if (att.kind === "model") chip.appendChild(blockIcon("wchat-chip-icon", "cube"));
            chip.appendChild(el("span", "wchat-chip-name", att.name || "file"));
            var x = el("button", "wchat-chip-x", "×");
            x.type = "button";
            x.setAttribute("aria-label", "Remove " + (att.name || "attachment"));
            x.addEventListener("click", function () { pending.splice(idx, 1); renderPending(); updateSendState(); });
            chip.appendChild(x);
            attachList.appendChild(chip);
        });
        attachList.hidden = !attachList.children.length;
    }

    /* ---------- conceptualizer modal ---------- */
    function openConceptModal(scene) {
        if (!window.VinConceptPad) return;
        var pad = null;
        var opener = document.activeElement;
        var titleId = "wchat-concept-title";
        var scrim = el("div", "case-modal-scrim");
        var modal = el("div", "case-modal is-wide case-modal--concept");
        modal.setAttribute("role", "dialog");
        modal.setAttribute("aria-modal", "true");
        modal.setAttribute("aria-labelledby", titleId);
        var head = el("div", "case-modal-head");
        var heading = el("strong", null, scene ? "Edit concept" : "Conceptualize");
        heading.id = titleId;
        head.appendChild(heading);
        var closeX = el("button", "case-modal-close", "×");
        closeX.type = "button";
        closeX.setAttribute("aria-label", "Close");
        head.appendChild(closeX);
        var bodyEl = el("div", "case-modal-body");
        var host = el("div", "case-concept-pad-host");
        bodyEl.appendChild(host);
        var foot = el("div", "case-modal-foot");
        foot.appendChild(el("span", "case-modal-note", "Sketch UI ideas, layers, shapes, text, or trace an imported image."));
        var cancel = el("button", "case-modal-btn", "Cancel");
        cancel.type = "button";
        var sendC = el("button", "case-modal-btn is-primary", "Send to chat");
        sendC.type = "button";
        foot.appendChild(cancel);
        foot.appendChild(sendC);
        modal.appendChild(head);
        modal.appendChild(bodyEl);
        modal.appendChild(foot);
        scrim.appendChild(modal);
        document.body.appendChild(scrim);

        pad = window.VinConceptPad.mount(host, { scene: scene || null });

        function close() {
            if (pad && pad.destroy) { try { pad.destroy(); } catch (e) {} }
            document.removeEventListener("keydown", onKey);
            if (scrim.parentNode) scrim.parentNode.removeChild(scrim);
            // Send focus back where it came from, or the composer never regains it.
            try { (opener && opener.focus ? opener : input).focus(); } catch (e) {}
        }
        // Tab must not walk out of a modal dialog into the page behind it.
        var FOCUSABLE =
            'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
        function trapTab(e) {
            var items = modal.querySelectorAll(FOCUSABLE);
            if (!items.length) return;
            var first = items[0];
            var last = items[items.length - 1];
            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        }
        function onKey(e) {
            if (e.key === "Escape") close();
            else if (e.key === "Tab") trapTab(e);
        }
        document.addEventListener("keydown", onKey);
        try { closeX.focus(); } catch (e) {}
        closeX.addEventListener("click", close);
        cancel.addEventListener("click", close);
        scrim.addEventListener("mousedown", function (e) { if (e.target === scrim) close(); });

        sendC.addEventListener("click", function () {
            if (!pad) return;
            sendC.disabled = true; cancel.disabled = true;
            sendC.textContent = "Rendering…";
            pad.exportPngBlob(2)
                .then(function (blob) {
                    sendC.textContent = "Uploading…";
                    var name = "concept-" + new Date().getTime() + ".png";
                    return fetch(ATTACH_ENDPOINT + "?filename=" + encodeURIComponent(name), {
                        method: "POST", credentials: "same-origin",
                        headers: { "X-Middleman-Filename": encodeURIComponent(name) },
                        body: blob,
                    }).then(function (r) { return r.json().catch(function () { return null; }); });
                })
                .then(function (up) {
                    var att = up && up.success ? up.attachment : null;
                    if (!att) throw new Error("upload failed");
                    sendC.textContent = "Sending…";
                    var dims = pad.getDimensions();
                    var noteText = (pad.getNote ? pad.getNote() : "").trim();
                    return postJson({
                        content: noteText,
                        concept: {
                            storagePath: att.storagePath || null,
                            imageUrl: att.url || null,
                            title: noteText.slice(0, 120) || "Concept sketch",
                            width: dims.width, height: dims.height,
                            scene: pad.getScene(),
                        },
                    });
                })
                .then(function (data) {
                    if (afterPost(data)) close();
                    else { sendC.disabled = false; cancel.disabled = false; sendC.textContent = "Send to chat"; }
                })
                .catch(function () { sendC.disabled = false; cancel.disabled = false; sendC.textContent = "Send to chat"; });
        });
    }

    /* ---------- composer tooling ---------- */
    var fileInput = null, modelInput = null;
    if (form && canPost) {
        fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.multiple = true;
        fileInput.style.display = "none";
        form.appendChild(fileInput);
        fileInput.addEventListener("change", function () {
            if (fileInput.files && fileInput.files.length) uploadFiles(fileInput.files);
            fileInput.value = "";
        });

        modelInput = document.createElement("input");
        modelInput.type = "file";
        modelInput.accept = ".glb,.gltf,.fbx,.obj,.stl,.ply,model/gltf-binary";
        modelInput.style.display = "none";
        form.appendChild(modelInput);
        modelInput.addEventListener("change", function () {
            if (modelInput.files && modelInput.files.length) uploadFiles(modelInput.files);
            modelInput.value = "";
        });
    }

    var insertMenu = pane.querySelector("[data-insert-menu]");
    var insertToggle = pane.querySelector("[data-insert-toggle]");
    var insertPop = pane.querySelector("[data-insert-pop]");
    function closeInsert() {
        if (insertPop) insertPop.hidden = true;
        if (insertToggle) insertToggle.setAttribute("aria-expanded", "false");
    }
    if (insertToggle && insertPop) {
        insertToggle.addEventListener("click", function (e) {
            e.stopPropagation();
            var willOpen = insertPop.hidden;
            insertPop.hidden = !willOpen;
            insertToggle.setAttribute("aria-expanded", willOpen ? "true" : "false");
        });
        document.addEventListener("click", function (e) {
            if (insertMenu && !insertMenu.contains(e.target)) closeInsert();
        });
    }

    function handleQuick(action) {
        closeInsert();
        if (action === "conceptualize") openConceptModal(null);
        else if (action === "share-model") { if (modelInput) modelInput.click(); }
        else if (action === "attach-file") { if (fileInput) fileInput.click(); }
    }
    pane.addEventListener("click", function (e) {
        var q = e.target.closest ? e.target.closest("[data-quick]") : null;
        if (q && pane.contains(q)) { e.preventDefault(); handleQuick(q.getAttribute("data-quick")); }
        var edit = e.target.closest ? e.target.closest("[data-concept-edit]") : null;
        if (edit) {
            var block = edit.closest(".case-concept");
            var island = block && block.querySelector("[data-concept-scene]");
            if (island) {
                try { openConceptModal(JSON.parse(island.textContent || "null")); } catch (err) {}
            }
        }
    });

    /* ---------- drag/drop + paste ---------- */
    if (canPost) {
        pane.addEventListener("dragover", function (e) { e.preventDefault(); pane.classList.add("is-drop"); });
        pane.addEventListener("dragleave", function (e) { if (e.target === pane) pane.classList.remove("is-drop"); });
        pane.addEventListener("drop", function (e) {
            e.preventDefault();
            pane.classList.remove("is-drop");
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
        });
        document.addEventListener("paste", function (e) {
            if (document.activeElement !== input) return;
            var items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            var files = [];
            for (var i = 0; i < items.length; i++) {
                if (items[i].kind === "file") { var f = items[i].getAsFile(); if (f) files.push(f); }
            }
            if (files.length) { e.preventDefault(); uploadFiles(files); }
        });
    }

    /* ---------- composer basics ---------- */
    function autosize() {
        input.style.height = "auto";
        input.style.height = Math.min(input.scrollHeight, COMPOSER_MAX_HEIGHT_PX) + "px";
    }
    var backBtn = pane.querySelector("[data-chat-back]");
    if (backBtn) backBtn.addEventListener("click", function () {
        var shell = pane.closest(".chat-shell");
        if (shell) shell.classList.add("show-convos");
    });

    if (form) form.addEventListener("submit", function (e) { e.preventDefault(); send(); });
    if (input) {
        input.addEventListener("input", autosize);
        input.addEventListener("keydown", function (e) {
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
        });
    }
    if (!canPost && input) {
        input.disabled = true;
        input.placeholder =
            postBlockReason || "You can view this deal but cannot post here.";
    }
    updateSendState();

    load();
    setInterval(function () {
        if (document.visibilityState === "visible") refresh();
    }, POLL_INTERVAL_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible") refresh();
    });
})();
