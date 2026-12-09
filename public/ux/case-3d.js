/**
 * VinCase3D, inline 3D model reviewer.
 *
 * Rendered inside case-room / workspace chat messages. Each reviewable model is
 * a server-built island:
 *
 *   <div class="case-model-review" data-model-review>
 *     <div class="case-3d-stage" data-3d-stage></div>
 *     <script type="application/json" data-model-state>{ ...STATE... }</script>
 *   </div>
 *
 * We READ that island, never build the outer element. In the FEED we render a
 * lightweight, WebGL-free "model card" (poster / glyph + metadata + actions) so
 * a thread full of models stays fast. The heavy three.js viewer only spins up
 * when the reviewer clicks "Open 3D review", which launches a full-screen
 * "3D Model Review" workspace (viewer + live-computed model details + spatial
 * review notes + status). three.js is dynamic-imported from esm.sh pinned to
 * 0.165.0 (version drift => duplicate-instance "not a constructor" failures).
 *
 * Supported formats: glb, gltf, fbx, obj, stl, ply. All user-supplied text is
 * inserted with textContent, never innerHTML, so the viewer is XSS-safe by
 * construction. The only markup we ever inject is trusted static <style>.
 *
 * Public API (see window.VinCase3D at the bottom):
 *   hydrateAll(root=document), hydrate every un-hydrated island under root
 *   hydrate(el)             , hydrate one [data-model-review] element
 */
