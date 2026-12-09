/**
 * VinConceptPad, a reusable, re-editable "conceptualizer" drawing/mockup engine.
 *
 * A standalone, build-step-free browser module (plain ES5-ish JS in an IIFE)
 * that mounts a professional mini design tool inside any container and exposes a
 * compact, serializable, fully re-editable scene. Layout mirrors a real design
 * app: a tool toolbar, a left rail (Layers + Canvas settings), a dotted-grid
 * canvas with pan/zoom, and a right rail (Quick shapes + Templates + Notes).
 *
 * CORE PRINCIPLE: the SCENE is the live state. Rendering = replay ops per layer
 * onto that layer's own <canvas>. Editing = push/pop ops. Undo/redo and
 * getScene() are therefore trivial and concepts stay fully re-editable, we
 * never treat rasterized ImageData as the source of truth.
 *
 * All user/text content is placed with createElement + textContent / ctx.fillText
 * (never innerHTML), so the renderer is XSS-safe by construction. The only HTML we
 * inject is one trusted, static, scoped <style> block.
 *
 * Public API:
 *   window.VinConceptPad = { mount(container, opts) => handle }
 * The handle exposes getScene/loadScene/exportPngBlob/exportPngDataUrl/
 * getDimensions/getNote/setNote/clear/destroy (kept stable for callers).
 *
 * @global VinConceptPad
 */