/* global document, window, fetch, ResizeObserver, IntersectionObserver, MutationObserver, requestAnimationFrame, cancelAnimationFrame, devicePixelRatio */
(function () {
    "use strict";

    if (window.VinCase3D) return; // guard against double-load

    /* ------------------------------------------------------------------ *
     * Constants, three.js is pinned to 0.165.0 EVERYWHERE in this repo.  *
     * ------------------------------------------------------------------ */
    var THREE_VERSION = "0.165.0";
    var THREE_BASE = "https://esm.sh/three@" + THREE_VERSION;
    var DRACO_PATH =
        "https://cdn.jsdelivr.net/npm/three@0.165.0/examples/jsm/libs/draco/";

    var COLOR_ISSUE = "#e5484d"; // red , status "issue"
    var COLOR_APPROVED = "#30a46c"; // green, status "approved"
    var SUPPORTED = { glb: 1, gltf: 1, fbx: 1, obj: 1, stl: 1, ply: 1 };
    var POLL_MS = 15000;

    /* ------------------------------------------------------------------ *
     * Lazy three.js core, imported the FIRST time a viewer is opened,    *
     * then shared across every viewer on the page.                        *
     * ------------------------------------------------------------------ */
    var threePromise = null;
    function loadThree() {
        if (!threePromise) {
            threePromise = Promise.all([
                import(THREE_BASE),
                import(THREE_BASE + "/examples/jsm/controls/OrbitControls"),
            ]).then(function (mods) {
                return { THREE: mods[0], OrbitControls: mods[1].OrbitControls };
            });
        }
        return threePromise;
    }

    // Cache one loader-module promise per format so we never re-import.
    var loaderModCache = {};
    function loadLoaderModule(format) {
        if (loaderModCache[format]) return loaderModCache[format];
        var p;
        if (format === "glb" || format === "gltf") {
            p = Promise.all([
                import(THREE_BASE + "/examples/jsm/loaders/GLTFLoader"),
                import(THREE_BASE + "/examples/jsm/loaders/DRACOLoader"),
            ]).then(function (mods) {
                return { GLTFLoader: mods[0].GLTFLoader, DRACOLoader: mods[1].DRACOLoader };
            });
        } else if (format === "fbx") {
            p = import(THREE_BASE + "/examples/jsm/loaders/FBXLoader").then(function (m) {
                return { FBXLoader: m.FBXLoader };
            });
        } else if (format === "obj") {
            p = import(THREE_BASE + "/examples/jsm/loaders/OBJLoader").then(function (m) {
                return { OBJLoader: m.OBJLoader };
            });
        } else if (format === "stl") {
            p = import(THREE_BASE + "/examples/jsm/loaders/STLLoader").then(function (m) {
                return { STLLoader: m.STLLoader };
            });
        } else if (format === "ply") {
            p = import(THREE_BASE + "/examples/jsm/loaders/PLYLoader").then(function (m) {
                return { PLYLoader: m.PLYLoader };
            });
        } else {
            p = Promise.reject(new Error("unsupported format: " + format));
        }
        loaderModCache[format] = p;
        return p;
    }

    /* ------------------------------------------------------------------ *
     * Tiny DOM helper: className + textContent only, never innerHTML.    *
     * ------------------------------------------------------------------ */
    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }
    function svgIcon(paths, extra) {
        // Trusted static icon strings only (never user data).
        var ns = "http://www.w3.org/2000/svg";
        var s = document.createElementNS(ns, "svg");
        s.setAttribute("viewBox", "0 0 24 24");
        s.setAttribute("fill", "none");
        s.setAttribute("aria-hidden", "true");
        if (extra) s.setAttribute("class", extra);
        for (var i = 0; i < paths.length; i++) {
            var pth = document.createElementNS(ns, "path");
            pth.setAttribute("d", paths[i]);
            pth.setAttribute("stroke", "currentColor");
            pth.setAttribute("stroke-width", "1.8");
            pth.setAttribute("stroke-linecap", "round");
            pth.setAttribute("stroke-linejoin", "round");
            s.appendChild(pth);
        }
        return s;
    }

    function supportsWebGL() {
        try {
            var c = document.createElement("canvas");
            return !!(
                window.WebGLRenderingContext &&
                (c.getContext("webgl") || c.getContext("experimental-webgl"))
            );
        } catch (e) {
            return false;
        }
    }

    function formatBytes(size) {
        var n = Number(size);
        if (!isFinite(n) || n <= 0) return "";
        if (n < 1024) return n + " B";
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
        return (n / (1024 * 1024)).toFixed(1) + " MB";
    }

    function formatWhen(iso) {
        if (!iso) return "";
        var d = new Date(iso);
        if (isNaN(d.getTime())) return "";
        try {
            return d.toLocaleString(undefined, {
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
            });
        } catch (e) {
            return d.toISOString();
        }
    }

    function isFiniteNum(v) {
        return typeof v === "number" && isFinite(v);
    }
    function describeRes(px) {
        if (!px || px < 1) return "";
        if (px >= 3584) return "4K";
        if (px >= 1536) return "2K";
        if (px >= 768) return "1K";
        return px + "px";
    }
    function readCsrfMeta() {
        var m = document.querySelector('meta[name="csrf-token"]');
        return (m && m.getAttribute("content")) || "";
    }
    function readState(rootEl) {
        try {
            var island = rootEl.querySelector("[data-model-state]");
            if (island) return JSON.parse(island.textContent || "null");
        } catch (e) {}
        return null;
    }

    /* ================================================================== *
     * hydrate, turn one island into a lightweight model card.            *
     * ================================================================== */
    function hydrate(rootEl) {
        if (!rootEl || rootEl.nodeType !== 1) return;
        if (rootEl.getAttribute("data-3d-ready") === "1") return;
        rootEl.setAttribute("data-3d-ready", "1"); // idempotent even if we bail

        var stage = rootEl.querySelector("[data-3d-stage]");
        if (!stage) return;

        var state = readState(rootEl);
        if (!Array.isArray(state && state.pins)) {
            if (state) state.pins = [];
        }
        renderCard(rootEl, stage, state);
    }

    function hydrateAll(root) {
        injectStyles();
        var scope = root || document;
        var list;
        try {
            list = scope.querySelectorAll("[data-model-review]:not([data-3d-ready])");
        } catch (e) {
            return;
        }
        for (var i = 0; i < list.length; i++) hydrate(list[i]);
    }

    /* ------------------------------------------------------------------ *
     * The feed card, no WebGL. Poster / glyph + metadata + actions.      *
     * ------------------------------------------------------------------ */
    function pinSummary(pins) {
        var total = (pins && pins.length) || 0;
        if (!total) return "No review notes yet";
        var open = 0;
        for (var i = 0; i < pins.length; i++) if (pins[i] && pins[i].status !== "approved") open++;
        var label = total + (total === 1 ? " note" : " notes");
        return open ? label + " - " + open + " open" : label + " - all resolved";
    }

    function renderCard(rootEl, stage, state) {
        stage.textContent = "";
        stage.className = "case-3d-stage case-3d-card";

        var card = el("div", "case-3d-card-inner");

        var thumb = el("button", "case-3d-card-thumb");
        thumb.type = "button";
        thumb.setAttribute("aria-label", "Open 3D review");
        if (state && state.posterUrl) {
            var img = el("img", "case-3d-card-poster");
            img.src = state.posterUrl;
            img.alt = "";
            img.loading = "lazy";
            thumb.appendChild(img);
        } else {
            thumb.appendChild(el("span", "case-3d-card-glyph", "🧊"));
        }
        var fmt = String((state && state.format) || "").toUpperCase();
        if (fmt) thumb.appendChild(el("span", "case-3d-card-badge", fmt));
        card.appendChild(thumb);

        var info = el("div", "case-3d-card-info");
        var metaBits = [];
        if (fmt) metaBits.push(fmt);
        var sz = formatBytes(state && state.fileSize);
        if (sz) metaBits.push(sz);
        info.appendChild(el("div", "case-3d-card-metrics", metaBits.join("  -  ") || "3D model"));
        info.appendChild(el("div", "case-3d-card-notes", pinSummary(state && state.pins)));

        var actions = el("div", "case-3d-card-actions");
        var supported = state && state.modelUrl && SUPPORTED[String(state.format || "").toLowerCase()];
        var openBtn = el("button", "case-3d-card-open");
        openBtn.type = "button";
        openBtn.appendChild(svgIcon(["M4 8V4h4", "M20 8V4h-4", "M4 16v4h4", "M20 16v4h-4", "M9 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0"]));
        openBtn.appendChild(el("span", null, "Open 3D review"));
        if (!supported) {
            openBtn.disabled = true;
            openBtn.title = supportsWebGL() ? "Preview unavailable for this format" : "3D preview needs WebGL";
        } else {
            openBtn.addEventListener("click", function () {
                openReviewModal(rootEl, state);
            });
            thumb.addEventListener("click", function () {
                openReviewModal(rootEl, state);
            });
        }
        actions.appendChild(openBtn);

        if (state && state.modelUrl) {
            var dl = el("a", "case-3d-card-dl");
            dl.href = state.modelUrl;
            dl.rel = "noopener";
            if (state.fileName) dl.setAttribute("download", state.fileName);
            dl.appendChild(svgIcon(["M12 4v10", "M8 11l4 3 4-3", "M5 19h14"]));
            dl.appendChild(el("span", null, "Download"));
            actions.appendChild(dl);
        }
        info.appendChild(actions);
        card.appendChild(info);
        stage.appendChild(card);

        // Let case-room refresh the card summary after a pin poll elsewhere.
        rootEl.__vinCard = {
            refresh: function () {
                var latest = readState(rootEl);
                if (latest && Array.isArray(latest.pins)) {
                    info.querySelector(".case-3d-card-notes").textContent = pinSummary(latest.pins);
                }
            },
        };
    }

    /* ================================================================== *
     * openReviewModal, the full "3D Model Review" workspace.             *
     * ================================================================== */
    var activeModal = null;
    function openReviewModal(rootEl, state) {
        if (!state || !state.modelUrl) return;
        var format = String(state.format || "").toLowerCase();
        if (!SUPPORTED[format]) return;
        if (activeModal) activeModal.close();

        var scrim = el("div", "c3d-modal-scrim");
        var modal = el("div", "c3d-modal");
        scrim.appendChild(modal);

        // ---- header ----
        var head = el("div", "c3d-modal-head");
        var hid = el("div", "c3d-modal-head-id");
        hid.appendChild(el("span", "c3d-modal-head-icon", "🧊"));
        var htitles = el("div", "c3d-modal-head-titles");
        htitles.appendChild(el("strong", null, "3D Model Review"));
        var subBits = [state.fileName || "3D model"];
        var hsz = formatBytes(state.fileSize);
        if (hsz) subBits.push(hsz);
        htitles.appendChild(el("span", "c3d-modal-head-sub", subBits.join("  -  ")));
        hid.appendChild(htitles);
        head.appendChild(hid);

        var hactions = el("div", "c3d-modal-head-actions");
        if (state.modelUrl) {
            var hdl = el("a", "c3d-btn c3d-btn--ghost");
            hdl.href = state.modelUrl;
            hdl.rel = "noopener";
            if (state.fileName) hdl.setAttribute("download", state.fileName);
            hdl.appendChild(svgIcon(["M12 4v10", "M8 11l4 3 4-3", "M5 19h14"]));
            hdl.appendChild(el("span", null, "Download"));
            hactions.appendChild(hdl);
        }
        var closeBtn = el("button", "c3d-iconbtn");
        closeBtn.type = "button";
        closeBtn.setAttribute("aria-label", "Close review");
        closeBtn.appendChild(svgIcon(["M6 6l12 12", "M18 6L6 18"]));
        hactions.appendChild(closeBtn);
        head.appendChild(hactions);
        modal.appendChild(head);

        // ---- grid: viewer | sidebar ----
        var grid = el("div", "c3d-modal-grid");

        var viewer = el("div", "c3d-viewer");
        var vtop = el("div", "c3d-viewer-top");
        var seg = el("div", "c3d-seg2");
        var tabView = el("button", "c3d-seg2-btn is-active", "Viewer");
        tabView.type = "button";
        var tabWire = el("button", "c3d-seg2-btn", "Wireframe");
        tabWire.type = "button";
        seg.appendChild(tabView);
        seg.appendChild(tabWire);
        vtop.appendChild(seg);
        var vtopRight = el("div", "c3d-viewer-top-right");
        var shadeSel = el("select", "c3d-select");
        ["Shaded", "Normals", "Unlit"].forEach(function (o) {
            var opt = el("option", null, o);
            opt.value = o.toLowerCase();
            shadeSel.appendChild(opt);
        });
        shadeSel.setAttribute("aria-label", "Shading");
        vtopRight.appendChild(shadeSel);
        var fsBtn = el("button", "c3d-iconbtn c3d-iconbtn--sm");
        fsBtn.type = "button";
        fsBtn.setAttribute("aria-label", "Fullscreen");
        fsBtn.appendChild(svgIcon(["M4 9V4h5", "M20 9V4h-5", "M4 15v5h5", "M20 15v5h-5"]));
        vtopRight.appendChild(fsBtn);
        vtop.appendChild(vtopRight);
        viewer.appendChild(vtop);

        var stage = el("div", "c3d-stage");
        var loadingEl = el("div", "c3d-loading");
        loadingEl.appendChild(el("span", "c3d-spinner"));
        loadingEl.appendChild(el("span", "c3d-loading-text", "Loading model…"));
        stage.appendChild(loadingEl);
        viewer.appendChild(stage);

        var vfoot = el("div", "c3d-viewer-foot");
        var playBtn = el("button", "c3d-iconbtn c3d-iconbtn--sm is-active");
        playBtn.type = "button";
        playBtn.setAttribute("aria-label", "Toggle auto-rotate");
        // Point-symmetric double-arrow (balanced about the centre so it reads as centered).
        playBtn.appendChild(svgIcon(["M4 12a8 8 0 0 1 13.5-5.8", "M18 3v4h-4", "M20 12a8 8 0 0 1-13.5 5.8", "M6 21v-4h4"]));
        var resetBtn = el("button", "c3d-btn c3d-btn--ghost c3d-btn--sm", "Reset view");
        resetBtn.type = "button";
        var filmstrip = el("div", "c3d-filmstrip");
        vfoot.appendChild(playBtn);
        vfoot.appendChild(resetBtn);
        vfoot.appendChild(filmstrip);
        viewer.appendChild(vfoot);
        grid.appendChild(viewer);

        // ---- sidebar ----
        var side = el("div", "c3d-side");

        var detSec = el("section", "c3d-side-sec");
        detSec.appendChild(el("h4", "c3d-side-title", "Model details"));
        var detList = el("dl", "c3d-details");
        detSec.appendChild(detList);
        side.appendChild(detSec);

        var noteSec = el("section", "c3d-side-sec c3d-side-sec--grow");
        var noteHead = el("div", "c3d-side-head");
        noteHead.appendChild(el("h4", "c3d-side-title", "Review notes"));
        var addNoteBtn = el("button", "c3d-btn c3d-btn--ghost c3d-btn--sm", "＋ Add note");
        addNoteBtn.type = "button";
        if (!state.canAnnotate) addNoteBtn.style.display = "none";
        noteHead.appendChild(addNoteBtn);
        noteSec.appendChild(noteHead);
        var notesList = el("div", "c3d-notes");
        noteSec.appendChild(notesList);
        side.appendChild(noteSec);

        var statusSec = el("section", "c3d-side-sec");
        statusSec.appendChild(el("h4", "c3d-side-title", "Quick add"));
        var statusRow = el("div", "c3d-status-row");
        var okStatus = el("button", "c3d-status-btn is-approved", "");
        okStatus.type = "button";
        okStatus.appendChild(svgIcon(["M5 12l4 4 10-10"]));
        okStatus.appendChild(el("span", null, "Approved"));
        var badStatus = el("button", "c3d-status-btn is-issue", "");
        badStatus.type = "button";
        badStatus.appendChild(svgIcon(["M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z", "M12 8v4.5", "M12 15.8v.4"]));
        badStatus.appendChild(el("span", null, "Issue"));
        statusRow.appendChild(okStatus);
        statusRow.appendChild(badStatus);
        statusSec.appendChild(statusRow);
        statusSec.appendChild(el("p", "c3d-status-hint", "Pick a status, then click a spot on the model."));
        if (!state.canAnnotate) statusSec.style.display = "none";
        side.appendChild(statusSec);

        grid.appendChild(side);
        modal.appendChild(grid);
        document.body.appendChild(scrim);
        document.body.classList.add("c3d-modal-open");

        var ctx = {
            scrim: scrim,
            modal: modal,
            stage: stage,
            loadingEl: loadingEl,
            detList: detList,
            notesList: notesList,
            filmstrip: filmstrip,
            tabView: tabView,
            tabWire: tabWire,
            shadeSel: shadeSel,
            fsBtn: fsBtn,
            playBtn: playBtn,
            resetBtn: resetBtn,
            addNoteBtn: addNoteBtn,
            okStatus: okStatus,
            badStatus: badStatus,
            rootEl: rootEl,
            state: state,
            format: format,
            closed: false,
            viewerApi: null,
        };

        function close() {
            if (ctx.closed) return;
            ctx.closed = true;
            document.removeEventListener("keydown", onKey);
            if (ctx.viewerApi && ctx.viewerApi.destroy) {
                try { ctx.viewerApi.destroy(); } catch (e) {}
            }
            if (scrim.parentNode) scrim.parentNode.removeChild(scrim);
            document.body.classList.remove("c3d-modal-open");
            if (activeModal === ctx) activeModal = null;
            // Refresh the feed card's note summary from the latest pins.
            if (rootEl.__vinCard && rootEl.__vinCard.refresh) {
                try { rootEl.__vinCard.refresh(); } catch (e) {}
            }
        }
        function onKey(e) {
            if (e.key === "Escape") {
                if (ctx.escapeHandler && ctx.escapeHandler()) return;
                close();
            }
        }
        ctx.close = close;
        activeModal = ctx;

        closeBtn.addEventListener("click", close);
        scrim.addEventListener("mousedown", function (e) {
            if (e.target === scrim) close();
        });
        document.addEventListener("keydown", onKey);
        fsBtn.addEventListener("click", function () {
            modal.classList.toggle("is-fullscreen");
        });

        // Render initial empty note list + placeholder details.
        renderNotes(ctx);
        renderDetailRows(detList, null);

        // Spin up three.js only now.
        initViewer(ctx).catch(function (err) {
            console.warn("[case-3d] viewer unavailable", err);
            loadingEl.textContent = "";
            loadingEl.appendChild(el("span", "c3d-loading-text", "3D preview is unavailable. Download the model to view it."));
        });

        return ctx;
    }

    /* ------------------------------------------------------------------ *
     * Model-details + review-notes rendering (sidebar).                  *
     * ------------------------------------------------------------------ */
    function detailRow(dl, k, v) {
        var dt = el("dt", null, k);
        var dd = el("dd", null, v == null || v === "" ? "—" : String(v));
        dl.appendChild(dt);
        dl.appendChild(dd);
    }
    function renderDetailRows(dl, stats) {
        dl.textContent = "";
        if (!stats) {
            detailRow(dl, "Format", "…");
            detailRow(dl, "Vertices", "…");
            detailRow(dl, "Faces", "…");
            return;
        }
        detailRow(dl, "Format", stats.format);
        detailRow(dl, "Vertices", stats.vertices != null ? stats.vertices.toLocaleString() : "—");
        detailRow(dl, "Faces", stats.faces != null ? stats.faces.toLocaleString() : "—");
        detailRow(dl, "Materials", stats.materials);
        detailRow(dl, "Textures", stats.textures + (stats.texRes ? " (" + stats.texRes + ")" : ""));
        detailRow(dl, "Rigged", stats.rigged ? "Yes" : "No");
        detailRow(dl, "Animations", stats.animations);
        if (stats.fileSize) detailRow(dl, "File size", formatBytes(stats.fileSize));
    }

    function renderNotes(ctx) {
        var list = ctx.notesList;
        var pins = (ctx.state.pins || []).slice();
        list.textContent = "";
        if (!pins.length) {
            list.appendChild(el("div", "c3d-notes-empty", "No review notes yet. Click the model or ＋ Add note to leave feedback pinned in 3D space."));
            return;
        }
        // Newest first.
        pins.sort(function (a, b) {
            return (new Date(b.createdAt || 0)) - (new Date(a.createdAt || 0));
        });
        for (var i = 0; i < pins.length; i++) {
            (function (pin) {
                var approved = pin.status === "approved";
                var row = el("div", "c3d-note" + (approved ? " is-approved" : " is-issue"));
                var top = el("div", "c3d-note-top");
                top.appendChild(el("span", "c3d-note-dot"));
                top.appendChild(el("span", "c3d-note-status", approved ? "Approved" : "Issue"));
                if (pin.kind === "area") top.appendChild(el("span", "c3d-note-kind", "Highlight"));
                var who = pin.authorName || "Reviewer";
                var when = formatWhen(pin.createdAt);
                top.appendChild(el("span", "c3d-note-meta", who + (when ? " - " + when : "")));
                row.appendChild(top);
                if (pin.label) row.appendChild(el("p", "c3d-note-label", pin.label));
                if (ctx.state.canAnnotate && ctx.viewerApi) {
                    var acts = el("div", "c3d-note-acts");
                    var focus = el("button", "c3d-note-link", "Focus");
                    focus.type = "button";
                    focus.addEventListener("click", function () { ctx.viewerApi.focusPin(pin.id); });
                    var toggle = el("button", "c3d-note-link", approved ? "Mark issue" : "Mark approved");
                    toggle.type = "button";
                    toggle.addEventListener("click", function () {
                        ctx.viewerApi.mutate({ action: "update", pinId: pin.id, status: approved ? "issue" : "approved" });
                    });
                    var rm = el("button", "c3d-note-link is-danger", "Remove");
                    rm.type = "button";
                    rm.addEventListener("click", function () {
                        ctx.viewerApi.mutate({ action: "remove", pinId: pin.id });
                    });
                    acts.appendChild(focus);
                    acts.appendChild(toggle);
                    acts.appendChild(rm);
                    row.appendChild(acts);
                }
                list.appendChild(row);
            })(pins[i]);
        }
    }

    /* ================================================================== *
     * initViewer, three.js pipeline bound to an open modal ctx.          *
     * ================================================================== */
    function initViewer(ctx) {
        var stage = ctx.stage;
        var state = ctx.state;
        var format = ctx.format;
        return loadThree().then(function (mod) {
            if (ctx.closed) return;
            var THREE = mod.THREE;
            var OrbitControls = mod.OrbitControls;

            var canvas = document.createElement("canvas");
            canvas.className = "c3d-canvas";
            stage.insertBefore(canvas, stage.firstChild);

            var pinsLayer = el("div", "c3d-pins");
            stage.insertBefore(pinsLayer, ctx.loadingEl);

            // On-canvas preview of the annotation being placed (dot / highlight).
            var previewEl = el("div", "c3d-pin is-preview");
            var previewMark = el("span", "c3d-pin-mark");
            previewEl.appendChild(previewMark);
            previewEl.style.display = "none";
            pinsLayer.appendChild(previewEl);

            // "Click the model to place…" banner shown while in placement mode.
            var placeHint = el("div", "c3d-place-hint");
            placeHint.appendChild(el("span", "c3d-place-hint-dot"));
            placeHint.appendChild(el("span", null, "Click the model to place your note"));
            var placeCancel = el("button", "c3d-place-hint-cancel", "Cancel");
            placeCancel.type = "button";
            placeHint.appendChild(placeCancel);
            placeHint.hidden = true;
            stage.appendChild(placeHint);

            var popover = el("div", "c3d-popover");
            popover.hidden = true;
            stage.appendChild(popover);
            var addForm = el("div", "c3d-addform");
            addForm.hidden = true;
            stage.appendChild(addForm);

            function sizeOf() {
                var r = stage.getBoundingClientRect();
                return { w: Math.max(160, r.width), h: Math.max(160, r.height) };
            }

            var scene = new THREE.Scene();
            var camera = new THREE.PerspectiveCamera(48, sizeOf().w / sizeOf().h, 0.01, 100000);
            camera.position.set(0, 0, 5);

            var renderer = new THREE.WebGLRenderer({
                canvas: canvas,
                antialias: true,
                alpha: true,
                powerPreference: "high-performance",
                preserveDrawingBuffer: true, // needed for filmstrip thumbnail capture
            });
            renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
            renderer.setSize(sizeOf().w, sizeOf().h, false);
            renderer.outputColorSpace = THREE.SRGBColorSpace;

            var hemi = new THREE.HemisphereLight(0xf4f8ff, 0x141a24, 1.0);
            scene.add(hemi);
            var dir = new THREE.DirectionalLight(0xffffff, 1.4);
            dir.position.set(3, 5, 4);
            scene.add(dir);
            var dir2 = new THREE.DirectionalLight(0xbcd0ff, 0.55);
            dir2.position.set(-4, -2, -3);
            scene.add(dir2);

            // Subtle ground grid for scale (image-4 style).
            var grid = new THREE.GridHelper(10, 20, 0x2a3446, 0x1c2431);
            grid.material.transparent = true;
            grid.material.opacity = 0.5;
            scene.add(grid);

            var controls = new OrbitControls(camera, renderer.domElement);
            controls.enableDamping = true;
            controls.dampingFactor = 0.09;
            controls.rotateSpeed = 0.75;
            controls.zoomSpeed = 0.9;
            controls.autoRotate = true;
            controls.autoRotateSpeed = 1.1;

            var raycaster = new THREE.Raycaster();
            var meshes = [];
            var modelRoot = null;
            var homeCam = camera.position.clone();
            var homeTarget = new THREE.Vector3();
            var presets = []; // { key, pos, target }

            var destroyed = false;
            var rafId = 0;
            var pollTimer = 0;
            var mutating = false;
            var wireframe = false;
            var shading = "shaded";
            var addMode = false;
            var openPinId = null;
            var pendingPoint = null;
            var pinEls = new Map();
            var lastPinsJson = JSON.stringify(state.pins || []);
            var origMats = new Map(); // mesh -> original material (for shading swap)
            var modelMaxDim = 1; // largest bbox dimension, set in frameModel
            // In-progress annotation state (drives the on-canvas preview + the add form).
            var pendingKind = "dot";      // "dot" | "area"
            var pendingStatus = "issue";  // "issue" | "approved"
            var pendingRadius = 0;        // world units

            /* ---- Load the model ---------------------------------------- */
            loadLoaderModule(format)
                .then(function (L) {
                    var loader;
                    if (format === "glb" || format === "gltf") {
                        loader = new L.GLTFLoader();
                        var draco = new L.DRACOLoader();
                        draco.setDecoderPath(DRACO_PATH);
                        loader.setDRACOLoader(draco);
                    } else if (format === "fbx") {
                        loader = new L.FBXLoader();
                    } else if (format === "obj") {
                        loader = new L.OBJLoader();
                    } else if (format === "stl") {
                        loader = new L.STLLoader();
                    } else {
                        loader = new L.PLYLoader();
                    }
                    return new Promise(function (resolve, reject) {
                        loader.load(state.modelUrl, resolve, undefined, reject);
                    });
                })
                .then(function (result) {
                    if (destroyed || ctx.closed) return;
                    var obj, animations = [];
                    if (format === "glb" || format === "gltf") {
                        obj = result.scene || (result.scenes && result.scenes[0]);
                        animations = result.animations || [];
                    } else if (format === "fbx") {
                        obj = result; // Group
                        animations = (result && result.animations) || [];
                    } else if (format === "obj") {
                        obj = result; // Group
                    } else {
                        var geom = result;
                        if (geom.computeVertexNormals && !geom.getAttribute("normal")) {
                            geom.computeVertexNormals();
                        }
                        var mat = new THREE.MeshStandardMaterial({
                            color: 0x9fb3c8, roughness: 0.75, metalness: 0.05,
                        });
                        obj = new THREE.Mesh(geom, mat);
                    }
                    if (!obj) throw new Error("model produced no scene");
                    modelRoot = obj;
                    scene.add(obj);
                    obj.traverse(function (child) {
                        if (child.isMesh) {
                            meshes.push(child);
                            origMats.set(child, child.material);
                        }
                    });
                    frameModel();
                    homeCam.copy(camera.position);
                    homeTarget.copy(controls.target);
                    buildPresets();
                    ctx.loadingEl.hidden = true;
                    ctx.loadingEl.classList.add("is-done");
                    renderDetailRows(ctx.detList, computeStats(obj, animations));
                    renderPins();
                    startLoop();
                    startPolling();
                    // Capture angle thumbnails one frame later (drawing buffer ready).
                    requestAnimationFrame(function () {
                        requestAnimationFrame(function () { captureFilmstrip(); });
                    });
                })
                .catch(function (err) {
                    console.warn("[case-3d] model load failed", err);
                    if (destroyed || ctx.closed) return;
                    ctx.loadingEl.textContent = "";
                    ctx.loadingEl.appendChild(el("span", "c3d-loading-text", "The model failed to load. Download it to view."));
                });

            /* ---- Model stats ------------------------------------------- */
            function computeStats(obj, animations) {
                var verts = 0, faces = 0, maxTex = 0;
                var matSet = new Set(), texSet = new Set(), rigged = false;
                obj.traverse(function (child) {
                    if (child.isSkinnedMesh) rigged = true;
                    if (!child.isMesh || !child.geometry) return;
                    var g = child.geometry;
                    var pos = g.getAttribute && g.getAttribute("position");
                    if (pos) verts += pos.count;
                    if (g.index) faces += g.index.count / 3;
                    else if (pos) faces += pos.count / 3;
                    var mats = Array.isArray(child.material) ? child.material : [child.material];
                    for (var i = 0; i < mats.length; i++) {
                        var m = mats[i];
                        if (!m) continue;
                        matSet.add(m);
                        for (var key in m) {
                            var val = m[key];
                            if (val && val.isTexture) {
                                texSet.add(val);
                                var im = val.image;
                                if (im && im.width) maxTex = Math.max(maxTex, im.width, im.height || 0);
                            }
                        }
                    }
                });
                return {
                    format: String(format).toUpperCase(),
                    vertices: Math.round(verts),
                    faces: Math.round(faces),
                    materials: matSet.size,
                    textures: texSet.size,
                    texRes: describeRes(maxTex),
                    rigged: rigged,
                    animations: (animations && animations.length) || 0,
                    fileSize: state.fileSize || 0,
                };
            }

            /* ---- Auto-frame -------------------------------------------- */
            function frameModel() {
                var box = new THREE.Box3().setFromObject(modelRoot);
                if (box.isEmpty()) return;
                var size = box.getSize(new THREE.Vector3());
                var center = box.getCenter(new THREE.Vector3());
                var maxDim = Math.max(size.x, size.y, size.z) || 1;
                modelMaxDim = maxDim;
                var fov = (camera.fov * Math.PI) / 180;
                var dist = (maxDim / 2) / Math.tan(fov / 2);
                dist *= 1.7;
                camera.near = Math.max(maxDim / 500, 0.001);
                camera.far = maxDim * 500;
                camera.updateProjectionMatrix();
                camera.position.set(center.x + dist * 0.55, center.y + dist * 0.42, center.z + dist * 0.95);
                controls.target.copy(center);
                controls.minDistance = maxDim * 0.05;
                controls.maxDistance = maxDim * 40;
                // Sit the grid just under the model.
                grid.position.set(center.x, box.min.y, center.z);
                grid.scale.setScalar(maxDim / 5);
                controls.update();
            }
            function buildPresets() {
                var c = controls.target.clone();
                var d = homeCam.clone().sub(c).length();
                function mk(key, dx, dy, dz) {
                    var v = new THREE.Vector3(dx, dy, dz).normalize().multiplyScalar(d).add(c);
                    return { key: key, pos: v, target: c.clone() };
                }
                presets = [
                    { key: "Hero", pos: homeCam.clone(), target: c.clone() },
                    mk("Front", 0, 0.05, 1),
                    mk("Side", 1, 0.05, 0.1),
                    mk("Top", 0.05, 1, 0.05),
                ];
            }

            /* ---- Filmstrip thumbnails ---------------------------------- */
            function captureFilmstrip() {
                if (destroyed || ctx.closed || !presets.length) return;
                ctx.filmstrip.textContent = "";
                var savedPos = camera.position.clone();
                var savedTarget = controls.target.clone();
                for (var i = 0; i < presets.length; i++) {
                    var p = presets[i];
                    camera.position.copy(p.pos);
                    controls.target.copy(p.target);
                    camera.lookAt(p.target);
                    renderer.render(scene, camera);
                    var url;
                    try { url = renderer.domElement.toDataURL("image/png"); } catch (e) { url = null; }
                    (function (preset, dataUrl, idx) {
                        var b = el("button", "c3d-film" + (idx === 0 ? " is-active" : ""));
                        b.type = "button";
                        b.setAttribute("aria-label", preset.key + " view");
                        if (dataUrl) {
                            var im = el("img");
                            im.src = dataUrl;
                            im.alt = "";
                            b.appendChild(im);
                        } else {
                            b.appendChild(el("span", "c3d-film-fallback", preset.key));
                        }
                        b.appendChild(el("span", "c3d-film-cap", preset.key));
                        b.addEventListener("click", function () {
                            controls.autoRotate = false;
                            ctx.playBtn.classList.remove("is-active");
                            gotoPreset(preset);
                            var kids = ctx.filmstrip.children;
                            for (var k = 0; k < kids.length; k++) kids[k].classList.remove("is-active");
                            b.classList.add("is-active");
                        });
                        ctx.filmstrip.appendChild(b);
                    })(p, url, i);
                }
                camera.position.copy(savedPos);
                controls.target.copy(savedTarget);
                controls.update();
            }
            function gotoPreset(p) {
                // Short ease to the preset.
                var fromPos = camera.position.clone();
                var fromTarget = controls.target.clone();
                var t0 = null, dur = 420;
                function step(ts) {
                    if (destroyed || ctx.closed) return;
                    if (t0 == null) t0 = ts;
                    var t = Math.min(1, (ts - t0) / dur);
                    var e = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
                    camera.position.lerpVectors(fromPos, p.pos, e);
                    controls.target.lerpVectors(fromTarget, p.target, e);
                    controls.update();
                    if (t < 1) requestAnimationFrame(step);
                }
                requestAnimationFrame(step);
            }

            /* ---- Toolbar wiring ---------------------------------------- */
            function setWire(on) {
                wireframe = !!on;
                ctx.tabView.classList.toggle("is-active", !wireframe);
                ctx.tabWire.classList.toggle("is-active", wireframe);
                applyMaterialMode();
            }
            function applyMaterialMode() {
                for (var i = 0; i < meshes.length; i++) {
                    var mesh = meshes[i];
                    if (shading === "normals") {
                        if (!mesh.__normalMat) mesh.__normalMat = new THREE.MeshNormalMaterial();
                        mesh.material = mesh.__normalMat;
                    } else {
                        mesh.material = origMats.get(mesh);
                    }
                    var m = mesh.material;
                    var mats = Array.isArray(m) ? m : [m];
                    for (var j = 0; j < mats.length; j++) {
                        if (!mats[j]) continue;
                        mats[j].wireframe = wireframe;
                        if (shading === "unlit" && mats[j].emissive !== undefined) {
                            // approximate unlit via flat toneMapped off (kept simple)
                            mats[j].toneMapped = false;
                        }
                    }
                }
            }
            ctx.tabView.addEventListener("click", function () { setWire(false); });
            ctx.tabWire.addEventListener("click", function () { setWire(true); });
            ctx.shadeSel.addEventListener("change", function () {
                shading = ctx.shadeSel.value;
                applyMaterialMode();
            });
            ctx.resetBtn.addEventListener("click", function () {
                controls.autoRotate = false;
                ctx.playBtn.classList.remove("is-active");
                camera.position.copy(homeCam);
                controls.target.copy(homeTarget);
                controls.update();
            });
            ctx.playBtn.addEventListener("click", function () {
                controls.autoRotate = !controls.autoRotate;
                ctx.playBtn.classList.toggle("is-active", controls.autoRotate);
            });
            ctx.addNoteBtn.addEventListener("click", function () { addMode ? setAddMode(false) : enterPlace(null); });
            ctx.okStatus.addEventListener("click", function () { enterPlace("approved"); });
            ctx.badStatus.addEventListener("click", function () { enterPlace("issue"); });
            placeCancel.addEventListener("click", function () { setAddMode(false); });

            // Enter click-to-place mode. No pin is created until the reviewer
            // clicks a point ON the model, fixes "points added unintentionally".
            function enterPlace(status) {
                if (!state.canAnnotate) return;
                if (status) pendingStatus = status;
                setAddMode(true);
            }
            function setAddMode(on) {
                addMode = !!on;
                // Hold the model still so you're not clicking a moving target.
                if (addMode && controls.autoRotate) {
                    controls.autoRotate = false;
                    ctx.playBtn.classList.remove("is-active");
                }
                ctx.addNoteBtn.classList.toggle("is-active", addMode);
                ctx.okStatus.classList.toggle("is-armed", addMode && pendingStatus === "approved");
                ctx.badStatus.classList.toggle("is-armed", addMode && pendingStatus === "issue");
                stage.classList.toggle("c3d-stage--adding", addMode);
                placeHint.hidden = !addMode;
                if (!addMode) hideAddForm();
            }
            // Let the modal's Escape cancel placement instead of closing the modal.
            ctx.escapeHandler = function () {
                if (openPinId) { closePopover(); return true; }
                if (addMode) { setAddMode(false); return true; }
                return false;
            };

            /* ---- Canvas click → place pin ------------------------------ */
            var downX = 0, downY = 0, downT = 0;
            canvas.addEventListener("pointerdown", function (ev) {
                downX = ev.clientX; downY = ev.clientY; downT = Date.now();
            });
            canvas.addEventListener("click", function (ev) {
                var moved = Math.abs(ev.clientX - downX) + Math.abs(ev.clientY - downY);
                if (moved > 6 || Date.now() - downT > 600) return;
                closePopover();
                if (!addMode || !state.canAnnotate) return;
                var rect = canvas.getBoundingClientRect();
                var nx = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
                var ny = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
                raycaster.setFromCamera({ x: nx, y: ny }, camera);
                var hits = raycaster.intersectObjects(meshes, true);
                if (!hits.length) return;
                pendingPoint = hits[0].point.clone();
                openAddForm();
            });

            /* ---- Pins reconcile ---------------------------------------- */
            function renderPins() {
                var seen = {};
                var pins = state.pins || [];
                for (var i = 0; i < pins.length; i++) {
                    var pin = pins[i];
                    if (!pin || pin.id == null) continue;
                    if (!isFiniteNum(pin.x) || !isFiniteNum(pin.y) || !isFiniteNum(pin.z)) continue;
                    var id = String(pin.id);
                    seen[id] = true;
                    var entry = pinEls.get(id);
                    if (!entry) {
                        var wrap = el("div", "c3d-pin");
                        wrap.setAttribute("data-pin-id", id);
                        var mark = el("span", "c3d-pin-mark");
                        var handle = el("button", "c3d-pin-handle");
                        handle.type = "button";
                        handle.setAttribute("aria-label", "Open review note");
                        wrap.appendChild(mark);
                        wrap.appendChild(handle);
                        pinsLayer.appendChild(wrap);
                        entry = { btn: wrap, mark: mark, vec: new THREE.Vector3() };
                        pinEls.set(id, entry);
                        (function (pinId) {
                            handle.addEventListener("click", function (ev) {
                                ev.stopPropagation();
                                openPopover(pinId);
                            });
                        })(id);
                    }
                    entry.vec.set(pin.x, pin.y, pin.z);
                    entry.pin = pin;
                    var approved = pin.status === "approved";
                    var isArea = pin.kind === "area";
                    entry.btn.classList.toggle("is-approved", approved);
                    entry.btn.classList.toggle("is-issue", !approved);
                    entry.btn.classList.toggle("c3d-pin--area", isArea);
                    entry.btn.classList.toggle("c3d-pin--dot", !isArea);
                }
                pinEls.forEach(function (entry, id) {
                    if (!seen[id]) {
                        if (entry.btn.parentNode) entry.btn.parentNode.removeChild(entry.btn);
                        pinEls.delete(id);
                    }
                });
                if (openPinId && !seen[openPinId]) closePopover();
                renderNotes(ctx); // keep sidebar in lock-step
            }

            var projV = new THREE.Vector3();
            function projectToScreen(vec, w, h) {
                projV.copy(vec).project(camera);
                if (projV.z > 1) return null;
                return { x: (projV.x * 0.5 + 0.5) * w, y: (-projV.y * 0.5 + 0.5) * h };
            }
            // Screen-space radius (px) of a world-space radius at a point, so an
            // enlarged dot / highlight tracks perspective as you orbit and zoom.
            function screenRadius(worldRadius, vec, projScale) {
                if (!(worldRadius > 0)) return 0;
                var dist = camera.position.distanceTo(vec) || 0.0001;
                return worldRadius * projScale / dist;
            }
            function positionPins() {
                var w = canvas.clientWidth || stage.clientWidth;
                var h = canvas.clientHeight || stage.clientHeight;
                var projScale = h / (2 * Math.tan((camera.fov * Math.PI / 180) / 2));
                pinEls.forEach(function (entry) {
                    var p = projectToScreen(entry.vec, w, h);
                    if (!p) { entry.btn.style.display = "none"; return; }
                    entry.btn.style.display = "";
                    entry.btn.style.transform = "translate(" + p.x + "px," + p.y + "px)";
                    var pin = entry.pin || {};
                    var minPx = pin.kind === "area" ? 26 : 16;
                    var diam = Math.max(minPx, Math.min(screenRadius(pin.radius, entry.vec, projScale) * 2, 900));
                    if (entry.mark) { entry.mark.style.width = diam + "px"; entry.mark.style.height = diam + "px"; }
                });
                if (openPinId) {
                    var e = pinEls.get(openPinId);
                    if (e) anchorFloat(popover, projectToScreen(e.vec, w, h), w, h);
                }
                if (!addForm.hidden && pendingPoint) {
                    var pp = projectToScreen(pendingPoint, w, h);
                    if (pp) {
                        previewEl.style.display = "";
                        previewEl.style.transform = "translate(" + pp.x + "px," + pp.y + "px)";
                        previewEl.className = "c3d-pin is-preview " +
                            (pendingKind === "area" ? "c3d-pin--area" : "c3d-pin--dot") + " " +
                            (pendingStatus === "approved" ? "is-approved" : "is-issue");
                        var pmin = pendingKind === "area" ? 26 : 16;
                        var pd = Math.max(pmin, Math.min(screenRadius(pendingRadius, pendingPoint, projScale) * 2, 900));
                        previewMark.style.width = pd + "px"; previewMark.style.height = pd + "px";
                    } else previewEl.style.display = "none";
                    anchorFloat(addForm, pp, w, h);
                } else {
                    previewEl.style.display = "none";
                }
            }
            function anchorFloat(node, p, w, h) {
                if (!p) { node.style.display = "none"; return; }
                node.style.display = "";
                var flipX = p.x > w * 0.62, flipY = p.y > h * 0.6;
                node.style.left = p.x + "px";
                node.style.top = p.y + "px";
                node.style.transform =
                    "translate(" + (flipX ? "-100%" : "0") + "," + (flipY ? "-100%" : "14px") + ")" +
                    (flipX ? " translateX(-14px)" : " translateX(14px)");
            }

            /* ---- Popover / add-form ------------------------------------ */
            function openPopover(pinId) {
                var entry = pinEls.get(pinId);
                if (!entry || !entry.pin) return;
                openPinId = pinId;
                hideAddForm();
                var pin = entry.pin;
                popover.textContent = "";
                var approved = pin.status === "approved";
                popover.classList.toggle("is-issue", !approved);
                popover.classList.toggle("is-approved", approved);
                var hd = el("div", "c3d-pop-head");
                hd.appendChild(el("span", "c3d-pop-status", approved ? "Approved" : "Issue"));
                var who = pin.authorName || "Reviewer";
                var when = formatWhen(pin.createdAt);
                hd.appendChild(el("span", "c3d-pop-meta", who + (when ? " - " + when : "")));
                popover.appendChild(hd);
                if (pin.label) popover.appendChild(el("p", "c3d-pop-label", pin.label));
                if (state.canAnnotate) {
                    var acts = el("div", "c3d-pop-acts");
                    var toggle = el("button", "c3d-btn c3d-btn--sm", approved ? "Mark issue" : "Mark approved");
                    toggle.type = "button";
                    toggle.addEventListener("click", function () {
                        mutate({ action: "update", pinId: pin.id, status: approved ? "issue" : "approved" });
                        closePopover();
                    });
                    var rm = el("button", "c3d-btn c3d-btn--sm c3d-btn--danger", "Remove");
                    rm.type = "button";
                    rm.addEventListener("click", function () {
                        mutate({ action: "remove", pinId: pin.id });
                        closePopover();
                    });
                    acts.appendChild(toggle);
                    acts.appendChild(rm);
                    popover.appendChild(acts);
                }
                popover.hidden = false;
            }
            function closePopover() { openPinId = null; popover.hidden = true; }

            function openAddForm() {
                closePopover();
                addForm.textContent = "";
                pendingKind = pendingKind || "dot";

                function syncRadius() {
                    var v = Number(slider.value) || 10;
                    var factor = pendingKind === "area" ? 0.5 : 0.28;
                    pendingRadius = modelMaxDim * (v / 100) * factor;
                }

                var input = el("input", "c3d-addinput");
                input.type = "text";
                input.placeholder = "Describe the issue or note…";
                input.maxLength = 400;
                addForm.appendChild(input);

                // status: issue / approved
                var seg = el("div", "c3d-addseg");
                var issueBtn = el("button", "c3d-addseg-btn is-issue" + (pendingStatus === "issue" ? " is-active" : ""), "Issue");
                issueBtn.type = "button";
                var okBtn = el("button", "c3d-addseg-btn is-approved" + (pendingStatus === "approved" ? " is-active" : ""), "Approved");
                okBtn.type = "button";
                issueBtn.addEventListener("click", function () {
                    pendingStatus = "issue"; issueBtn.classList.add("is-active"); okBtn.classList.remove("is-active");
                });
                okBtn.addEventListener("click", function () {
                    pendingStatus = "approved"; okBtn.classList.add("is-active"); issueBtn.classList.remove("is-active");
                });
                seg.appendChild(issueBtn);
                seg.appendChild(okBtn);
                addForm.appendChild(seg);

                // annotation type: dot / highlight
                var kseg = el("div", "c3d-addseg c3d-addseg--kind");
                var dotBtn = el("button", "c3d-addseg-btn" + (pendingKind === "dot" ? " is-active" : ""), null);
                dotBtn.type = "button";
                dotBtn.appendChild(el("span", "c3d-addseg-swatch c3d-addseg-swatch--dot"));
                dotBtn.appendChild(el("span", null, "Dot"));
                var areaBtn = el("button", "c3d-addseg-btn" + (pendingKind === "area" ? " is-active" : ""), null);
                areaBtn.type = "button";
                areaBtn.appendChild(el("span", "c3d-addseg-swatch c3d-addseg-swatch--area"));
                areaBtn.appendChild(el("span", null, "Highlight"));
                dotBtn.addEventListener("click", function () {
                    pendingKind = "dot"; dotBtn.classList.add("is-active"); areaBtn.classList.remove("is-active");
                    slider.value = "10"; syncRadius();
                });
                areaBtn.addEventListener("click", function () {
                    pendingKind = "area"; areaBtn.classList.add("is-active"); dotBtn.classList.remove("is-active");
                    slider.value = "30"; syncRadius();
                });
                kseg.appendChild(dotBtn);
                kseg.appendChild(areaBtn);
                addForm.appendChild(kseg);

                // size (enlarges the dot / highlight region)
                var sizeRow = el("div", "c3d-addsize");
                sizeRow.appendChild(el("span", "c3d-addsize-label", "Size"));
                var slider = el("input", "c3d-addsize-range");
                slider.type = "range"; slider.min = "1"; slider.max = "100";
                slider.value = String(pendingKind === "area" ? 30 : 10);
                slider.addEventListener("input", syncRadius);
                sizeRow.appendChild(slider);
                addForm.appendChild(sizeRow);
                syncRadius();

                var row = el("div", "c3d-addrow");
                var save = el("button", "c3d-btn c3d-btn--sm c3d-btn--primary", "Add note");
                save.type = "button";
                var cancel = el("button", "c3d-btn c3d-btn--sm", "Cancel");
                cancel.type = "button";
                save.addEventListener("click", function () {
                    if (!pendingPoint) return;
                    var body = { action: "add", pin: {
                        x: pendingPoint.x, y: pendingPoint.y, z: pendingPoint.z,
                        status: pendingStatus, kind: pendingKind, radius: pendingRadius,
                        label: input.value.slice(0, 400),
                    } };
                    hideAddForm();
                    setAddMode(false);
                    mutate(body);
                });
                cancel.addEventListener("click", function () { hideAddForm(); setAddMode(false); });
                row.appendChild(save);
                row.appendChild(cancel);
                addForm.appendChild(row);
                addForm.hidden = false;
                placeHint.hidden = true; // the form supersedes the hint once a point is picked
                try { input.focus(); } catch (e) {}
            }
            function hideAddForm() { addForm.hidden = true; pendingPoint = null; }

            /* ---- Mutations --------------------------------------------- */
            function mutate(body) {
                var snapshot = (state.pins || []).slice();
                if (body.action === "update") {
                    state.pins = snapshot.map(function (p) {
                        return String(p.id) === String(body.pinId) ? Object.assign({}, p, { status: body.status }) : p;
                    });
                    renderPins();
                } else if (body.action === "remove") {
                    state.pins = snapshot.filter(function (p) { return String(p.id) !== String(body.pinId); });
                    renderPins();
                }
                mutating = true;
                var headers = { "Content-Type": "application/json" };
                var token = state.csrfToken || readCsrfMeta();
                if (token) headers["x-csrf-token"] = token;
                fetch(state.endpoint, {
                    method: "POST", credentials: "same-origin", headers: headers,
                    body: JSON.stringify(Object.assign({ messageId: state.messageId }, body)),
                })
                    .then(function (res) { if (!res.ok) throw new Error("HTTP " + res.status); return res.json(); })
                    .then(function (data) {
                        if (!data || data.success !== true || !Array.isArray(data.pins)) throw new Error("bad response");
                        state.pins = data.pins;
                        lastPinsJson = JSON.stringify(state.pins);
                        syncIsland();
                        renderPins();
                    })
                    .catch(function (err) {
                        console.warn("[case-3d] mutation failed", err);
                        state.pins = snapshot;
                        renderPins();
                        showError("Couldn't save that change");
                    })
                    .then(function () { mutating = false; });
            }
            function syncIsland() {
                // Persist the latest pins onto the island so the feed card & a
                // future reopen see the current state.
                try {
                    var island = ctx.rootEl.querySelector("[data-model-state]");
                    if (island) {
                        var s = JSON.parse(island.textContent || "null") || {};
                        s.pins = state.pins;
                        island.textContent = JSON.stringify(s);
                    }
                } catch (e) {}
            }

            /* ---- Poll -------------------------------------------------- */
            function pollPins() {
                if (destroyed || ctx.closed || document.hidden || mutating) return;
                var url = state.endpoint + (state.endpoint.indexOf("?") >= 0 ? "&" : "?") +
                    "messageId=" + encodeURIComponent(state.messageId || "");
                fetch(url, { credentials: "same-origin" })
                    .then(function (res) { if (!res.ok) throw new Error("HTTP " + res.status); return res.json(); })
                    .then(function (data) {
                        if (destroyed || ctx.closed || mutating) return;
                        if (!data || data.success !== true || !Array.isArray(data.pins)) return;
                        var json = JSON.stringify(data.pins);
                        if (json === lastPinsJson) return;
                        lastPinsJson = json;
                        state.pins = data.pins;
                        syncIsland();
                        renderPins();
                    })
                    .catch(function () {});
            }
            function startPolling() {
                if (pollTimer) return;
                pollTimer = setInterval(pollPins, POLL_MS);
            }

            var errorTimer = 0;
            function showError(msg) {
                var toast = stage.querySelector(".c3d-error");
                if (!toast) { toast = el("div", "c3d-error"); stage.appendChild(toast); }
                toast.textContent = msg;
                toast.classList.add("is-shown");
                if (errorTimer) clearTimeout(errorTimer);
                errorTimer = setTimeout(function () { toast.classList.remove("is-shown"); }, 4000);
            }

            /* ---- Observers + loop -------------------------------------- */
            var ro = new ResizeObserver(function () {
                var s = sizeOf();
                camera.aspect = s.w / s.h;
                camera.updateProjectionMatrix();
                renderer.setSize(s.w, s.h, false);
            });
            ro.observe(stage);

            function startLoop() {
                if (rafId) return;
                var frame = function () {
                    if (destroyed) return;
                    rafId = requestAnimationFrame(frame);
                    controls.update();
                    positionPins();
                    renderer.render(scene, camera);
                };
                rafId = requestAnimationFrame(frame);
            }

            function destroy() {
                if (destroyed) return;
                destroyed = true;
                if (rafId) cancelAnimationFrame(rafId);
                if (pollTimer) clearInterval(pollTimer);
                if (errorTimer) clearTimeout(errorTimer);
                try { ro.disconnect(); } catch (e) {}
                try { controls.dispose(); } catch (e) {}
                try {
                    scene.traverse(function (child) {
                        if (child.geometry && child.geometry.dispose) child.geometry.dispose();
                        var m = child.material;
                        if (!m) return;
                        var mats = Array.isArray(m) ? m : [m];
                        for (var k = 0; k < mats.length; k++) {
                            var mat = mats[k];
                            for (var key in mat) {
                                var val = mat[key];
                                if (val && val.isTexture && val.dispose) val.dispose();
                            }
                            if (mat.dispose) mat.dispose();
                        }
                    });
                } catch (e) {}
                try { renderer.dispose(); } catch (e) {}
                pinEls.clear();
            }

            ctx.viewerApi = {
                destroy: destroy,
                mutate: mutate,
                focusPin: function (pinId) {
                    var entry = pinEls.get(String(pinId));
                    if (!entry) return;
                    controls.autoRotate = false;
                    ctx.playBtn.classList.remove("is-active");
                    var to = { pos: entry.vec.clone().add(camera.position.clone().sub(controls.target).setLength(camera.position.distanceTo(controls.target))), target: entry.vec.clone() };
                    gotoPreset(to);
                    openPopover(String(pinId));
                },
            };
            // Now that the viewer exists, re-render notes so their action
            // buttons (Focus / toggle / remove) wire to viewerApi.
            renderNotes(ctx);
        });
    }

    /* ================================================================== *
     * Styles, one guarded, trusted, static <style> block.               *
     * ================================================================== */
    function injectStyles() {
        if (document.getElementById("case-3d-styles")) return;
        var style = document.createElement("style");
        style.id = "case-3d-styles";
        style.textContent = [
            // ---- feed card (blends into the .case-model-review frame) ----
            ".case-3d-card{height:auto;min-height:0;color:#e7edf5;font:13px/1.45 system-ui,-apple-system,'SF Pro Text',Segoe UI,sans-serif}",
            ".case-3d-card-inner{display:flex;gap:13px;padding:13px;align-items:stretch}",
            // Radii here follow the shell's 8/12 scale; 11px and 6px were one-offs.
            ".case-3d-card-thumb{position:relative;flex:0 0 116px;width:116px;height:98px;border-radius:8px;padding:0;",
            "border:1px solid rgba(255,255,255,.08);cursor:pointer;overflow:hidden;display:grid;place-items:center;",
            "background:radial-gradient(120% 120% at 50% 0%,#1e2735 0%,#0e131b 78%)}",
            ".case-3d-card-thumb:hover{border-color:color-mix(in oklab,var(--accent-primary,#78a0ff) 50%,transparent)}",
            ".case-3d-card-poster{width:100%;height:100%;object-fit:cover}",
            ".case-3d-card-glyph{font-size:32px;filter:drop-shadow(0 4px 10px rgba(0,0,0,.5))}",
            ".case-3d-card-badge{position:absolute;top:6px;left:6px;padding:2px 7px;border-radius:8px;",
            "background:rgba(10,14,20,.78);border:1px solid rgba(255,255,255,.14);font-family:inherit;font-weight:700;font-size:10px;line-height:1;letter-spacing:.05em;color:#cfe0ff}",
            ".case-3d-card-info{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:5px}",
            ".case-3d-card-metrics{font-weight:600;color:#e7edf5}",
            ".case-3d-card-notes{font-size:12px;color:#9aa6b4}",
            ".case-3d-card-actions{display:flex;gap:8px;margin-top:8px;flex-wrap:wrap}",
            // Card actions consume the shell's tokens: this block used to hardcode
            // its own blue (#3b6ef6), its own radius (9px), a 12.5px type size and
            // system-ui, a second design system inside a chat message. Sizes now
            // sit on the shared ladder (8/12 radius, 16px inline icon, 13px caption).
            ".case-3d-card-open,.case-3d-card-dl{display:inline-flex;align-items:center;gap:6px;padding:8px 12px;",
            "border-radius:8px;font-family:inherit;font-weight:600;font-size:13px;line-height:1;cursor:pointer;text-decoration:none;border:1px solid transparent}",
            ".case-3d-card-open svg,.case-3d-card-dl svg{width:16px;height:16px}",
            ".case-3d-card-open{background:var(--accent-primary,#3b6ef6);color:var(--button-primary-ink,#fff);border-color:var(--accent-primary,#3b6ef6)}",
            ".case-3d-card-open:hover{filter:brightness(1.06)}",
            ".case-3d-card-open:disabled{opacity:.5;cursor:default;background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.12);color:#9aa6b4;filter:none}",
            ".case-3d-card-dl{background:rgba(255,255,255,.05);color:#dbe4f0;border-color:rgba(255,255,255,.14)}",
            ".case-3d-card-dl:hover{background:rgba(255,255,255,.1)}",
            // fallback (legacy stage path)
            ".case-3d-stage--flat{display:flex;align-items:center;justify-content:center;padding:16px}",
            // ---- modal ----
            "body.c3d-modal-open{overflow:hidden}",
            ".c3d-modal-scrim{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;",
            "padding:24px;background:rgba(6,9,14,.72);backdrop-filter:blur(6px);",
            "font:13px/1.45 system-ui,-apple-system,'SF Pro Text',Segoe UI,sans-serif;color:#e7edf5;",
            "animation:c3dfade .18s ease}",
            "@keyframes c3dfade{from{opacity:0}to{opacity:1}}",
            ".c3d-modal{display:flex;flex-direction:column;width:min(1120px,96vw);height:min(760px,92vh);",
            "border-radius:18px;overflow:hidden;background:#0d1017;border:1px solid rgba(255,255,255,.1);",
            "box-shadow:0 30px 90px rgba(0,0,0,.6)}",
            ".c3d-modal.is-fullscreen{width:98vw;height:96vh}",
            ".c3d-modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;",
            "border-bottom:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.02)}",
            ".c3d-modal-head-id{display:flex;align-items:center;gap:12px;min-width:0}",
            ".c3d-modal-head-icon{display:grid;place-items:center;width:38px;height:38px;border-radius:10px;font-size:19px;",
            "background:linear-gradient(160deg,#1c3a6e,#20304e);border:1px solid rgba(120,160,255,.3)}",
            ".c3d-modal-head-titles{display:flex;flex-direction:column;min-width:0}",
            ".c3d-modal-head-titles strong{font-size:16px;font-weight:700}",
            ".c3d-modal-head-sub{font-size:12px;color:#9aa6b4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
            ".c3d-modal-head-actions{display:flex;align-items:center;gap:8px;flex:none}",
            ".c3d-modal-grid{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 320px}",
            ".c3d-viewer{display:flex;flex-direction:column;min-width:0;min-height:0;border-right:1px solid rgba(255,255,255,.07)}",
            ".c3d-viewer-top{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px}",
            ".c3d-viewer-top-right{display:flex;align-items:center;gap:8px}",
            ".c3d-stage{position:relative;flex:1;min-height:0;overflow:hidden;",
            "background:radial-gradient(130% 130% at 50% 0%,#141b27 0%,#0b0f16 70%);-webkit-user-select:none;user-select:none}",
            ".c3d-stage--adding .c3d-canvas{cursor:crosshair}",
            ".c3d-canvas{display:block;width:100%;height:100%;touch-action:none}",
            ".c3d-viewer-foot{display:flex;align-items:center;gap:10px;padding:10px 14px;border-top:1px solid rgba(255,255,255,.07)}",
            ".c3d-filmstrip{display:flex;gap:8px;margin-left:auto;overflow-x:auto;max-width:62%}",
            ".c3d-film{position:relative;flex:none;width:60px;height:46px;padding:0;border-radius:8px;overflow:hidden;cursor:pointer;",
            "border:1px solid rgba(255,255,255,.12);background:#0b0f16}",
            ".c3d-film img{width:100%;height:100%;object-fit:cover}",
            ".c3d-film.is-active{border-color:#3b6ef6;box-shadow:0 0 0 1px #3b6ef6}",
            ".c3d-film-fallback{display:grid;place-items:center;width:100%;height:100%;font-size:10px;color:#8fa1b5}",
            ".c3d-film-cap{position:absolute;left:0;right:0;bottom:0;font:600 8.5px/1.4 system-ui;text-align:center;",
            "background:linear-gradient(0deg,rgba(0,0,0,.72),transparent);color:#dbe4f0;padding-top:6px}",
            // sidebar
            ".c3d-side{display:flex;flex-direction:column;min-height:0;overflow-y:auto;background:rgba(255,255,255,.015)}",
            ".c3d-side-sec{padding:16px 18px;border-bottom:1px solid rgba(255,255,255,.06)}",
            ".c3d-side-sec--grow{flex:1;min-height:0;display:flex;flex-direction:column}",
            ".c3d-side-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}",
            ".c3d-side-title{margin:0 0 10px;font-size:13px;font-weight:700;letter-spacing:.01em}",
            ".c3d-side-head .c3d-side-title{margin:0}",
            ".c3d-details{margin:0;display:grid;grid-template-columns:auto 1fr;gap:8px 12px;font-size:12.5px}",
            ".c3d-details dt{color:#8b97a6}",
            ".c3d-details dd{margin:0;text-align:right;font-weight:600;font-variant-numeric:tabular-nums}",
            ".c3d-notes{display:flex;flex-direction:column;gap:9px;overflow-y:auto;flex:1;min-height:60px}",
            ".c3d-notes-empty{color:#8b97a6;font-size:12px;line-height:1.5}",
            ".c3d-note{padding:9px 11px;border-radius:10px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.07)}",
            ".c3d-note.is-issue{border-left:3px solid " + COLOR_ISSUE + "}",
            ".c3d-note.is-approved{border-left:3px solid " + COLOR_APPROVED + "}",
            ".c3d-note-top{display:flex;align-items:center;gap:7px;flex-wrap:wrap}",
            ".c3d-note-dot{width:8px;height:8px;border-radius:var(--ds-radius-sm, 3px)}",
            ".c3d-note.is-issue .c3d-note-dot{background:" + COLOR_ISSUE + "}",
            ".c3d-note.is-approved .c3d-note-dot{background:" + COLOR_APPROVED + "}",
            ".c3d-note-status{font:700 10px/1 system-ui;text-transform:uppercase;letter-spacing:.05em}",
            ".c3d-note.is-issue .c3d-note-status{color:" + COLOR_ISSUE + "}",
            ".c3d-note.is-approved .c3d-note-status{color:" + COLOR_APPROVED + "}",
            ".c3d-note-meta{font-size:11px;color:#8b97a6;margin-left:auto}",
            ".c3d-note-label{margin:6px 0 0;font-size:12.5px;color:#e7edf5;white-space:pre-wrap;word-break:break-word}",
            ".c3d-note-acts{display:flex;gap:12px;margin-top:7px}",
            ".c3d-note-link{padding:0;background:none;border:0;color:#8fb2ff;font:600 11.5px system-ui;cursor:pointer}",
            ".c3d-note-link:hover{text-decoration:underline}",
            ".c3d-note-link.is-danger{color:#ff9b9b}",
            ".c3d-status-row{display:flex;gap:9px}",
            ".c3d-status-hint{margin:9px 0 0;font-size:11.5px;color:#8b97a6;line-height:1.4}",
            ".c3d-status-btn{flex:1;display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:10px;border-radius:10px;",
            "font:600 12.5px system-ui;cursor:pointer;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.12);color:#dbe4f0}",
            ".c3d-status-btn svg{width:15px;height:15px}",
            ".c3d-status-btn.is-approved:hover{background:rgba(48,163,108,.16);border-color:" + COLOR_APPROVED + ";color:#7ee0af}",
            ".c3d-status-btn.is-issue:hover{background:rgba(229,72,77,.16);border-color:" + COLOR_ISSUE + ";color:#ffb0b0}",
            // shared buttons
            ".c3d-btn{display:inline-flex;align-items:center;gap:6px;appearance:none;border:1px solid rgba(255,255,255,.14);",
            "border-radius:9px;background:rgba(255,255,255,.05);color:#dbe4f0;font:600 12px/1 system-ui;padding:8px 12px;cursor:pointer}",
            ".c3d-btn svg{width:15px;height:15px}",
            ".c3d-btn:hover{background:rgba(255,255,255,.1)}",
            ".c3d-btn--ghost{background:rgba(255,255,255,.04)}",
            ".c3d-btn--sm{padding:6px 10px;font-size:11.5px}",
            ".c3d-btn--primary{background:#3b6ef6;border-color:#3b6ef6;color:#fff}",
            ".c3d-btn--primary:hover{background:#4d7dff}",
            ".c3d-btn--danger{color:#ffb0b0;border-color:rgba(229,72,77,.4)}",
            ".c3d-btn--danger:hover{background:rgba(229,72,77,.16)}",
            ".c3d-btn.is-active{background:#3b6ef6;border-color:#3b6ef6;color:#fff}",
            ".c3d-iconbtn{display:inline-grid;place-items:center;width:36px;height:36px;border-radius:9px;cursor:pointer;",
            "border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.04);color:#dbe4f0}",
            ".c3d-iconbtn svg{width:18px;height:18px}",
            ".c3d-iconbtn:hover{background:rgba(255,255,255,.1)}",
            ".c3d-iconbtn--sm{width:32px;height:32px}",
            ".c3d-iconbtn.is-active{background:#3b6ef6;border-color:#3b6ef6;color:#fff}",
            ".c3d-seg2{display:inline-flex;padding:3px;border-radius:10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1)}",
            ".c3d-seg2-btn{padding:6px 14px;border:0;border-radius:7px;background:none;color:#9aa6b4;font:600 12px system-ui;cursor:pointer}",
            ".c3d-seg2-btn.is-active{background:#3b6ef6;color:#fff}",
            ".c3d-select{appearance:none;-webkit-appearance:none;padding:7px 28px 7px 11px;border-radius:9px;font:600 12px system-ui;cursor:pointer;",
            "background:rgba(255,255,255,.05) url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%239aa6b4' stroke-width='2'><path d='M6 9l6 6 6-6'/></svg>\") no-repeat right 8px center/14px;",
            "border:1px solid rgba(255,255,255,.12);color:#dbe4f0}",
            // loading
            ".c3d-loading{position:absolute;inset:0;display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center;",
            "color:#aeb9c8;pointer-events:none;transition:opacity .3s ease}",
            ".c3d-loading[hidden],.c3d-loading.is-done{opacity:0;display:none}",
            ".c3d-spinner{width:28px;height:28px;border-radius:var(--ds-radius-sm, 3px);border:2.5px solid rgba(255,255,255,.16);border-top-color:#6ea8fe;animation:c3dspin .8s linear infinite}",
            "@keyframes c3dspin{to{transform:rotate(360deg)}}",
            ".c3d-loading-text{font-size:12.5px;letter-spacing:.02em}",
            // pins
            ".c3d-pins{position:absolute;inset:0;pointer-events:none;overflow:hidden}",
            // container is a 0-size anchor at the projected point; children self-center
            ".c3d-pin{position:absolute;top:0;left:0;width:0;height:0;pointer-events:none;will-change:transform}",
            ".c3d-pin-mark{position:absolute;left:0;top:0;transform:translate(-50%,-50%);border-radius:var(--ds-radius-sm, 3px);box-sizing:border-box;pointer-events:none}",
            ".c3d-pin-handle{position:absolute;left:0;top:0;transform:translate(-50%,-50%);width:15px;height:15px;padding:0;border-radius:var(--ds-radius-sm, 3px);cursor:pointer;",
            "border:2px solid rgba(255,255,255,.95);box-shadow:0 2px 6px rgba(0,0,0,.5),0 0 0 3px rgba(0,0,0,.2);pointer-events:auto;transition:transform .12s ease}",
            ".c3d-pin-handle:hover{transform:translate(-50%,-50%) scale(1.18)}",
            ".c3d-pin.is-issue .c3d-pin-handle{background:" + COLOR_ISSUE + "}",
            ".c3d-pin.is-approved .c3d-pin-handle{background:" + COLOR_APPROVED + "}",
            // dot: a solid, translucent disc that scales with the size slider
            ".c3d-pin--dot .c3d-pin-mark{border:2px solid rgba(255,255,255,.55)}",
            ".c3d-pin--dot.is-issue .c3d-pin-mark{background:rgba(229,72,77,.42)}",
            ".c3d-pin--dot.is-approved .c3d-pin-mark{background:rgba(48,163,108,.42)}",
            // highlight: a hollow, glowing bordered region (the colorizer)
            ".c3d-pin--area .c3d-pin-mark{border-width:2.5px;border-style:solid}",
            ".c3d-pin--area.is-issue .c3d-pin-mark{border-color:" + COLOR_ISSUE + ";background:rgba(229,72,77,.14);box-shadow:0 0 14px rgba(229,72,77,.55),inset 0 0 26px rgba(229,72,77,.2)}",
            ".c3d-pin--area.is-approved .c3d-pin-mark{border-color:" + COLOR_APPROVED + ";background:rgba(48,163,108,.14);box-shadow:0 0 14px rgba(48,163,108,.55),inset 0 0 26px rgba(48,163,108,.2)}",
            ".c3d-pin.is-preview{opacity:.85}.c3d-pin.is-preview .c3d-pin-mark{animation:c3dpulse 1.4s ease-in-out infinite}",
            "@keyframes c3dpulse{0%,100%{opacity:.75}50%{opacity:1}}",
            // placement hint banner
            ".c3d-place-hint{position:absolute;top:14px;left:50%;transform:translateX(-50%);z-index:8;display:flex;align-items:center;gap:9px;",
            "padding:8px 10px 8px 13px;border-radius:11px;background:rgba(16,21,30,.94);border:1px solid rgba(120,160,255,.4);",
            "box-shadow:0 10px 30px rgba(0,0,0,.5);font:600 12.5px system-ui;color:#dbe4f0}",
            ".c3d-place-hint[hidden]{display:none}",
            ".c3d-place-hint-dot{width:9px;height:9px;border-radius:var(--ds-radius-sm, 3px);background:#6ea8fe;box-shadow:0 0 0 4px rgba(110,168,254,.25);animation:c3dpulse 1.2s ease-in-out infinite}",
            ".c3d-place-hint-cancel{border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.05);color:#c3ccd8;border-radius:7px;padding:5px 9px;font:600 11.5px system-ui;cursor:pointer}",
            ".c3d-place-hint-cancel:hover{background:rgba(255,255,255,.1)}",
            ".c3d-status-btn.is-armed{background:#3b6ef6;border-color:#3b6ef6;color:#fff}",
            ".c3d-note-kind{font:700 9.5px/1 system-ui;text-transform:uppercase;letter-spacing:.05em;color:#8fb2ff;border:1px solid rgba(120,160,255,.4);border-radius:5px;padding:2px 5px}",
            ".c3d-popover,.c3d-addform{position:absolute;top:0;left:0;z-index:5;min-width:186px;max-width:264px;padding:11px 13px;border-radius:12px;",
            "background:rgba(16,21,30,.97);backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,.12);box-shadow:0 12px 34px rgba(0,0,0,.55);pointer-events:auto}",
            ".c3d-popover[hidden],.c3d-addform[hidden]{display:none}",
            ".c3d-popover.is-issue{border-top:3px solid " + COLOR_ISSUE + "}",
            ".c3d-popover.is-approved{border-top:3px solid " + COLOR_APPROVED + "}",
            ".c3d-pop-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-bottom:5px}",
            ".c3d-pop-status{font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:.04em}",
            ".c3d-popover.is-issue .c3d-pop-status{color:" + COLOR_ISSUE + "}",
            ".c3d-popover.is-approved .c3d-pop-status{color:" + COLOR_APPROVED + "}",
            ".c3d-pop-meta{font-size:11px;color:#9aa6b4}",
            ".c3d-pop-label{margin:4px 0 8px;font-size:12.5px;white-space:pre-wrap;word-break:break-word}",
            ".c3d-pop-acts,.c3d-addrow{display:flex;gap:6px;margin-top:6px}",
            ".c3d-addinput{width:100%;box-sizing:border-box;padding:8px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.14);",
            "background:rgba(0,0,0,.28);color:#e7edf5;font:13px system-ui}",
            ".c3d-addinput:focus{outline:none;border-color:#6ea8fe}",
            ".c3d-addseg{display:flex;gap:6px;margin:8px 0}",
            ".c3d-addseg-btn{flex:1;padding:6px 8px;border-radius:8px;border:1px solid rgba(255,255,255,.14);background:rgba(0,0,0,.22);color:#c3ccd8;font:600 11px system-ui;cursor:pointer}",
            ".c3d-addseg-btn.is-issue.is-active{background:" + COLOR_ISSUE + ";border-color:" + COLOR_ISSUE + ";color:#fff}",
            ".c3d-addseg-btn.is-approved.is-active{background:" + COLOR_APPROVED + ";border-color:" + COLOR_APPROVED + ";color:#fff}",
            ".c3d-addseg--kind .c3d-addseg-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px}",
            ".c3d-addseg--kind .c3d-addseg-btn.is-active{background:#3b6ef6;border-color:#3b6ef6;color:#fff}",
            ".c3d-addseg-swatch{width:13px;height:13px;border-radius:var(--ds-radius-sm, 3px);flex:none}",
            ".c3d-addseg-swatch--dot{background:rgba(255,255,255,.85);box-shadow:inset 0 0 0 3px rgba(0,0,0,.35)}",
            ".c3d-addseg-swatch--area{background:transparent;border:2px solid rgba(255,255,255,.85)}",
            ".c3d-addsize{display:flex;align-items:center;gap:9px;margin:2px 0 8px}",
            ".c3d-addsize-label{font:600 11px system-ui;color:#9aa6b4;flex:none}",
            ".c3d-addsize-range{flex:1;accent-color:#3b6ef6;height:4px}",
            ".c3d-error{position:absolute;left:50%;bottom:14px;transform:translateX(-50%) translateY(8px);padding:8px 14px;border-radius:10px;",
            "background:rgba(229,72,77,.95);color:#fff;font:600 12px system-ui;box-shadow:0 8px 24px rgba(0,0,0,.4);opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;z-index:9}",
            ".c3d-error.is-shown{opacity:1;transform:translateX(-50%) translateY(0)}",
            // responsive
            "@media (max-width:820px){.c3d-modal-grid{grid-template-columns:1fr;grid-template-rows:minmax(0,1fr) auto}",
            ".c3d-side{max-height:42%;border-top:1px solid rgba(255,255,255,.08)}.c3d-viewer{border-right:0}",
            ".c3d-filmstrip{max-width:48%}}",
            "@media (max-width:520px){.case-3d-card-inner{flex-direction:column}.case-3d-card-thumb{width:100%;flex-basis:auto;height:130px}}",
        ].join("");
        (document.head || document.documentElement).appendChild(style);
    }

    /* ================================================================== *
     * Public API + bootstrap                                              *
     * ================================================================== */
    window.VinCase3D = { hydrateAll: hydrateAll, hydrate: hydrate };

    function boot() {
        injectStyles();
        hydrateAll(document);
    }
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot);
    } else {
        boot();
    }
})();