/* global window, document, Image, FileReader, Blob, atob, Uint8Array, ResizeObserver, getComputedStyle, setTimeout */
(function () {
    "use strict";

    var MAX_LAYERS = 24;
    var MAX_POINTS = 4000; // per stroke (x,y pairs => MAX_POINTS points)
    var MAX_IMAGES = 12;
    var DECIMATE = 2; // min scene-px delta between stored freehand points
    var TEXT_FONT =
        'system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif';
    var SWATCHES = [
        "#0f1115", "#4b5563", "#94a3b8", "#ffffff", "#e5484d",
        "#f5a524", "#22c55e", "#3b6ef6", "#8b5cf6"
    ];
    var TOOLS = [
        ["select", "Select"], ["brush", "Brush"], ["eraser", "Eraser"],
        ["line", "Line"], ["rect", "Rect"], ["ellipse", "Oval"], ["text", "Text"]
    ];

    var STYLE_ID = "vcp-styles";
    var STYLE_CSS =
        ".vcp-root{--vcp-accent:#3b6ef6;--vcp-panel:#12161d;--vcp-panel-2:#0d1117;" +
        "--vcp-border:rgba(255,255,255,.09);--vcp-border-2:rgba(255,255,255,.14);" +
        "--vcp-text:#e7edf5;--vcp-muted:#93a1b3;display:flex;flex-direction:column;gap:10px;" +
        "width:100%;height:100%;min-height:0;box-sizing:border-box;color:var(--vcp-text);" +
        "font-family:" + TEXT_FONT + ";font-size:13px;-webkit-user-select:none;user-select:none;}" +
        ".vcp-root *{box-sizing:border-box;}" +
        /* toolbar */
        ".vcp-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;" +
        "border:1px solid var(--vcp-border);border-radius:12px;background:var(--vcp-panel);}" +
        ".vcp-group{display:flex;align-items:center;gap:4px;}" +
        ".vcp-sep{width:1px;align-self:stretch;min-height:24px;margin:0 3px;background:var(--vcp-border);}" +
        ".vcp-btn{display:inline-flex;align-items:center;gap:6px;appearance:none;-webkit-appearance:none;" +
        "border:1px solid transparent;background:transparent;color:var(--vcp-text);border-radius:9px;" +
        "padding:7px 11px;font-size:12.5px;font-weight:600;line-height:1;cursor:pointer;white-space:nowrap;}" +
        ".vcp-btn:hover{background:rgba(255,255,255,.06);}" +
        ".vcp-btn:disabled{opacity:.4;cursor:default;}" +
        ".vcp-btn svg{width:16px;height:16px;flex:none;}" +
        ".vcp-btn.is-active{background:var(--vcp-accent);color:#fff;}" +
        ".vcp-tool{flex-direction:column;gap:3px;min-width:52px;padding:6px 8px;font-size:11px;}" +
        ".vcp-tool svg{width:18px;height:18px;}" +
        ".vcp-swatch{width:22px;height:22px;padding:0;border-radius:7px;cursor:pointer;" +
        "border:1px solid rgba(255,255,255,.28);}" +
        ".vcp-swatch.is-active{box-shadow:0 0 0 2px var(--vcp-accent);}" +
        ".vcp-color{width:28px;height:28px;padding:0;border:1px solid rgba(255,255,255,.28);" +
        "border-radius:7px;background:transparent;cursor:pointer;}" +
        ".vcp-range{width:120px;accent-color:var(--vcp-accent);}" +
        ".vcp-label{font-size:11px;color:var(--vcp-muted);letter-spacing:.02em;}" +
        ".vcp-num{min-width:26px;text-align:center;font-variant-numeric:tabular-nums;color:var(--vcp-text);" +
        "background:rgba(255,255,255,.05);border:1px solid var(--vcp-border);border-radius:7px;padding:5px 8px;}" +
        ".vcp-switch{display:inline-flex;align-items:center;gap:8px;font-size:12px;color:var(--vcp-muted);cursor:pointer;}" +
        ".vcp-switch input{appearance:none;-webkit-appearance:none;width:34px;height:19px;border-radius:var(--ds-radius-sm, 3px);" +
        "background:rgba(255,255,255,.14);position:relative;cursor:pointer;transition:background .15s;flex:none;}" +
        ".vcp-switch input:checked{background:var(--vcp-accent);}" +
        ".vcp-switch input::after{content:'';position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:var(--ds-radius-sm, 3px);" +
        "background:#fff;transition:transform .15s;}" +
        ".vcp-switch input:checked::after{transform:translateX(15px);}" +
        /* main grid */
        ".vcp-main{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:236px minmax(0,1fr) 236px;gap:10px;}" +
        ".vcp-rail{display:flex;flex-direction:column;gap:10px;min-height:0;overflow-y:auto;}" +
        ".vcp-card{border:1px solid var(--vcp-border);border-radius:12px;background:var(--vcp-panel);padding:12px;}" +
        ".vcp-card-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;}" +
        ".vcp-card-title{font-size:12px;font-weight:700;letter-spacing:.02em;}" +
        ".vcp-mini{padding:5px 8px;font-size:11px;border-radius:8px;border:1px solid var(--vcp-border);" +
        "background:rgba(255,255,255,.04);color:var(--vcp-text);font-weight:600;cursor:pointer;}" +
        ".vcp-mini:hover{background:rgba(255,255,255,.09);}" +
        ".vcp-mini:disabled{opacity:.4;cursor:default;}" +
        /* layers */
        ".vcp-layers{display:flex;flex-direction:column;gap:6px;}" +
        ".vcp-layer{display:flex;flex-direction:column;gap:6px;padding:9px;border:1px solid var(--vcp-border);" +
        "border-radius:10px;background:var(--vcp-panel-2);}" +
        ".vcp-layer.is-active{border-color:var(--vcp-accent);box-shadow:inset 0 0 0 1px var(--vcp-accent);}" +
        ".vcp-layer-top{display:flex;align-items:center;gap:6px;}" +
        ".vcp-eye{width:26px;height:26px;flex:none;display:grid;place-items:center;border-radius:7px;cursor:pointer;" +
        "border:1px solid var(--vcp-border);background:rgba(255,255,255,.03);color:var(--vcp-muted);}" +
        ".vcp-eye.is-on{color:var(--vcp-accent);}" +
        ".vcp-eye svg{width:15px;height:15px;}" +
        ".vcp-layer-name{flex:1;min-width:0;text-align:left;background:none;border:0;color:var(--vcp-text);font:600 12.5px system-ui;" +
        "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;padding:4px 0;}" +
        ".vcp-layer-pct{font-size:11px;color:var(--vcp-muted);font-variant-numeric:tabular-nums;flex:none;}" +
        ".vcp-layer-ops{display:flex;gap:5px;}" +
        ".vcp-layer-ops .vcp-mini{flex:1;text-align:center;padding:5px 4px;}" +
        /* canvas centre */
        ".vcp-center{display:flex;flex-direction:column;min-width:0;min-height:0;position:relative;" +
        "border:1px solid var(--vcp-border);border-radius:12px;overflow:hidden;background:var(--vcp-panel-2);}" +
        ".vcp-viewport{flex:1 1 auto;min-height:0;position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;" +
        "background:radial-gradient(120% 120% at 50% -10%,#141924 0%,#0b0e14 70%);}" +
        ".vcp-stage{position:relative;overflow:visible;border-radius:6px;touch-action:none;cursor:crosshair;" +
        "transform-origin:center center;box-shadow:0 18px 60px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.06);}" +
        ".vcp-grid{position:absolute;inset:0;z-index:0;pointer-events:none;opacity:0;" +
        "background-image:radial-gradient(rgba(90,105,130,.5) 1px,transparent 1px);background-size:22px 22px;}" +
        ".vcp-stage.is-grid .vcp-grid{opacity:.5;}" +
        ".vcp-stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block;}" +
        ".vcp-overlay{z-index:900;pointer-events:none;}" +
        ".vcp-stage.is-pan{cursor:grab;}" +
        ".vcp-stage.is-panning{cursor:grabbing;}" +
        ".vcp-stage.is-select{cursor:default;}" +
        ".vcp-textin{position:absolute;z-index:950;background:rgba(255,255,255,.9);" +
        "border:1px dashed var(--vcp-accent);border-radius:4px;padding:1px 4px;margin:0;" +
        "font-family:" + TEXT_FONT + ";line-height:1.1;outline:none;min-width:40px;color:#111;}" +
        ".vcp-zoombar{position:absolute;left:12px;bottom:12px;z-index:20;display:flex;align-items:center;gap:2px;" +
        "padding:4px;border-radius:11px;background:rgba(13,17,23,.86);border:1px solid var(--vcp-border);" +
        "box-shadow:0 6px 20px rgba(0,0,0,.4);backdrop-filter:blur(6px);}" +
        ".vcp-zoombtn{width:30px;height:30px;display:grid;place-items:center;border:0;border-radius:8px;background:none;" +
        "color:var(--vcp-text);cursor:pointer;font-size:15px;}" +
        ".vcp-zoombtn:hover{background:rgba(255,255,255,.08);}" +
        ".vcp-zoombtn.is-active{background:var(--vcp-accent);color:#fff;}" +
        ".vcp-zoombtn svg{width:16px;height:16px;}" +
        ".vcp-zoomval{min-width:46px;text-align:center;font-size:12px;font-variant-numeric:tabular-nums;color:var(--vcp-muted);}" +
        /* quick shapes */
        ".vcp-shapes{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;}" +
        ".vcp-shape{aspect-ratio:1;display:grid;place-items:center;border:1px solid var(--vcp-border);border-radius:9px;" +
        "background:rgba(255,255,255,.03);color:var(--vcp-text);cursor:pointer;}" +
        ".vcp-shape:hover{background:rgba(255,255,255,.09);border-color:var(--vcp-border-2);}" +
        ".vcp-shape svg{width:22px;height:22px;}" +
        /* templates */
        ".vcp-tpls{display:grid;grid-template-columns:1fr 1fr;gap:8px;}" +
        ".vcp-tpl{display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--vcp-border);border-radius:10px;" +
        "background:rgba(255,255,255,.03);color:var(--vcp-text);cursor:pointer;text-align:center;}" +
        ".vcp-tpl:hover{background:rgba(255,255,255,.08);border-color:var(--vcp-accent);}" +
        ".vcp-tpl-thumb{aspect-ratio:16/10;border-radius:6px;background:#0b0e14;display:grid;place-items:center;color:var(--vcp-muted);}" +
        ".vcp-tpl-thumb svg{width:70%;height:70%;}" +
        ".vcp-tpl-name{font-size:11px;font-weight:600;}" +
        /* notes + canvas settings */
        ".vcp-notes{width:100%;min-height:90px;resize:vertical;border-radius:10px;border:1px solid var(--vcp-border);" +
        "background:var(--vcp-panel-2);color:var(--vcp-text);padding:10px;font:13px/1.5 " + TEXT_FONT + ";}" +
        ".vcp-notes:focus{outline:none;border-color:var(--vcp-accent);}" +
        ".vcp-setrow{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;}" +
        ".vcp-setrow:last-child{margin-bottom:0;}" +
        ".vcp-setrow>span{font-size:12px;color:var(--vcp-muted);}" +
        "@media(max-width:900px){.vcp-main{grid-template-columns:1fr;grid-template-rows:auto minmax(220px,1fr) auto;}" +
        ".vcp-rail{flex-direction:row;overflow-x:auto;}.vcp-rail .vcp-card{min-width:210px;}.vcp-range{width:88px;}}";

    function injectStyle() {
        try {
            var head = document.head || document.getElementsByTagName("head")[0];
            if (!head || head.getAttribute("data-" + STYLE_ID) === "1") return;
            var style = document.createElement("style");
            style.setAttribute("data-vcp", STYLE_ID);
            style.appendChild(document.createTextNode(STYLE_CSS));
            head.appendChild(style);
            head.setAttribute("data-" + STYLE_ID, "1");
        } catch (e) { /* non-fatal */ }
    }

    /* ---- tiny DOM builder (textContent only, never innerHTML) ---- */
    function el(tag, attrs, kids) {
        var node = document.createElement(tag);
        if (attrs) {
            for (var k in attrs) {
                if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
                var v = attrs[k];
                if (v == null) continue;
                if (k === "class") node.className = v;
                else if (k === "text") node.textContent = v;
                else if (k === "style") node.setAttribute("style", v);
                else if (k.slice(0, 2) === "on" && typeof v === "function") {
                    node.addEventListener(k.slice(2).toLowerCase(), v);
                } else node.setAttribute(k, v);
            }
        }
        if (kids != null) {
            var list = (kids && kids.push) ? kids : [kids];
            for (var i = 0; i < list.length; i++) {
                var c = list[i];
                if (c == null) continue;
                node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
            }
        }
        return node;
    }
    function svg(paths, opts) {
        var ns = "http://www.w3.org/2000/svg";
        var s = document.createElementNS(ns, "svg");
        s.setAttribute("viewBox", "0 0 24 24");
        s.setAttribute("fill", "none");
        s.setAttribute("aria-hidden", "true");
        var sw = (opts && opts.sw) || "1.8";
        for (var i = 0; i < paths.length; i++) {
            var d = paths[i], node;
            if (typeof d === "string") {
                node = document.createElementNS(ns, "path");
                node.setAttribute("d", d);
            } else {
                node = document.createElementNS(ns, d.tag);
                for (var a in d) {
                    if (a === "tag" || !Object.prototype.hasOwnProperty.call(d, a)) continue;
                    node.setAttribute(a, d[a]);
                }
            }
            node.setAttribute("stroke", "currentColor");
            node.setAttribute("stroke-width", sw);
            node.setAttribute("stroke-linecap", "round");
            node.setAttribute("stroke-linejoin", "round");
            s.appendChild(node);
        }
        return s;
    }

    /* ---- numeric / value helpers ---- */
    function num(v, lo, hi, dflt) {
        v = Number(v);
        if (!isFinite(v)) return dflt;
        if (lo != null && v < lo) v = lo;
        if (hi != null && v > hi) v = hi;
        return v;
    }
    function toInt(v, dflt) {
        var n = Math.round(Number(v));
        return isFinite(n) ? n : (dflt || 0);
    }
    function colorOr(c) {
        return (typeof c === "string" && c) ? c : "#111111";
    }
    function genId() {
        return "l_" + Math.random().toString(36).slice(2, 9) +
            Date.now().toString(36).slice(-3);
    }
    function clampInt(v, lo, hi, dflt) {
        var n = Math.round(Number(v));
        if (!isFinite(n)) return dflt;
        if (n < lo) n = lo;
        if (n > hi) n = hi;
        return n;
    }

    function readAccent() {
        try {
            var cs = getComputedStyle(document.documentElement);
            var a = (cs.getPropertyValue("--ds-accent") || "").trim();
            if (a) return a;
            var b = (cs.getPropertyValue("--accent-primary") || "").trim();
            if (b) return b;
        } catch (e) { /* ignore */ }
        return "#3b6ef6";
    }

    function dataUrlToBlob(dataUrl) {
        try {
            var parts = String(dataUrl).split(",");
            var meta = parts[0] || "";
            var mime = (meta.match(/data:([^;]+)/) || [])[1] || "image/png";
            var bin = atob(parts[1] || "");
            var arr = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            return new Blob([arr], { type: mime });
        } catch (e) { return null; }
    }

    /* ---- scene sanitation (pure data; no canvas refs) ---- */
    function sanitizeOp(o) {
        if (!o || typeof o !== "object") return null;
        var i;
        switch (o.t) {
            case "stroke": {
                var pts = [];
                var src = o.points;
                if (src && src.push) {
                    for (i = 0; i + 1 < src.length && pts.length / 2 < MAX_POINTS; i += 2) {
                        pts.push(toInt(src[i]), toInt(src[i + 1]));
                    }
                }
                if (pts.length < 2) return null;
                return {
                    t: "stroke", color: colorOr(o.color), size: num(o.size, 1, 256, 8),
                    alpha: num(o.alpha, 0, 1, 1), erase: !!o.erase, points: pts
                };
            }
            case "line":
                return {
                    t: "line", color: colorOr(o.color), size: num(o.size, 1, 256, 4),
                    x1: toInt(o.x1), y1: toInt(o.y1), x2: toInt(o.x2), y2: toInt(o.y2)
                };
            case "rect":
                return {
                    t: "rect", color: colorOr(o.color), size: num(o.size, 1, 256, 4),
                    fill: !!o.fill, x: toInt(o.x), y: toInt(o.y), w: toInt(o.w), h: toInt(o.h),
                    radius: num(o.radius, 0, 512, 0)
                };
            case "ellipse":
                return {
                    t: "ellipse", color: colorOr(o.color), size: num(o.size, 1, 256, 4),
                    fill: !!o.fill, x: toInt(o.x), y: toInt(o.y), w: toInt(o.w), h: toInt(o.h)
                };
            case "text": {
                var txt = (o.text == null) ? "" : String(o.text);
                if (!txt) return null;
                return {
                    t: "text", color: colorOr(o.color), px: num(o.px, 4, 512, 16),
                    x: toInt(o.x), y: toInt(o.y), text: txt.slice(0, 2000)
                };
            }
            case "image": {
                if (!o.src || typeof o.src !== "string") return null;
                if (/^\s*(javascript|vbscript):/i.test(o.src)) return null; // block script URLs
                return {
                    t: "image", src: o.src, x: toInt(o.x), y: toInt(o.y),
                    w: Math.max(1, toInt(o.w, 1)), h: Math.max(1, toInt(o.h, 1)),
                    opacity: num(o.opacity, 0, 1, 1)
                };
            }
            default:
                return null; // unknown op type => skip
        }
    }

    function sanitizeScene(s, wDef, hDef, paperDef) {
        if (!s || typeof s !== "object") return null;
        var outLayers = [];
        var src = (s.layers && s.layers.push) ? s.layers : [];
        for (var i = 0; i < src.length && outLayers.length < MAX_LAYERS; i++) {
            var sl = src[i] || {};
            var ops = [];
            var so = (sl.ops && sl.ops.push) ? sl.ops : [];
            for (var j = 0; j < so.length; j++) {
                var op = sanitizeOp(so[j]);
                if (op) ops.push(op);
            }
            outLayers.push({
                id: (typeof sl.id === "string" && sl.id) ? sl.id : genId(),
                name: (typeof sl.name === "string" && sl.name)
                    ? sl.name.slice(0, 60) : ("Layer " + (outLayers.length + 1)),
                visible: sl.visible !== false,
                opacity: num(sl.opacity, 0, 1, 1),
                ops: ops
            });
        }
        if (!outLayers.length) {
            outLayers.push({ id: genId(), name: "Layer 1", visible: true, opacity: 1, ops: [] });
        }
        return {
            v: 1,
            width: clampInt(s.width, 1, 8192, wDef),
            height: clampInt(s.height, 1, 8192, hDef),
            paper: (typeof s.paper === "string" && s.paper) ? s.paper : paperDef,
            grid: s.grid !== false,
            note: (typeof s.note === "string") ? s.note.slice(0, 4000) : "",
            layers: outLayers
        };
    }

    /* =========================================================================
     * mount
     * ========================================================================= */
    function mount(container, opts) {
        opts = opts || {};
        injectStyle();

        var width = clampInt(opts.width, 1, 8192, 1120);
        var height = clampInt(opts.height, 1, 8192, 720);
        var paper = (typeof opts.paper === "string" && opts.paper) ? opts.paper : "#ffffff";
        var accent = (typeof opts.accent === "string" && opts.accent) ? opts.accent : readAccent();
        var onChange = (typeof opts.onChange === "function") ? opts.onChange : null;

        // No-op handle when there is nowhere to mount.
        if (!container || typeof container.appendChild !== "function") {
            var fallback = sanitizeScene(opts.scene, width, height, paper) ||
                { v: 1, width: width, height: height, paper: paper, grid: true, note: "", layers: [{ id: genId(), name: "Layer 1", visible: true, opacity: 1, ops: [] }] };
            return {
                getScene: function () { return JSON.parse(JSON.stringify(fallback)); },
                loadScene: function () { },
                exportPngBlob: function () { return Promise.resolve(null); },
                exportPngDataUrl: function () { return ""; },
                getNote: function () { return fallback.note || ""; },
                setNote: function () { },
                clear: function () { },
                destroy: function () { },
                getDimensions: function () { return { width: width, height: height }; }
            };
        }

        // Cap DPR at 2, 3x on a 1120x720 board makes each layer canvas ~7MP and
        // introduced the "slow white screen" on open.
        var dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));

        /* ---------- live state ---------- */
        var layers = [];          // { id, name, visible, opacity, ops, canvas, ctx }
        var active = null;        // active layer object
        var history = [];         // commit order: layer ids
        var redoStack = [];       // { layerId, op }
        var images = {};          // src -> { img, ready, broken }
        var tool = "select";
        var color = "#0f1115";
        var size = 4;
        var fill = false;
        var gridOn = true;
        var note = "";
        var hovering = false;
        var textInput = null;
        var destroyed = false;
        var zoom = 1;
        var pan = { x: 0, y: 0 };
        var sel = null;           // { layerId, index } selected op for the Select tool

        var draw = { active: false, tool: null, layer: null, op: null, start: null, last: null, pid: null };
        var panDrag = null;       // { startX, startY, panX, panY }
        var moveDrag = null;      // { op, layer, startPt, orig }

        /* ---------- DOM: toolbar ---------- */
        var root = el("div", { class: "vcp-root" });
        root.style.setProperty("--vcp-accent", accent);

        var toolbar = el("div", { class: "vcp-toolbar" });

        var TOOL_ICONS = {
            select: [{ tag: "path", d: "M5 3l6 15 2-6 6-2L5 3z" }],
            brush: ["M4 20c2-1 3-3 4-5", "M14 6l4 4-8 8-4 1 1-4 7-9z"],
            eraser: ["M8 20H20", "M14 4l6 6-8 8H8l-4-4 10-10z"],
            line: ["M5 19L19 5"],
            rect: [{ tag: "rect", x: "4", y: "6", width: "16", height: "12", rx: "1.5" }],
            ellipse: [{ tag: "ellipse", cx: "12", cy: "12", rx: "8", ry: "6" }],
            text: ["M6 5h12", "M12 5v14", "M9 19h6"],
            image: [{ tag: "rect", x: "4", y: "5", width: "16", height: "14", rx: "2" }, "M4 15l4-4 4 4 3-3 5 5", { tag: "circle", cx: "9", cy: "9.5", r: "1.4" }]
        };
        var toolBtns = {};
        var toolGroup = el("div", { class: "vcp-group" });
        TOOLS.forEach(function (pair) {
            var b = el("button", {
                type: "button", class: "vcp-btn vcp-tool", title: pair[1],
                onclick: function () { setTool(pair[0]); }
            }, [svg(TOOL_ICONS[pair[0]] || []), el("span", { text: pair[1] })]);
            toolBtns[pair[0]] = b;
            toolGroup.appendChild(b);
        });
        var fileInput = el("input", { type: "file", accept: "image/*", style: "display:none" });
        var imageBtn = el("button", {
            type: "button", class: "vcp-btn vcp-tool", title: "Image",
            onclick: function () { fileInput.value = ""; fileInput.click(); }
        }, [svg(TOOL_ICONS.image), el("span", { text: "Image" })]);
        toolGroup.appendChild(imageBtn);

        var swatchGroup = el("div", { class: "vcp-group" });
        var swatchBtns = [];
        SWATCHES.forEach(function (c) {
            var s = el("button", { type: "button", class: "vcp-swatch", title: c });
            s.style.background = c;
            s.setAttribute("aria-label", c);
            s.addEventListener("click", function () { setColor(c); });
            swatchBtns.push(s);
            swatchGroup.appendChild(s);
        });
        var colorInput = el("input", { type: "color", class: "vcp-color", value: "#0f1115" });
        colorInput.addEventListener("input", function () { setColor(colorInput.value); });
        swatchGroup.appendChild(colorInput);

        var sizeInput = el("input", { type: "range", class: "vcp-range", min: "1", max: "64", value: String(size) });
        var sizeNum = el("span", { class: "vcp-num", text: String(size) });
        sizeInput.addEventListener("input", function () {
            size = clampInt(sizeInput.value, 1, 64, 4);
            sizeNum.textContent = String(size);
        });
        var sizeGroup = el("div", { class: "vcp-group" }, [
            el("span", { class: "vcp-label", text: "Size" }), sizeInput, sizeNum
        ]);

        var fillBtn = el("button", {
            type: "button", class: "vcp-btn", text: "Fill",
            onclick: function () { fill = !fill; fillBtn.classList.toggle("is-active", fill); }
        });

        var undoBtn = el("button", { type: "button", class: "vcp-btn", title: "Undo", onclick: undo },
            [svg(["M9 7L4 12l5 5", "M4 12h11a5 5 0 0 1 0 10h-3"]), el("span", { text: "Undo" })]);
        var redoBtn = el("button", { type: "button", class: "vcp-btn", title: "Redo", onclick: redo },
            [svg(["M15 7l5 5-5 5", "M20 12H9a5 5 0 0 0 0 10h3"]), el("span", { text: "Redo" })]);
        var clearBtn = el("button", { type: "button", class: "vcp-btn", text: "Clear", onclick: clearScene });

        toolbar.appendChild(toolGroup);
        toolbar.appendChild(el("div", { class: "vcp-sep" }));
        toolbar.appendChild(swatchGroup);
        toolbar.appendChild(el("div", { class: "vcp-sep" }));
        toolbar.appendChild(sizeGroup);
        toolbar.appendChild(fillBtn);
        toolbar.appendChild(el("div", { class: "vcp-sep" }));
        toolbar.appendChild(el("div", { class: "vcp-group" }, [undoBtn, redoBtn, clearBtn]));

        /* ---------- DOM: main 3-column ---------- */
        var main = el("div", { class: "vcp-main" });

        // left rail: layers + canvas settings
        var layersBar = el("div", { class: "vcp-layers" });
        var addLayerBtn = el("button", { type: "button", class: "vcp-mini", text: "＋ Add layer", onclick: addLayer });
        var layersCard = el("div", { class: "vcp-card" }, [
            el("div", { class: "vcp-card-head" }, [el("span", { class: "vcp-card-title", text: "Layers" }), addLayerBtn]),
            layersBar
        ]);

        var bgInput = el("input", { type: "color", class: "vcp-color", value: paper });
        bgInput.addEventListener("input", function () { setPaper(bgInput.value); });
        var gridToggle = el("input", { type: "checkbox" });
        gridToggle.checked = gridOn;
        gridToggle.addEventListener("change", function () { setGrid(gridToggle.checked); });
        var settingsCard = el("div", { class: "vcp-card" }, [
            el("div", { class: "vcp-card-head" }, [el("span", { class: "vcp-card-title", text: "Canvas settings" })]),
            el("div", { class: "vcp-setrow" }, [el("span", { text: "Background" }), bgInput]),
            el("label", { class: "vcp-setrow" }, [el("span", { text: "Grid" }),
                el("span", { class: "vcp-switch" }, [gridToggle])])
        ]);
        var leftRail = el("div", { class: "vcp-rail" }, [layersCard, settingsCard]);

        // centre: viewport + stage + zoombar
        var center = el("div", { class: "vcp-center" });
        var viewport = el("div", { class: "vcp-viewport" });
        var stage = el("div", { class: "vcp-stage is-grid" });
        stage.style.background = paper;
        var gridLayer = el("div", { class: "vcp-grid" });
        stage.appendChild(gridLayer);
        viewport.appendChild(stage);
        center.appendChild(viewport);

        var overlay = el("canvas", { class: "vcp-overlay" });
        var overlayCtx = overlay.getContext("2d");

        var zoomVal = el("span", { class: "vcp-zoomval", text: "100%" });
        var panBtn = el("button", { type: "button", class: "vcp-zoombtn", title: "Pan", onclick: function () { setTool(tool === "hand" ? "select" : "hand"); } },
            [svg(["M8 13V6a1.5 1.5 0 0 1 3 0v5", "M11 11V4.5a1.5 1.5 0 0 1 3 0V11", "M14 11V6.5a1.5 1.5 0 0 1 3 0V13c0 4-2 7-6 7-3 0-4-1-6-4l-2-3a1.6 1.6 0 0 1 2.6-1.8L8 13"])]);
        var zoomOut = el("button", { type: "button", class: "vcp-zoombtn", text: "−", title: "Zoom out", onclick: function () { setZoom(zoom / 1.2); } });
        var zoomIn = el("button", { type: "button", class: "vcp-zoombtn", text: "+", title: "Zoom in", onclick: function () { setZoom(zoom * 1.2); } });
        var zoomFit = el("button", { type: "button", class: "vcp-zoombtn", title: "Fit", onclick: fitZoom },
            [svg(["M4 9V4h5", "M20 9V4h-5", "M4 15v5h5", "M20 15v5h-5"])]);
        var zoombar = el("div", { class: "vcp-zoombar" }, [panBtn, zoomOut, zoomVal, zoomIn, zoomFit]);
        center.appendChild(zoombar);

        // right rail: quick shapes + templates + notes
        var shapesGrid = el("div", { class: "vcp-shapes" });
        QUICK_SHAPES.forEach(function (qs) {
            var b = el("button", { type: "button", class: "vcp-shape", title: qs.name, onclick: function () { insertQuickShape(qs.kind); } }, [svg(qs.icon, qs.iconOpts)]);
            shapesGrid.appendChild(b);
        });
        var shapesCard = el("div", { class: "vcp-card" }, [
            el("div", { class: "vcp-card-head" }, [el("span", { class: "vcp-card-title", text: "Quick shapes" })]),
            shapesGrid
        ]);

        var tplGrid = el("div", { class: "vcp-tpls" });
        TEMPLATES.forEach(function (tpl) {
            var b = el("button", { type: "button", class: "vcp-tpl", title: tpl.name, onclick: function () { applyTemplate(tpl); } }, [
                el("div", { class: "vcp-tpl-thumb" }, [svg(tpl.icon)]),
                el("span", { class: "vcp-tpl-name", text: tpl.name })
            ]);
            tplGrid.appendChild(b);
        });
        var tplCard = el("div", { class: "vcp-card" }, [
            el("div", { class: "vcp-card-head" }, [el("span", { class: "vcp-card-title", text: "Templates" })]),
            tplGrid
        ]);

        var notesArea = el("textarea", { class: "vcp-notes", placeholder: "Notes for this concept…", maxlength: "4000" });
        notesArea.addEventListener("input", function () { note = notesArea.value; });
        var notesCard = el("div", { class: "vcp-card" }, [
            el("div", { class: "vcp-card-head" }, [el("span", { class: "vcp-card-title", text: "Notes" })]),
            notesArea
        ]);
        var rightRail = el("div", { class: "vcp-rail" }, [shapesCard, tplCard, notesCard]);

        main.appendChild(leftRail);
        main.appendChild(center);
        main.appendChild(rightRail);

        root.appendChild(toolbar);
        root.appendChild(main);
        root.appendChild(fileInput);
        container.appendChild(root);

        /* ---------- canvas sizing ---------- */
        function sizeCanvasEl(cv) {
            cv.width = Math.max(1, Math.round(width * dpr));
            cv.height = Math.max(1, Math.round(height * dpr));
        }
        function fitStage() {
            var wrapW = viewport.clientWidth - 40;
            var wrapH = viewport.clientHeight - 40;
            if (wrapW <= 0 || wrapH <= 0) return;
            var ar = width / height;
            var w = wrapW, h = w / ar;
            if (h > wrapH) { h = wrapH; w = h * ar; }
            stage.style.width = Math.max(1, Math.floor(w)) + "px";
            stage.style.height = Math.max(1, Math.floor(h)) + "px";
            applyView();
        }
        function applyView() {
            stage.style.transform = "translate(" + pan.x + "px," + pan.y + "px) scale(" + zoom + ")";
        }
        function setZoom(z) {
            zoom = Math.max(0.2, Math.min(5, z));
            zoomVal.textContent = Math.round(zoom * 100) + "%";
            applyView();
        }
        function fitZoom() { zoom = 1; pan.x = 0; pan.y = 0; setZoom(1); }

        /* ---------- layer helpers ---------- */
        function findLayer(id) {
            for (var i = 0; i < layers.length; i++) if (layers[i].id === id) return layers[i];
            return null;
        }
        function makeLayerCanvas() {
            var cv = el("canvas");
            sizeCanvasEl(cv);
            if (overlay.parentNode === stage) stage.insertBefore(cv, overlay);
            else stage.appendChild(cv);
            return cv;
        }

        function buildFromScene(scene) {
            for (var i = 0; i < layers.length; i++) {
                if (layers[i].canvas && layers[i].canvas.parentNode) {
                    layers[i].canvas.parentNode.removeChild(layers[i].canvas);
                }
            }
            layers = [];
            width = scene.width;
            height = scene.height;
            paper = scene.paper;
            gridOn = scene.grid !== false;
            note = scene.note || "";
            stage.style.background = paper;
            try { bgInput.value = /^#[0-9a-f]{6}$/i.test(paper) ? paper : "#ffffff"; } catch (e) {}
            notesArea.value = note;
            gridToggle.checked = gridOn;
            stage.classList.toggle("is-grid", gridOn);
            sizeCanvasEl(overlay);

            for (var j = 0; j < scene.layers.length; j++) {
                var sl = scene.layers[j];
                var cv = makeLayerCanvas();
                layers.push({
                    id: sl.id, name: sl.name, visible: sl.visible,
                    opacity: sl.opacity, ops: sl.ops.slice(),
                    canvas: cv, ctx: cv.getContext("2d")
                });
            }
            stage.appendChild(overlay); // keep overlay topmost in DOM
            active = layers[0];
            history = [];
            redoStack = [];
            sel = null;
            renderAll();
            renderLayersBar();
            fitStage();
        }

        /* ---------- image cache ---------- */
        function getImage(src, onReady) {
            var e = images[src];
            if (e) return e;
            var img = new Image();
            e = { img: img, ready: false, broken: false };
            images[src] = e;
            if (/^https?:/i.test(src)) {
                try { img.crossOrigin = "anonymous"; } catch (err) { /* ignore */ }
            }
            img.onload = function () { e.ready = true; if (onReady) onReady(); };
            img.onerror = function () { e.broken = true; };
            img.src = src;
            return e;
        }

        /* ---------- painting (ctx assumed already scaled to scene space) ---------- */
        function roundRectPath(ctx, x, y, w, h, r) {
            var nx = Math.min(x, x + w), ny = Math.min(y, y + h);
            var aw = Math.abs(w), ah = Math.abs(h);
            r = Math.max(0, Math.min(r, aw / 2, ah / 2));
            ctx.beginPath();
            ctx.moveTo(nx + r, ny);
            ctx.arcTo(nx + aw, ny, nx + aw, ny + ah, r);
            ctx.arcTo(nx + aw, ny + ah, nx, ny + ah, r);
            ctx.arcTo(nx, ny + ah, nx, ny, r);
            ctx.arcTo(nx, ny, nx + aw, ny, r);
            ctx.closePath();
        }
        function paintOp(ctx, op, layer) {
            var i;
            switch (op.t) {
                case "stroke": {
                    var pts = op.points;
                    if (!pts || pts.length < 2) break;
                    ctx.lineCap = "round"; ctx.lineJoin = "round";
                    ctx.lineWidth = op.size || 1;
                    if (op.erase) {
                        ctx.globalCompositeOperation = "destination-out";
                        ctx.strokeStyle = "rgba(0,0,0,1)";
                    } else {
                        ctx.globalCompositeOperation = "source-over";
                        ctx.globalAlpha = (op.alpha == null ? 1 : op.alpha);
                        ctx.strokeStyle = op.color || "#111";
                    }
                    ctx.beginPath();
                    ctx.moveTo(pts[0], pts[1]);
                    for (i = 2; i + 1 < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
                    if (pts.length === 2) ctx.lineTo(pts[0] + 0.01, pts[1] + 0.01);
                    ctx.stroke();
                    ctx.globalAlpha = 1;
                    ctx.globalCompositeOperation = "source-over";
                    break;
                }
                case "line":
                    ctx.lineCap = "round";
                    ctx.lineWidth = op.size || 1;
                    ctx.strokeStyle = op.color || "#111";
                    ctx.beginPath();
                    ctx.moveTo(op.x1, op.y1);
                    ctx.lineTo(op.x2, op.y2);
                    ctx.stroke();
                    break;
                case "rect":
                    if (op.radius && op.radius > 0) {
                        roundRectPath(ctx, op.x, op.y, op.w, op.h, op.radius);
                        if (op.fill) { ctx.fillStyle = op.color || "#111"; ctx.fill(); }
                        else { ctx.lineWidth = op.size || 1; ctx.strokeStyle = op.color || "#111"; ctx.stroke(); }
                    } else if (op.fill) {
                        ctx.fillStyle = op.color || "#111";
                        ctx.fillRect(op.x, op.y, op.w, op.h);
                    } else {
                        ctx.lineWidth = op.size || 1;
                        ctx.strokeStyle = op.color || "#111";
                        ctx.strokeRect(op.x, op.y, op.w, op.h);
                    }
                    break;
                case "ellipse": {
                    var cx = op.x + op.w / 2, cy = op.y + op.h / 2;
                    var rx = Math.abs(op.w) / 2, ry = Math.abs(op.h) / 2;
                    if (rx < 0.5 || ry < 0.5) break;
                    ctx.beginPath();
                    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
                    if (op.fill) { ctx.fillStyle = op.color || "#111"; ctx.fill(); }
                    else { ctx.lineWidth = op.size || 1; ctx.strokeStyle = op.color || "#111"; ctx.stroke(); }
                    break;
                }
                case "text":
                    ctx.fillStyle = op.color || "#111";
                    ctx.textBaseline = "top";
                    ctx.textAlign = "left";
                    ctx.font = (op.px || 16) + "px " + TEXT_FONT;
                    ctx.fillText(op.text || "", op.x, op.y);
                    break;
                case "image": {
                    var im = getImage(op.src, function () { if (layer && !destroyed) renderLayer(layer); });
                    if (im && im.ready && !im.broken) {
                        ctx.globalAlpha = (op.opacity == null ? 1 : op.opacity);
                        ctx.drawImage(im.img, op.x, op.y, op.w, op.h);
                        ctx.globalAlpha = 1;
                    }
                    break;
                }
                default: break;
            }
        }

        function renderLayer(layer) {
            var ctx = layer.ctx, cv = layer.canvas;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, cv.width, cv.height);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            for (var i = 0; i < layer.ops.length; i++) {
                ctx.globalAlpha = 1;
                ctx.globalCompositeOperation = "source-over";
                paintOp(ctx, layer.ops[i], layer);
            }
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = "source-over";
            syncLayerStyle(layer);
        }
        function syncLayerStyle(layer) {
            var idx = layers.indexOf(layer);
            layer.canvas.style.zIndex = String(idx + 1);
            layer.canvas.style.opacity = layer.visible ? String(layer.opacity) : "0";
        }
        function renderAll() {
            for (var i = 0; i < layers.length; i++) renderLayer(layers[i]);
            drawSelection();
        }

        /* ---------- live scratch drawing ---------- */
        function strokeSeg(ctx, from, to, op) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.lineCap = "round"; ctx.lineJoin = "round";
            ctx.lineWidth = op.size;
            if (op.erase) {
                ctx.globalCompositeOperation = "destination-out";
                ctx.strokeStyle = "rgba(0,0,0,1)";
            } else {
                ctx.globalCompositeOperation = "source-over";
                ctx.globalAlpha = op.alpha;
                ctx.strokeStyle = op.color;
            }
            ctx.beginPath();
            ctx.moveTo(from.x, from.y);
            ctx.lineTo(to.x, to.y);
            if (from.x === to.x && from.y === to.y) ctx.lineTo(to.x + 0.01, to.y + 0.01);
            ctx.stroke();
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = "source-over";
        }
        function clearOverlay() {
            overlayCtx.setTransform(1, 0, 0, 1, 0, 0);
            overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
        }
        function renderSingle(ctx, op) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = "source-over";
            paintOp(ctx, op, null);
            ctx.globalAlpha = 1;
        }

        /* ---------- selection ---------- */
        function opBBox(op) {
            var i, minX, minY, maxX, maxY;
            switch (op.t) {
                case "stroke": {
                    var p = op.points;
                    minX = maxX = p[0]; minY = maxY = p[1];
                    for (i = 2; i + 1 < p.length; i += 2) {
                        minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]);
                        minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]);
                    }
                    var pad = (op.size || 2) / 2 + 2;
                    return { x: minX - pad, y: minY - pad, w: (maxX - minX) + pad * 2, h: (maxY - minY) + pad * 2 };
                }
                case "line": {
                    var lp = (op.size || 2) / 2 + 2;
                    minX = Math.min(op.x1, op.x2); minY = Math.min(op.y1, op.y2);
                    return { x: minX - lp, y: minY - lp, w: Math.abs(op.x2 - op.x1) + lp * 2, h: Math.abs(op.y2 - op.y1) + lp * 2 };
                }
                case "rect":
                case "ellipse":
                case "image":
                    return { x: Math.min(op.x, op.x + op.w), y: Math.min(op.y, op.y + op.h), w: Math.abs(op.w), h: Math.abs(op.h) };
                case "text": {
                    var w = 40, px = op.px || 16;
                    try { overlayCtx.setTransform(1, 0, 0, 1, 0, 0); overlayCtx.font = px + "px " + TEXT_FONT; w = overlayCtx.measureText(op.text || "").width; } catch (e) {}
                    return { x: op.x, y: op.y, w: Math.max(20, w), h: px * 1.25 };
                }
                default: return null;
            }
        }
        function hitTest(pt) {
            // Top-most op across visible layers (highest z / latest op first).
            for (var li = layers.length - 1; li >= 0; li--) {
                var L = layers[li];
                if (!L.visible) continue;
                for (var oi = L.ops.length - 1; oi >= 0; oi--) {
                    var bb = opBBox(L.ops[oi]);
                    if (!bb) continue;
                    if (pt.x >= bb.x && pt.x <= bb.x + bb.w && pt.y >= bb.y && pt.y <= bb.y + bb.h) {
                        return { layer: L, index: oi };
                    }
                }
            }
            return null;
        }
        function drawSelection() {
            clearOverlay();
            if (!sel) return;
            var L = findLayer(sel.layerId);
            if (!L || !L.ops[sel.index]) { sel = null; return; }
            var bb = opBBox(L.ops[sel.index]);
            if (!bb) return;
            overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            overlayCtx.lineWidth = 1.5;
            overlayCtx.strokeStyle = accent;
            overlayCtx.setLineDash([5, 4]);
            overlayCtx.strokeRect(bb.x - 3, bb.y - 3, bb.w + 6, bb.h + 6);
            overlayCtx.setLineDash([]);
            // corner handles
            overlayCtx.fillStyle = accent;
            var hs = 4;
            [[bb.x - 3, bb.y - 3], [bb.x + bb.w + 3, bb.y - 3], [bb.x - 3, bb.y + bb.h + 3], [bb.x + bb.w + 3, bb.y + bb.h + 3]].forEach(function (c) {
                overlayCtx.fillRect(c[0] - hs / 2, c[1] - hs / 2, hs, hs);
            });
        }
        function translateOp(op, dx, dy) {
            switch (op.t) {
                case "stroke":
                    for (var i = 0; i + 1 < op.points.length; i += 2) { op.points[i] += dx; op.points[i + 1] += dy; }
                    break;
                case "line": op.x1 += dx; op.y1 += dy; op.x2 += dx; op.y2 += dy; break;
                default: op.x += dx; op.y += dy; break;
            }
        }

        function pushPoint(pts, x, y) {
            x = Math.round(x); y = Math.round(y);
            if (pts.length >= 2) {
                var lx = pts[pts.length - 2], ly = pts[pts.length - 1];
                if (Math.abs(x - lx) < DECIMATE && Math.abs(y - ly) < DECIMATE) return false;
            }
            if (pts.length / 2 >= MAX_POINTS) return false;
            pts.push(x, y);
            return true;
        }
        function buildShapeOp(a, b) {
            if (tool === "line") {
                return { t: "line", color: color, size: size, x1: Math.round(a.x), y1: Math.round(a.y), x2: Math.round(b.x), y2: Math.round(b.y) };
            }
            var x = Math.round(Math.min(a.x, b.x));
            var y = Math.round(Math.min(a.y, b.y));
            var w = Math.round(Math.abs(b.x - a.x));
            var h = Math.round(Math.abs(b.y - a.y));
            return { t: tool, color: color, size: size, fill: fill, x: x, y: y, w: w, h: h };
        }

        /* ---------- pointer handling ---------- */
        function pointFromEvent(evt) {
            var rect = stage.getBoundingClientRect();
            var sx = rect.width ? (evt.clientX - rect.left) / rect.width : 0;
            var sy = rect.height ? (evt.clientY - rect.top) / rect.height : 0;
            return { x: sx * width, y: sy * height };
        }

        function onPointerDown(evt) {
            if (destroyed) return;
            if (textInput && evt.target === textInput) return;
            if (evt.button != null && evt.button !== 0 && evt.pointerType === "mouse") return;

            // Pan (hand tool, middle button, or space held).
            if (tool === "hand" || evt.button === 1 || spaceHeld) {
                evt.preventDefault();
                try { stage.setPointerCapture(evt.pointerId); } catch (e) {}
                panDrag = { startX: evt.clientX, startY: evt.clientY, panX: pan.x, panY: pan.y, pid: evt.pointerId };
                stage.classList.add("is-panning");
                return;
            }

            var p = pointFromEvent(evt);

            if (tool === "select") {
                evt.preventDefault();
                var hit = hitTest(p);
                if (hit) {
                    sel = { layerId: hit.layer.id, index: hit.index };
                    setActive(hit.layer);
                    try { stage.setPointerCapture(evt.pointerId); } catch (e) {}
                    moveDrag = { op: hit.layer.ops[hit.index], layer: hit.layer, startPt: p, pid: evt.pointerId, moved: false };
                } else {
                    sel = null;
                }
                drawSelection();
                return;
            }

            if (tool === "text") { evt.preventDefault(); openTextInput(p); return; }
            if (!active) return;
            evt.preventDefault();
            try { stage.setPointerCapture(evt.pointerId); } catch (e) { /* ignore */ }
            draw.active = true;
            draw.tool = tool;
            draw.layer = active;
            draw.start = p;
            draw.last = p;
            draw.pid = evt.pointerId;
            if (tool === "brush" || tool === "eraser") {
                draw.op = { t: "stroke", color: color, size: size, alpha: 1, erase: tool === "eraser", points: [] };
                pushPoint(draw.op.points, p.x, p.y);
                strokeSeg(active.ctx, p, p, draw.op);
            } else {
                draw.op = null;
            }
        }

        function onPointerMove(evt) {
            if (panDrag) {
                pan.x = panDrag.panX + (evt.clientX - panDrag.startX);
                pan.y = panDrag.panY + (evt.clientY - panDrag.startY);
                applyView();
                return;
            }
            if (moveDrag) {
                var mp = pointFromEvent(evt);
                var dx = mp.x - moveDrag.startPt.x, dy = mp.y - moveDrag.startPt.y;
                if (Math.abs(dx) + Math.abs(dy) > 0.5) {
                    translateOp(moveDrag.op, dx, dy);
                    moveDrag.startPt = mp;
                    moveDrag.moved = true;
                    renderLayer(moveDrag.layer);
                    drawSelection();
                }
                return;
            }
            if (!draw.active) return;
            var p = pointFromEvent(evt);
            if (draw.tool === "brush" || draw.tool === "eraser") {
                if (pushPoint(draw.op.points, p.x, p.y)) {
                    strokeSeg(draw.layer.ctx, draw.last, p, draw.op);
                    draw.last = p;
                }
            } else {
                clearOverlay();
                renderSingle(overlayCtx, buildShapeOp(draw.start, p));
            }
        }

        function onPointerUp(evt) {
            if (panDrag) {
                try { stage.releasePointerCapture(panDrag.pid); } catch (e) {}
                panDrag = null;
                stage.classList.remove("is-panning");
                return;
            }
            if (moveDrag) {
                try { stage.releasePointerCapture(moveDrag.pid); } catch (e) {}
                if (moveDrag.moved) fireChange();
                moveDrag = null;
                return;
            }
            if (!draw.active) return;
            try { stage.releasePointerCapture(draw.pid); } catch (e) { /* ignore */ }
            var committed = evt.type !== "pointercancel";
            var p = draw.tool === "brush" || draw.tool === "eraser" ? draw.last : pointFromEvent(evt);
            if (draw.tool === "brush" || draw.tool === "eraser") {
                if (committed && draw.op.points.length >= 2) commitOp(draw.layer, draw.op);
                else renderLayer(draw.layer);
            } else if (committed) {
                clearOverlay();
                var op = buildShapeOp(draw.start, p);
                var degenerate = (op.t === "line") ? (op.x1 === op.x2 && op.y1 === op.y2) : (op.w < 1 && op.h < 1);
                if (!degenerate) commitOp(draw.layer, op);
            } else {
                clearOverlay();
            }
            draw.active = false; draw.op = null; draw.start = null; draw.last = null; draw.layer = null;
        }

        /* ---------- text overlay ---------- */
        function openTextInput(p) {
            closeTextInput(true);
            var scale = stage.clientWidth ? (stage.clientWidth / width) : 1;
            var px = Math.max(14, size * 3);
            textInput = el("input", { type: "text", class: "vcp-textin" });
            textInput.style.left = (p.x * scale) + "px";
            textInput.style.top = (p.y * scale) + "px";
            textInput.style.fontSize = (px * scale) + "px";
            textInput.style.color = color;
            textInput.setAttribute("data-x", String(Math.round(p.x)));
            textInput.setAttribute("data-y", String(Math.round(p.y)));
            textInput.setAttribute("data-px", String(px));
            textInput.addEventListener("keydown", function (e) {
                if (e.key === "Enter") { e.preventDefault(); closeTextInput(true); }
                else if (e.key === "Escape") { e.preventDefault(); closeTextInput(false); }
                e.stopPropagation();
            });
            textInput.addEventListener("blur", function () { closeTextInput(true); });
            stage.appendChild(textInput);
            setTimeout(function () { try { textInput.focus(); } catch (e) { /* ignore */ } }, 0);
        }
        function closeTextInput(commit) {
            if (!textInput) return;
            var node = textInput;
            textInput = null;
            var val = node.value;
            var x = parseInt(node.getAttribute("data-x"), 10) || 0;
            var y = parseInt(node.getAttribute("data-y"), 10) || 0;
            var px = parseInt(node.getAttribute("data-px"), 10) || 14;
            if (node.parentNode) node.parentNode.removeChild(node);
            if (commit && val && val.replace(/\s/g, "")) {
                commitOp(active, { t: "text", color: color, px: px, x: x, y: y, text: String(val) });
            }
        }

        /* ---------- commit / undo / redo ---------- */
        function fireChange() {
            if (!onChange) return;
            try { onChange(getScene()); } catch (e) { /* consumer error, ignore */ }
        }
        function commitOp(layer, op) {
            if (!layer) layer = active;
            if (!layer) return;
            if (op.t === "image") {
                var count = 0;
                for (var i = 0; i < layers.length; i++)
                    for (var j = 0; j < layers[i].ops.length; j++)
                        if (layers[i].ops[j].t === "image") count++;
                if (count >= MAX_IMAGES) return;
            }
            layer.ops.push(op);
            history.push(layer.id);
            redoStack.length = 0;
            renderLayer(layer);
            fireChange();
        }
        function undo() {
            if (destroyed) return;
            sel = null; drawSelection();
            while (history.length) {
                var id = history.pop();
                var layer = findLayer(id);
                if (layer && layer.ops.length) {
                    var op = layer.ops.pop();
                    redoStack.push({ layerId: id, op: op });
                    renderLayer(layer);
                    fireChange();
                    return;
                }
            }
        }
        function redo() {
            if (destroyed || !redoStack.length) return;
            var entry = redoStack.pop();
            var layer = findLayer(entry.layerId);
            if (!layer) return;
            layer.ops.push(entry.op);
            history.push(entry.layerId);
            renderLayer(layer);
            fireChange();
        }
        function deleteSelected() {
            if (!sel) return;
            var L = findLayer(sel.layerId);
            if (!L || !L.ops[sel.index]) { sel = null; return; }
            L.ops.splice(sel.index, 1);
            sel = null;
            renderLayer(L);
            drawSelection();
            fireChange();
        }
        function clearScene() {
            closeTextInput(false);
            buildFromScene({
                v: 1, width: width, height: height, paper: paper, grid: gridOn, note: note,
                layers: [{ id: genId(), name: "Layer 1", visible: true, opacity: 1, ops: [] }]
            });
            fireChange();
        }

        /* ---------- quick shapes + templates ---------- */
        function insertQuickShape(kind) {
            var L = active || layers[0];
            if (!L) return;
            var cw = Math.round(width * 0.28), ch = Math.round(height * 0.22);
            var x = Math.round((width - cw) / 2), y = Math.round((height - ch) / 2);
            var op;
            if (kind === "line") op = { t: "line", color: color, size: Math.max(2, size), x1: x, y1: y + ch / 2, x2: x + cw, y2: y + ch / 2 };
            else if (kind === "arrow") op = { t: "line", color: color, size: Math.max(2, size), x1: x, y1: y + ch / 2, x2: x + cw, y2: y + ch / 2 };
            else if (kind === "rect") op = { t: "rect", color: color, size: Math.max(2, size), fill: fill, x: x, y: y, w: cw, h: ch, radius: 0 };
            else if (kind === "rrect") op = { t: "rect", color: color, size: Math.max(2, size), fill: fill, x: x, y: y, w: cw, h: ch, radius: Math.round(Math.min(cw, ch) * 0.18) };
            else if (kind === "circle") { var d = Math.min(cw, ch); op = { t: "ellipse", color: color, size: Math.max(2, size), fill: fill, x: Math.round((width - d) / 2), y: Math.round((height - d) / 2), w: d, h: d }; }
            else op = { t: "ellipse", color: color, size: Math.max(2, size), fill: fill, x: x, y: y, w: cw, h: ch };
            commitOp(L, op);
            setTool("select");
            sel = { layerId: L.id, index: L.ops.length - 1 };
            drawSelection();
        }
        function applyTemplate(tpl) {
            var cv = makeLayerCanvas();
            var layer = { id: genId(), name: tpl.name, visible: true, opacity: 1, ops: tpl.build(width, height, color), canvas: cv, ctx: cv.getContext("2d") };
            layers.push(layer);
            stage.appendChild(overlay);
            setActive(layer);
            renderLayer(layer);
            renderLayersBar();
            fireChange();
        }

        /* ---------- images ---------- */
        function addImageDataUrl(src) {
            if (!src || destroyed) return;
            var img = new Image();
            img.onload = function () {
                var natW = img.naturalWidth || width;
                var natH = img.naturalHeight || height;
                var ar = natW / natH;
                var w = width * 0.7, h = (width * 0.7) / ar;
                if (h > height * 0.9) { h = height * 0.9; w = h * ar; }
                var x = Math.round((width - w) / 2);
                var y = Math.round((height - h) / 2);
                images[src] = { img: img, ready: true, broken: false };
                commitOp(active, { t: "image", src: src, x: x, y: y, w: Math.round(w), h: Math.round(h), opacity: 1 });
            };
            img.onerror = function () { /* ignore bad image */ };
            img.src = src;
        }
        function onFileChange() {
            var file = fileInput.files && fileInput.files[0];
            if (!file) return;
            var reader = new FileReader();
            reader.onload = function (ev) { addImageDataUrl(String(ev.target.result)); };
            reader.readAsDataURL(file);
        }
        function onPaste(e) {
            if (!hovering || destroyed) return;
            var items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (var i = 0; i < items.length; i++) {
                var it = items[i];
                if (it.type && it.type.indexOf("image") === 0) {
                    var file = it.getAsFile();
                    if (!file) continue;
                    e.preventDefault();
                    var reader = new FileReader();
                    reader.onload = function (ev) { addImageDataUrl(String(ev.target.result)); };
                    reader.readAsDataURL(file);
                    return;
                }
            }
        }

        /* ---------- layers UI ---------- */
        var EYE_ON = ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z", { tag: "circle", cx: "12", cy: "12", r: "3" }];
        var EYE_OFF = ["M4 4l16 16", "M9.5 5.3A9.8 9.8 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.6", "M6.2 6.3A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 3.6-.7"];
        function setActive(layer) { active = layer; renderLayersBar(); }
        function moveLayer(layer, dir) {
            var idx = layers.indexOf(layer);
            var to = idx + dir;
            if (idx < 0 || to < 0 || to >= layers.length) return;
            layers.splice(idx, 1);
            layers.splice(to, 0, layer);
            for (var i = 0; i < layers.length; i++) syncLayerStyle(layers[i]);
            renderLayersBar();
            fireChange();
        }
        function deleteLayer(layer) {
            if (layers.length <= 1) return;
            var idx = layers.indexOf(layer);
            if (idx < 0) return;
            if (layer.canvas && layer.canvas.parentNode) layer.canvas.parentNode.removeChild(layer.canvas);
            layers.splice(idx, 1);
            history = history.filter(function (id) { return id !== layer.id; });
            redoStack = redoStack.filter(function (e) { return e.layerId !== layer.id; });
            if (active === layer) active = layers[Math.min(idx, layers.length - 1)];
            if (sel && sel.layerId === layer.id) sel = null;
            for (var i = 0; i < layers.length; i++) syncLayerStyle(layers[i]);
            renderLayersBar();
            drawSelection();
            fireChange();
        }
        function addLayer() {
            if (layers.length >= MAX_LAYERS) return;
            var cv = makeLayerCanvas();
            var layer = { id: genId(), name: "Layer " + (layers.length + 1), visible: true, opacity: 1, ops: [], canvas: cv, ctx: cv.getContext("2d") };
            layers.push(layer);
            stage.appendChild(overlay);
            syncLayerStyle(layer);
            setActive(layer);
            fireChange();
        }
        function renderLayersBar() {
            layersBar.textContent = "";
            // Top layer first in the list (matches z-order visually).
            for (var i = layers.length - 1; i >= 0; i--) {
                (function (layer) {
                    var card = el("div", { class: "vcp-layer" + (layer === active ? " is-active" : "") });
                    var eye = el("button", {
                        type: "button", class: "vcp-eye" + (layer.visible ? " is-on" : ""), title: layer.visible ? "Hide" : "Show",
                        onclick: function () { layer.visible = !layer.visible; syncLayerStyle(layer); renderLayersBar(); fireChange(); }
                    }, [svg(layer.visible ? EYE_ON : EYE_OFF)]);
                    var nameBtn = el("button", { type: "button", class: "vcp-layer-name", text: layer.name, title: "Rename", onclick: function () { setActive(layer); } });
                    nameBtn.addEventListener("dblclick", function () { renameLayer(layer, nameBtn); });
                    var pct = el("span", { class: "vcp-layer-pct", text: Math.round((layer.opacity == null ? 1 : layer.opacity) * 100) + "%" });
                    card.appendChild(el("div", { class: "vcp-layer-top" }, [eye, nameBtn, pct]));

                    var opacity = el("input", { type: "range", class: "vcp-range", min: "0", max: "1", step: "0.05", value: String(layer.opacity) });
                    opacity.style.width = "100%";
                    opacity.addEventListener("input", function () {
                        layer.opacity = num(opacity.value, 0, 1, 1);
                        pct.textContent = Math.round(layer.opacity * 100) + "%";
                        syncLayerStyle(layer);
                        fireChange();
                    });
                    card.appendChild(opacity);

                    var up = el("button", { type: "button", class: "vcp-mini", text: "Up", onclick: function () { moveLayer(layer, 1); } });
                    var down = el("button", { type: "button", class: "vcp-mini", text: "Down", onclick: function () { moveLayer(layer, -1); } });
                    var del = el("button", { type: "button", class: "vcp-mini", text: "Delete", onclick: function () { deleteLayer(layer); } });
                    del.disabled = layers.length <= 1;
                    card.appendChild(el("div", { class: "vcp-layer-ops" }, [up, down, del]));
                    layersBar.appendChild(card);
                })(layers[i]);
            }
        }
        function renameLayer(layer, nameBtn) {
            var input = el("input", { type: "text", class: "vcp-layer-name", value: layer.name });
            input.style.border = "1px solid var(--vcp-accent)";
            input.style.borderRadius = "6px";
            input.style.padding = "2px 6px";
            nameBtn.parentNode.replaceChild(input, nameBtn);
            input.focus();
            input.select();
            function commit() {
                var v = input.value.trim().slice(0, 60);
                if (v) layer.name = v;
                renderLayersBar();
                fireChange();
            }
            input.addEventListener("blur", commit);
            input.addEventListener("keydown", function (e) {
                if (e.key === "Enter") { e.preventDefault(); commit(); }
                else if (e.key === "Escape") { e.preventDefault(); renderLayersBar(); }
                e.stopPropagation();
            });
        }

        /* ---------- tool + color + canvas settings ---------- */
        function setTool(name) {
            tool = name;
            if (name !== "select") { sel = null; drawSelection(); }
            for (var k in toolBtns) {
                if (Object.prototype.hasOwnProperty.call(toolBtns, k)) {
                    toolBtns[k].classList.toggle("is-active", k === name);
                }
            }
            panBtn.classList.toggle("is-active", name === "hand");
            stage.classList.toggle("is-pan", name === "hand");
            stage.classList.toggle("is-select", name === "select");
            stage.style.cursor = name === "text" ? "text" : name === "hand" ? "grab" : name === "select" ? "default" : "crosshair";
        }
        function setColor(c) {
            color = c;
            var lc = String(c).toLowerCase();
            for (var i = 0; i < swatchBtns.length; i++) {
                swatchBtns[i].classList.toggle("is-active", SWATCHES[i].toLowerCase() === lc);
            }
            if (/^#[0-9a-f]{6}$/i.test(c)) { try { colorInput.value = c; } catch (e) { /* ignore */ } }
        }
        function setPaper(c) {
            paper = c;
            stage.style.background = paper;
            fireChange();
        }
        function setGrid(on) {
            gridOn = !!on;
            stage.classList.toggle("is-grid", gridOn);
            fireChange();
        }

        /* ---------- export ---------- */
        function buildFlat(scale) {
            scale = (scale && scale > 0) ? scale : 2;
            var out = el("canvas");
            out.width = Math.max(1, Math.round(width * scale));
            out.height = Math.max(1, Math.round(height * scale));
            var c = out.getContext("2d");
            c.fillStyle = paper || "#ffffff";
            c.fillRect(0, 0, out.width, out.height);
            for (var i = 0; i < layers.length; i++) {
                var L = layers[i];
                if (!L.visible) continue;
                c.globalAlpha = (L.opacity == null ? 1 : L.opacity);
                c.drawImage(L.canvas, 0, 0, out.width, out.height);
            }
            c.globalAlpha = 1;
            return out;
        }

        /* ---------- scene (de)serialization ---------- */
        function cloneOp(op) {
            var out = {};
            for (var k in op) {
                if (!Object.prototype.hasOwnProperty.call(op, k)) continue;
                out[k] = (k === "points" && op[k] && op[k].push) ? op[k].slice() : op[k];
            }
            return out;
        }
        function getScene() {
            var outLayers = [];
            for (var i = 0; i < layers.length; i++) {
                var L = layers[i];
                var ops = [];
                for (var j = 0; j < L.ops.length; j++) ops.push(cloneOp(L.ops[j]));
                outLayers.push({ id: L.id, name: L.name, visible: L.visible, opacity: L.opacity, ops: ops });
            }
            return { v: 1, width: width, height: height, paper: paper, grid: gridOn, note: note, layers: outLayers };
        }
        function loadScene(scene) {
            if (destroyed) return;
            closeTextInput(false);
            var clean = sanitizeScene(scene, width, height, paper);
            if (!clean) {
                clean = { v: 1, width: width, height: height, paper: paper, grid: true, note: "", layers: [{ id: genId(), name: "Layer 1", visible: true, opacity: 1, ops: [] }] };
            }
            buildFromScene(clean);
        }

        /* ---------- listeners ---------- */
        var spaceHeld = false;
        function onEnter() { hovering = true; }
        function onLeave() { hovering = false; }
        function onKeyDown(e) {
            if (destroyed) return;
            if (!hovering && !root.contains(document.activeElement)) return;
            if (textInput && document.activeElement === textInput) return;
            var tag = document.activeElement && document.activeElement.tagName;
            var typing = tag === "INPUT" || tag === "TEXTAREA";
            if (e.key === " " && !typing) { spaceHeld = true; stage.classList.add("is-pan"); return; }
            if ((e.key === "Delete" || e.key === "Backspace") && sel && !typing) { e.preventDefault(); deleteSelected(); return; }
            if (e.key === "Escape" && sel) { sel = null; drawSelection(); return; }
            if (!(e.ctrlKey || e.metaKey)) return;
            var k = (e.key || "").toLowerCase();
            if (k === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
            else if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); redo(); }
        }
        function onKeyUp(e) {
            if (e.key === " ") { spaceHeld = false; if (tool !== "hand") stage.classList.remove("is-pan"); }
        }
        function onWheel(e) {
            if (!hovering) return;
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                setZoom(zoom * (e.deltaY < 0 ? 1.1 : 0.9));
            }
        }

        stage.addEventListener("pointerdown", onPointerDown);
        stage.addEventListener("pointermove", onPointerMove);
        stage.addEventListener("pointerup", onPointerUp);
        stage.addEventListener("pointercancel", onPointerUp);
        root.addEventListener("pointerenter", onEnter);
        root.addEventListener("pointerleave", onLeave);
        viewport.addEventListener("wheel", onWheel, { passive: false });
        fileInput.addEventListener("change", onFileChange);
        document.addEventListener("paste", onPaste);
        document.addEventListener("keydown", onKeyDown);
        document.addEventListener("keyup", onKeyUp);

        var resizeObs = null;
        if (typeof ResizeObserver === "function") {
            resizeObs = new ResizeObserver(function () { fitStage(); });
            resizeObs.observe(viewport);
        }
        function onWinResize() { fitStage(); }
        window.addEventListener("resize", onWinResize);

        /* ---------- boot ---------- */
        setColor(color);
        var initial = sanitizeScene(opts.scene, width, height, paper) || {
            v: 1, width: width, height: height, paper: paper, grid: true, note: "",
            layers: [{ id: genId(), name: "Layer 1", visible: true, opacity: 1, ops: [] }]
        };
        buildFromScene(initial);
        setTool(tool);
        setTimeout(fitStage, 0);

        /* ---------- handle ---------- */
        return {
            getScene: getScene,
            loadScene: loadScene,
            getNote: function () { return note; },
            setNote: function (v) { note = String(v == null ? "" : v).slice(0, 4000); notesArea.value = note; },
            exportPngBlob: function (scale) {
                return new Promise(function (resolve, reject) {
                    try {
                        var out = buildFlat(scale);
                        if (out.toBlob) out.toBlob(function (b) { resolve(b); }, "image/png");
                        else resolve(dataUrlToBlob(out.toDataURL("image/png")));
                    } catch (e) { reject(e); }
                });
            },
            exportPngDataUrl: function (scale) { return buildFlat(scale).toDataURL("image/png"); },
            clear: clearScene,
            destroy: function () {
                if (destroyed) return;
                destroyed = true;
                closeTextInput(false);
                stage.removeEventListener("pointerdown", onPointerDown);
                stage.removeEventListener("pointermove", onPointerMove);
                stage.removeEventListener("pointerup", onPointerUp);
                stage.removeEventListener("pointercancel", onPointerUp);
                root.removeEventListener("pointerenter", onEnter);
                root.removeEventListener("pointerleave", onLeave);
                viewport.removeEventListener("wheel", onWheel);
                fileInput.removeEventListener("change", onFileChange);
                document.removeEventListener("paste", onPaste);
                document.removeEventListener("keydown", onKeyDown);
                document.removeEventListener("keyup", onKeyUp);
                window.removeEventListener("resize", onWinResize);
                if (resizeObs) { try { resizeObs.disconnect(); } catch (e) { /* ignore */ } }
                if (root.parentNode) root.parentNode.removeChild(root);
                layers = [];
                images = {};
            },
            getDimensions: function () { return { width: width, height: height }; }
        };
    }

    /* ---- quick shapes + templates (module-level data) ---- */
    var QUICK_SHAPES = [
        { kind: "line", name: "Line", icon: ["M5 19L19 5"] },
        { kind: "arrow", name: "Arrow", icon: ["M4 12h15", "M14 7l5 5-5 5"] },
        { kind: "rect", name: "Rectangle", icon: [{ tag: "rect", x: "4", y: "6", width: "16", height: "12", rx: "0.5" }] },
        { kind: "rrect", name: "Rounded", icon: [{ tag: "rect", x: "4", y: "6", width: "16", height: "12", rx: "4" }] },
        { kind: "circle", name: "Circle", icon: [{ tag: "circle", cx: "12", cy: "12", r: "8" }] },
        { kind: "ellipse", name: "Ellipse", icon: [{ tag: "ellipse", cx: "12", cy: "12", rx: "9", ry: "6" }] }
    ];

    function tplRect(x, y, w, h, color, r) { return { t: "rect", color: color, size: 3, fill: false, x: x, y: y, w: w, h: h, radius: r || 0 }; }
    function tplLine(x1, y1, x2, y2, color) { return { t: "line", color: color, size: 3, x1: x1, y1: y1, x2: x2, y2: y2 }; }
    function tplText(x, y, s, color, px) { return { t: "text", color: color, px: px || 22, x: x, y: y, text: s }; }
    var TEMPLATES = [
        {
            name: "Flowchart", icon: ["M12 4v3", "M12 12v3", { tag: "rect", x: "8", y: "1", width: "8", height: "3", rx: "1" }, { tag: "rect", x: "8", y: "7", width: "8", height: "5", rx: "1" }, { tag: "rect", x: "8", y: "15", width: "8", height: "4", rx: "1" }],
            build: function (w, h, c) {
                var cx = w / 2, bw = w * 0.28, bh = h * 0.14;
                return [
                    tplRect(cx - bw / 2, h * 0.08, bw, bh, c, 40), tplText(cx - bw / 2 + 16, h * 0.08 + bh / 2 - 12, "Start", c),
                    tplLine(cx, h * 0.08 + bh, cx, h * 0.38, c),
                    tplRect(cx - bw / 2, h * 0.38, bw, bh, c, 6), tplText(cx - bw / 2 + 16, h * 0.38 + bh / 2 - 12, "Process", c),
                    tplLine(cx, h * 0.38 + bh, cx, h * 0.68, c),
                    tplRect(cx - bw / 2, h * 0.68, bw, bh, c, 40), tplText(cx - bw / 2 + 24, h * 0.68 + bh / 2 - 12, "End", c)
                ];
            }
        },
        {
            name: "Wireframe", icon: [{ tag: "rect", x: "3", y: "4", width: "18", height: "16", rx: "1.5" }, "M3 8h18", "M8 8v12"],
            build: function (w, h, c) {
                return [
                    tplRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88, c, 8),
                    tplLine(w * 0.06, h * 0.18, w * 0.94, h * 0.18, c),
                    tplRect(w * 0.09, h * 0.09, w * 0.16, h * 0.06, c, 4), tplText(w * 0.1, h * 0.095, "Logo", c, 16),
                    tplLine(w * 0.28, h * 0.24, w * 0.28, h * 0.94, c),
                    tplRect(w * 0.32, h * 0.24, w * 0.6, h * 0.3, c, 6), tplText(w * 0.34, h * 0.26, "Hero", c, 18),
                    tplRect(w * 0.32, h * 0.58, w * 0.28, h * 0.32, c, 6),
                    tplRect(w * 0.64, h * 0.58, w * 0.28, h * 0.32, c, 6)
                ];
            }
        },
        {
            name: "Mind map", icon: [{ tag: "circle", cx: "12", cy: "12", r: "3" }, { tag: "circle", cx: "4", cy: "6", r: "2" }, { tag: "circle", cx: "20", cy: "6", r: "2" }, { tag: "circle", cx: "5", cy: "18", r: "2" }, "M9.5 11L6 7", "M14.5 11L18 7", "M10 14l-4 3"],
            build: function (w, h, c) {
                var cx = w / 2, cy = h / 2, rw = w * 0.16, rh = h * 0.12;
                var nodes = [[w * 0.14, h * 0.2], [w * 0.7, h * 0.16], [w * 0.16, h * 0.74], [w * 0.72, h * 0.76]];
                var ops = [{ t: "ellipse", color: c, size: 3, fill: false, x: cx - rw / 2, y: cy - rh / 2, w: rw, h: rh }, tplText(cx - rw / 2 + 14, cy - 12, "Idea", c)];
                nodes.forEach(function (n) {
                    ops.push(tplLine(cx, cy, n[0] + rw / 2, n[1] + rh / 2, c));
                    ops.push(tplRect(n[0], n[1], rw, rh, c, 30));
                });
                return ops;
            }
        },
        {
            name: "UML", icon: [{ tag: "rect", x: "5", y: "4", width: "14", height: "16", rx: "1" }, "M5 9h14", "M5 13h14"],
            build: function (w, h, c) {
                var bx = w * 0.34, bw = w * 0.32, by = h * 0.14, bh = h * 0.5;
                return [
                    tplRect(bx, by, bw, bh, c, 4),
                    tplLine(bx, by + bh * 0.22, bx + bw, by + bh * 0.22, c),
                    tplLine(bx, by + bh * 0.56, bx + bw, by + bh * 0.56, c),
                    tplText(bx + 14, by + 10, "ClassName", c, 18),
                    tplText(bx + 14, by + bh * 0.22 + 10, "- field", c, 15),
                    tplText(bx + 14, by + bh * 0.56 + 10, "+ method()", c, 15)
                ];
            }
        }
    ];

    window.VinConceptPad = { mount: mount };
})();
