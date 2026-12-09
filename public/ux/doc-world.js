/* VinDevs Document Worlds, client engine.

   One vanilla-JS file drives the whole document experience: the editor
   (doc / canvas / outline / board views plus present and read lenses over
   a single block model), autosave with create-then-patch serialization,
   atmospheres with an optional procedural WebAudio ambience, the Astral AI
   dock, the command palette, slash + mention menus, and the documents home.

   SSR renders a complete fallback article; this engine replaces it when it
   boots. Boot roots:
     [data-dw]        editor (config in sibling [data-dw-config])
     [data-dw-home]   home   (config in [data-dw-home-config])
   Mode "workspace" saves worlds to /api/workspaces/documents; mode "staff"
   adapts the same engine onto the /api/documents product (PUT content +
   blocksJson). No frameworks, no build step. */
(function () {
    "use strict";

    /* ================================================================
       Boot guards + config parsing
       ================================================================ */

    const editorRoot = document.querySelector("[data-dw]");
    const homeRoot = document.querySelector("[data-dw-home]");
    if (!editorRoot && !homeRoot) return;

    const readConfig = (rootEl, selector) => {
        const node = rootEl.querySelector(selector) ||
            document.querySelector(selector);
        if (!node) return null;
        try {
            return JSON.parse(node.textContent || "null");
        } catch (_) {
            return null;
        }
    };

    const csrfToken = (
        document.querySelector('meta[name="csrf-token"]') || {}
    ).content;

    /* ================================================================
       Utilities
       ================================================================ */

    const esc = (value) =>
        String(value == null ? "" : value).replace(
            /[&<>"']/g,
            (c) =>
                ({
                    "&": "&amp;",
                    "<": "&lt;",
                    ">": "&gt;",
                    '"': "&quot;",
                    "'": "&#39;",
                })[c]
        );

    const uid = () => {
        let s = "";
        while (s.length < 8) s += Math.random().toString(36).slice(2);
        return "b_" + s.slice(0, 8);
    };

    const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

    const num = (value, fallback) => {
        const n = Number(value);
        return Number.isFinite(n) ? n : fallback;
    };

    const debounce = (fn, wait) => {
        let t = null;
        return function () {
            const args = arguments;
            if (t) clearTimeout(t);
            t = setTimeout(() => fn.apply(null, args), wait);
        };
    };

    const cssEscape = (s) =>
        window.CSS && CSS.escape
            ? CSS.escape(s)
            : String(s).replace(/"/g, '\\"');

    // Inert parsing: DOMParser documents never load subresources or run
    // scripts, so block html can be inspected safely before insertion.
    const parseHtml = (html) =>
        new DOMParser().parseFromString(
            String(html == null ? "" : html),
            "text/html"
        ).body;

    const stripHtml = (html) => parseHtml(html).textContent || "";

    const motionQuery = window.matchMedia
        ? matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    const reducedMotion = () => !!(motionQuery && motionQuery.matches);

    const isSafeUrl = (u) => {
        const s = String(u || "");
        if (!s || /[\s"'()<>]/.test(s)) return false;
        return /^https?:\/\//i.test(s) || s.startsWith("/");
    };

    const relTime = (iso) => {
        const t = Date.parse(iso || "");
        if (!Number.isFinite(t)) return "";
        const diff = Date.now() - t;
        const min = Math.round(diff / 60000);
        if (min < 1) return "just now";
        if (min < 60) return min + "m ago";
        const hr = Math.round(min / 60);
        if (hr < 24) return hr + "h ago";
        const d = Math.round(hr / 24);
        if (d < 30) return d + "d ago";
        return new Date(t).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
        });
    };

    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    };

    const api = async (url, method, body) => {
        const headers = {};
        const options = { method, headers, credentials: "same-origin" };
        if (body !== undefined) {
            headers["Content-Type"] = "application/json";
            options.body = JSON.stringify(body);
        }
        if (csrfToken) headers["x-csrf-token"] = csrfToken;
        const res = await fetch(url, options);
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.success !== true) {
            const err = new Error(
                (data && data.error) || "Request failed"
            );
            err.status = res.status;
            err.data = data;
            throw err;
        }
        return data;
    };

    /* ================================================================
       Constants, views, atmospheres, block menu, icons
       ================================================================ */

    const VIEWS = [
        { key: "doc", label: "Doc" },
        { key: "canvas", label: "Canvas" },
        { key: "outline", label: "Outline" },
        { key: "board", label: "Board" },
    ];

    // `sound` now names an AMBIENCE_SCENES key, the scene the mixer defaults
    // to when you pick this atmosphere (and haven't hand-picked one).
    const ATMOSPHERES = [
        { key: "minimal", label: "Minimal", premium: false, sound: null },
        { key: "library", label: "Library", premium: false, sound: "library" },
        { key: "cyber-lab", label: "Cyber Lab", premium: false, sound: "night-city" },
        { key: "command", label: "Command Center", premium: false, sound: "quiet-office" },
        { key: "coffee", label: "Coffee Shop", premium: false, sound: "cafe" },
        { key: "forest", label: "Forest Cabin", premium: true, sound: "forest" },
        { key: "night-city", label: "Night City", premium: true, sound: "night-city" },
        { key: "snow", label: "Snowfall", premium: false, sound: "snow" },
        { key: "paper", label: "Paper Desk", premium: false, sound: "desk" },
        { key: "office", label: "Modern Office", premium: false, sound: "office" },
        { key: "luxury", label: "Luxury Office", premium: true, sound: "quiet-office" },
    ];

    const atmosphereByKey = (key) =>
        ATMOSPHERES.find((a) => a.key === key) || null;

    /* Ambience scenes, real ambient recordings streamed via the YouTube
       IFrame API (the exact tracks curated for each mood), each with a
       procedural WebAudio profile as an always-works fallback for when the
       stream is blocked, offline, or the user prefers the generative source. */
    const AMBIENCE_SCENES = [
        { key: "cafe", label: "Café", yt: "qU8o3_T5y5M", profile: "cafe", icon: "cafe" },
        { key: "night-city", label: "Night city", yt: "l19FqX7MBwc", profile: "night", icon: "city" },
        { key: "desk", label: "Desk", yt: "eH-_GMhH-kk", profile: "room", icon: "desk" },
        { key: "office", label: "Office", yt: "6sQXSdzk6U4", profile: "room", icon: "office" },
        { key: "quiet-office", label: "Quiet office", yt: "aG8tpZLPVvc", profile: "hush", icon: "hush" },
        { key: "library", label: "Library", yt: "0yw6esdsbrU", profile: "hush", icon: "book" },
        { key: "snow", label: "Snow", yt: "sGkh1W5cbH4", profile: "snow", icon: "snow" },
        { key: "forest", label: "Forest", yt: "FUQEecZ0HG0", profile: "rain", icon: "leaf" },
    ];
    const sceneByKey = (key) =>
        AMBIENCE_SCENES.find((s) => s.key === key) || null;

    /* Mixer preferences persist across docs so the room you set up stays set
       up. Volume is 0–1; source is "stream" (real recording) or "generative"
       (procedural). `sceneManual` records that the user hand-picked a scene,
       so switching atmospheres won't quietly override their choice. */
    const AMBIENCE_STORE_KEY = "dw-ambience";
    const loadAmbiencePrefs = () => {
        const base = {
            on: false,
            scene: "cafe",
            volume: 0.45,
            source: "stream",
            sceneManual: false,
        };
        try {
            const raw = localStorage.getItem(AMBIENCE_STORE_KEY);
            if (!raw) return base;
            const saved = JSON.parse(raw);
            if (saved && typeof saved === "object") {
                if (sceneByKey(saved.scene)) base.scene = saved.scene;
                if (typeof saved.volume === "number") {
                    base.volume = Math.max(0, Math.min(1, saved.volume));
                }
                if (saved.source === "generative") base.source = "generative";
                base.sceneManual = !!saved.sceneManual;
            }
        } catch (_) { /* private mode / bad JSON, defaults */ }
        return base;
    };
    const saveAmbiencePrefs = (a) => {
        try {
            localStorage.setItem(
                AMBIENCE_STORE_KEY,
                JSON.stringify({
                    scene: a.scene,
                    volume: a.volume,
                    source: a.source,
                    sceneManual: a.sceneManual,
                })
            );
        } catch (_) { /* ignore */ }
    };

    const BLOCK_MENU = [
        { key: "text", label: "Text", hint: "Plain paragraph" },
        { key: "heading1", label: "Heading 1", hint: "Big section title" },
        { key: "heading2", label: "Heading 2", hint: "Section title" },
        { key: "heading3", label: "Heading 3", hint: "Small title" },
        { key: "todo", label: "To-do", hint: "Checkbox item" },
        { key: "checklist", label: "Checklist", hint: "Three to-dos" },
        { key: "code", label: "Code", hint: "Monospace block" },
        { key: "sticky", label: "Sticky", hint: "A note that floats" },
        { key: "callout", label: "Callout", hint: "Info, warn or success" },
        { key: "quote", label: "Quote", hint: "Pulled words" },
        { key: "table", label: "Table", hint: "Rows and columns" },
        { key: "divider", label: "Divider", hint: "A quiet break" },
        { key: "image", label: "Image", hint: "From a URL" },
        { key: "embed", label: "Embed link", hint: "A titled link card" },
        { key: "frame", label: "Frame", hint: "Canvas group", canvasOnly: true },
        { key: "ai", label: "Ask Astral", hint: "Open the AI dock" },
    ];

    const TURN_INTO = [
        "text",
        "heading1",
        "heading2",
        "heading3",
        "todo",
        "quote",
        "callout",
        "sticky",
        "code",
    ];

    const CALLOUT_TONES = ["info", "warn", "success"];

    // Mirror of the server's total-serialized cap. A world past this is
    // rejected 400, so the engine stops autosaving instead of looping.
    const DW_PAYLOAD_MAX = 400000;

    // Engine-owned inline SVG chrome icons (static strings, never user data).
    const svg = (paths) =>
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
        'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" ' +
        'stroke-linejoin="round" aria-hidden="true">' + paths + "</svg>";

    const ICONS = {
        back: svg('<path d="M15 6l-6 6 6 6" />'),
        doc: svg('<path d="M6 3h9l3 3v15H6z" /><path d="M9 9h6M9 13h6M9 17h4" />'),
        canvas: svg('<rect x="3" y="5" width="8" height="6" rx="1.5" /><rect x="13" y="13" width="8" height="6" rx="1.5" /><path d="M11 8h4a2 2 0 0 1 2 2v3" />'),
        outline: svg('<path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r="1" /><circle cx="4" cy="12" r="1" /><circle cx="4" cy="18" r="1" />'),
        board: svg('<rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="10" rx="1" /><rect x="17" y="4" width="5" height="13" rx="1" />'),
        sparkle: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9z" />'),
        moon: svg('<path d="M20 13.5A8 8 0 1 1 10.5 4 6.5 6.5 0 0 0 20 13.5z" />'),
        side: svg('<rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9.5 4v16" />'),
        more: svg('<circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" />'),
        drag: svg('<circle cx="9" cy="6" r="1.1" /><circle cx="15" cy="6" r="1.1" /><circle cx="9" cy="12" r="1.1" /><circle cx="15" cy="12" r="1.1" /><circle cx="9" cy="18" r="1.1" /><circle cx="15" cy="18" r="1.1" />'),
        trash: svg('<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" />'),
        copy: svg('<rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />'),
        swap: svg('<path d="M4 8h13l-3-3M20 16H7l3 3" />'),
        color: svg('<circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16z" />'),
        pin: svg('<path d="M9 4h6l-1 6 3 3v2H7v-2l3-3z" /><path d="M12 15v5" />'),
        play: svg('<path d="M8 5l11 7-11 7z" />'),
        pause: svg('<path d="M8 5v14M16 5v14" />'),
        mute: svg('<path d="M4 10v4h4l5 4V6l-5 4z" /><path d="M17 9.5l4 5M21 9.5l-4 5" />'),
        snow: svg('<path d="M12 2v20M3.5 7l17 10M20.5 7l-17 10" /><path d="M9.5 3.5L12 5l2.5-1.5M9.5 20.5L12 19l2.5 1.5M4.2 10.6l.3 2.8M19.8 10.6l-.3 2.8" />'),
        plug: svg('<path d="M9 2v6M15 2v6M7 8h10v3a5 5 0 0 1-10 0z" /><path d="M12 16v6" />'),
        book: svg('<path d="M4 5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 0-2 2z" /><path d="M20 19H6a2 2 0 0 1-2-2" />'),
        plus: svg('<path d="M12 5v14M5 12h14" />'),
        close: svg('<path d="M6 6l12 12M18 6L6 18" />'),
        search: svg('<circle cx="11" cy="11" r="6.5" /><path d="M16 16l5 5" />'),
        check: svg('<path d="M5 13l4 4 10-11" />'),
        caret: svg('<path d="M9 6l6 6-6 6" />'),
        sound: svg('<path d="M4 10v4h4l5 4V6l-5 4z" /><path d="M16.5 9.5a4 4 0 0 1 0 5" />'),
        lock: svg('<rect x="6" y="11" width="12" height="9" rx="2" /><path d="M9 11V8a3 3 0 0 1 6 0v3" />'),
        link: svg('<path d="M9.5 14.5l5-5" /><path d="M8 16l-1.5 1.5a3.5 3.5 0 0 1-5-5L4 10" transform="translate(3 -1)" /><path d="M14 6l1.5-1.5a3.5 3.5 0 0 1 5 5L18 12" transform="translate(-2 2)" />'),
    };

    /* ================================================================
       World model, seeds, normalization, projections
       ================================================================ */

    const BLOCK_TYPES = [
        "text",
        "heading",
        "todo",
        "code",
        "sticky",
        "callout",
        "quote",
        "divider",
        "table",
        "image",
        "embed",
        "frame",
    ];

    const makeBlock = (type, html, meta, pos) => {
        const b = {
            id: uid(),
            type,
            html: html || "",
            meta: meta || {},
            order: 0,
            x: 0,
            y: 0,
            w: 480,
        };
        if (pos) {
            b.x = num(pos.x, 0);
            b.y = num(pos.y, 0);
            b.w = num(pos.w, type === "sticky" ? 220 : 480);
            b.__placed = true;
        }
        return b;
    };

    const todayLabel = () =>
        new Date().toLocaleDateString("en-US", {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
        });

    // 20 document types. Each seed ships real scaffolding, a default view
    // and a suggested atmosphere. Blocks are factories so ids stay unique.
    const TYPE_SEEDS = {
        "brainstorm": {
            label: "Brainstorm",
            tagline: "Think in every direction",
            view: "canvas",
            atmosphere: "minimal",
            blocks: () => [
                makeBlock("sticky", "<p>Drop the core idea here.</p>", { color: 3 }, { x: 520, y: 260, w: 260 }),
                makeBlock("sticky", "<p>What problem does it solve?</p>", { color: 1 }, { x: 180, y: 120, w: 220 }),
                makeBlock("sticky", "<p>Who is it for?</p>", { color: 2 }, { x: 860, y: 120, w: 220 }),
                makeBlock("sticky", "<p>What already exists?</p>", { color: 5 }, { x: 180, y: 430, w: 220 }),
                makeBlock("sticky", "<p>The wildest version.</p>", { color: 4 }, { x: 860, y: 430, w: 220 }),
            ],
        },
        "meeting": {
            label: "Meeting",
            tagline: "Decisions that stick",
            view: "doc",
            atmosphere: "office",
            blocks: () => [
                makeBlock("heading", "Meeting notes", { level: 1 }),
                makeBlock("text", "<p>Date, attendees, and why you met.</p>"),
                makeBlock("heading", "Agenda", { level: 2 }),
                makeBlock("todo", "Walk through open items", { checked: false, status: "todo" }),
                makeBlock("heading", "Decisions", { level: 2 }),
                makeBlock("text", "<p>Write each decision as one sentence.</p>"),
                makeBlock("heading", "Action items", { level: 2 }),
                makeBlock("todo", "Owner, task, due date", { checked: false, status: "todo" }),
            ],
        },
        "research": {
            label: "Research",
            tagline: "Follow the threads",
            view: "doc",
            atmosphere: "library",
            blocks: () => [
                makeBlock("heading", "Research", { level: 1 }),
                makeBlock("callout", "<p>Write the question you are trying to answer.</p>", { tone: "info" }),
                makeBlock("heading", "Sources", { level: 2 }),
                makeBlock("text", "<p>Link each source and note why it matters.</p>"),
                makeBlock("heading", "Findings", { level: 2 }),
                makeBlock("text", "<p>Summarize what the evidence says so far.</p>"),
                makeBlock("heading", "Open questions", { level: 2 }),
                makeBlock("todo", "What still needs proof?", { checked: false, status: "todo" }),
            ],
        },
        "story": {
            label: "Story",
            tagline: "Worlds made of words",
            view: "doc",
            atmosphere: "library",
            blocks: () => [
                makeBlock("heading", "Working title", { level: 1 }),
                makeBlock("quote", "<p>One line that sets the tone.</p>"),
                makeBlock("heading", "Chapter one", { level: 2 }),
                makeBlock("text", "<p>Start in the middle of a moment.</p>"),
                makeBlock("text", "<p>Who wants what, and what stands in the way?</p>"),
            ],
        },
        "project-plan": {
            label: "Project Plan",
            tagline: "Now, next, later",
            view: "board",
            atmosphere: "command",
            blocks: () => [
                makeBlock("heading", "Project plan", { level: 1 }),
                makeBlock("text", "<p>State the goal in one sentence.</p>"),
                makeBlock("todo", "Create this plan", { checked: true, status: "done" }),
                makeBlock("todo", "Define the scope", { checked: false, status: "doing" }),
                makeBlock("todo", "List the milestones", { checked: false, status: "todo" }),
                makeBlock("todo", "Ship the first slice", { checked: false, status: "todo" }),
            ],
        },
        "game-design": {
            label: "Game Design",
            tagline: "Pillars, loops, worlds",
            view: "canvas",
            atmosphere: "cyber-lab",
            blocks: () => [
                makeBlock("frame", "", { title: "Pillars", h: 320 }, { x: 120, y: 100, w: 420 }),
                makeBlock("sticky", "<p>Pillar one: the feeling.</p>", { color: 2 }, { x: 150, y: 170, w: 175 }),
                makeBlock("sticky", "<p>Pillar two: the fantasy.</p>", { color: 2 }, { x: 340, y: 170, w: 175 }),
                makeBlock("frame", "", { title: "Core loop", h: 320 }, { x: 640, y: 100, w: 460 }),
                makeBlock("text", "<p>Act</p>", {}, { x: 670, y: 170, w: 170 }),
                makeBlock("text", "<p>Reward</p>", {}, { x: 890, y: 170, w: 170 }),
                makeBlock("text", "<p>Upgrade</p>", {}, { x: 780, y: 300, w: 170 }),
            ],
            edges: (blocks) => [
                { from: blocks[4].id, to: blocks[5].id, label: "" },
                { from: blocks[5].id, to: blocks[6].id, label: "" },
                { from: blocks[6].id, to: blocks[4].id, label: "" },
            ],
        },
        "script": {
            label: "Script",
            tagline: "Every line out loud",
            view: "doc",
            atmosphere: "command",
            blocks: () => [
                makeBlock("heading", "Scene 1", { level: 1 }),
                makeBlock("text", "<p>INT. WORKSHOP. NIGHT.</p>"),
                makeBlock("code", "CHARACTER\nSay the line the way they would say it.", { lang: "" }),
                makeBlock("text", "<p>Action lines stay short and present tense.</p>"),
            ],
        },
        "study-notes": {
            label: "Study Notes",
            tagline: "Learn it twice",
            view: "outline",
            atmosphere: "paper",
            blocks: () => [
                makeBlock("heading", "Topic", { level: 1 }),
                makeBlock("heading", "Key ideas", { level: 2 }),
                makeBlock("text", "<p>Write each idea in your own words.</p>"),
                makeBlock("heading", "Examples", { level: 2 }),
                makeBlock("text", "<p>One worked example beats three definitions.</p>"),
                makeBlock("todo", "Review these notes in two days", { checked: false, status: "todo" }),
            ],
        },
        "wiki": {
            label: "Company Wiki",
            tagline: "One source of truth",
            view: "doc",
            atmosphere: "office",
            blocks: () => [
                makeBlock("heading", "Team wiki", { level: 1 }),
                makeBlock("callout", "<p>Keep this page short. Link out for depth.</p>", { tone: "info" }),
                makeBlock("heading", "How we work", { level: 2 }),
                makeBlock("text", "<p>Rituals, tools, and expectations.</p>"),
                makeBlock("heading", "Key links", { level: 2 }),
                makeBlock("text", "<p>Add the five links people ask for weekly.</p>"),
            ],
        },
        "journal": {
            label: "Journal",
            tagline: "A page a day",
            view: "doc",
            atmosphere: "coffee",
            blocks: () => [
                makeBlock("heading", esc(todayLabel()), { level: 1 }),
                makeBlock("text", "<p>What happened, in plain words.</p>"),
                makeBlock("quote", "<p>One moment worth keeping.</p>"),
                makeBlock("todo", "One small thing for tomorrow", { checked: false, status: "todo" }),
            ],
        },
        "ai-conversation": {
            label: "AI Conversation",
            tagline: "Think with Astral",
            view: "doc",
            atmosphere: "cyber-lab",
            blocks: () => [
                makeBlock("heading", "Working session with Astral", { level: 1 }),
                makeBlock("callout", "<p>Open the Astral dock on the right to work inside this page.</p>", { tone: "info" }),
                makeBlock("heading", "The question", { level: 2 }),
                makeBlock("text", "<p>Write what you are trying to figure out.</p>"),
                makeBlock("heading", "Notes", { level: 2 }),
                makeBlock("text", "<p>Astral's answers land here as blocks you can edit.</p>"),
            ],
        },
        "knowledge-base": {
            label: "Knowledge Base",
            tagline: "Answers that stay put",
            view: "outline",
            atmosphere: "library",
            blocks: () => [
                makeBlock("heading", "Knowledge base", { level: 1 }),
                makeBlock("heading", "Getting started", { level: 2 }),
                makeBlock("text", "<p>The first three things a newcomer needs.</p>"),
                makeBlock("heading", "Guides", { level: 2 }),
                makeBlock("text", "<p>One guide per task, named by the task.</p>"),
                makeBlock("heading", "FAQ", { level: 2 }),
                makeBlock("text", "<p>Real questions, short answers.</p>"),
            ],
        },
        "mind-map": {
            label: "Mind Map",
            tagline: "Branch every thought",
            view: "canvas",
            atmosphere: "minimal",
            blocks: () => [
                makeBlock("sticky", "<p>Central idea</p>", { color: 3 }, { x: 540, y: 280, w: 220 }),
                makeBlock("sticky", "<p>Branch one</p>", { color: 1 }, { x: 200, y: 120, w: 190 }),
                makeBlock("sticky", "<p>Branch two</p>", { color: 2 }, { x: 880, y: 120, w: 190 }),
                makeBlock("sticky", "<p>Branch three</p>", { color: 5 }, { x: 200, y: 460, w: 190 }),
                makeBlock("sticky", "<p>Branch four</p>", { color: 4 }, { x: 880, y: 460, w: 190 }),
            ],
            edges: (blocks) => [
                { from: blocks[0].id, to: blocks[1].id, label: "" },
                { from: blocks[0].id, to: blocks[2].id, label: "" },
                { from: blocks[0].id, to: blocks[3].id, label: "" },
                { from: blocks[0].id, to: blocks[4].id, label: "" },
            ],
        },
        "whiteboard": {
            label: "Whiteboard",
            tagline: "Space to move",
            view: "canvas",
            atmosphere: "minimal",
            blocks: () => [
                makeBlock("sticky", "<p>Start anywhere.</p>", { color: 2 }, { x: 480, y: 260, w: 240 }),
                makeBlock("sticky", "<p>Double-click the plane for a new note.</p>", { color: 5 }, { x: 780, y: 380, w: 240 }),
                makeBlock("frame", "", { title: "Parking lot", h: 240 }, { x: 150, y: 520, w: 380 }),
            ],
        },
        "tech-doc": {
            label: "Technical Doc",
            tagline: "Decisions with reasons",
            view: "doc",
            atmosphere: "command",
            blocks: () => [
                makeBlock("heading", "Technical doc", { level: 1 }),
                makeBlock("text", "<p>What this system does and who calls it.</p>"),
                makeBlock("heading", "Architecture", { level: 2 }),
                makeBlock("text", "<p>The pieces and how data moves between them.</p>"),
                makeBlock("code", "// The smallest example that shows the shape.", { lang: "ts" }),
                makeBlock("heading", "Tradeoffs", { level: 2 }),
                makeBlock("callout", "<p>Record what you gave up while it is fresh.</p>", { tone: "warn" }),
            ],
        },
        "listing": {
            label: "Marketplace Listing",
            tagline: "Make it easy to buy",
            view: "doc",
            atmosphere: "minimal",
            blocks: () => [
                makeBlock("heading", "Listing title", { level: 1 }),
                makeBlock("text", "<p>One paragraph on what this is and why it is good.</p>"),
                makeBlock("heading", "What you get", { level: 2 }),
                makeBlock("text", "<p>List the deliverables, one per line.</p>"),
                makeBlock("heading", "Pricing", { level: 2 }),
                makeBlock("text", "<p>Price, revisions, and turnaround.</p>"),
                makeBlock("callout", "<p>Clear scope sells. Vague scope stalls.</p>", { tone: "success" }),
            ],
        },
        "portfolio": {
            label: "Portfolio",
            tagline: "Show the work",
            view: "doc",
            atmosphere: "minimal",
            blocks: () => [
                makeBlock("heading", "Your name", { level: 1 }),
                makeBlock("text", "<p>Two sentences on what you build and for whom.</p>"),
                makeBlock("heading", "Selected work", { level: 2 }),
                makeBlock("text", "<p>Three projects, each with a result you can point at.</p>"),
                makeBlock("heading", "Contact", { level: 2 }),
                makeBlock("text", "<p>The fastest way to reach you.</p>"),
            ],
        },
        "contract": {
            label: "Contract",
            tagline: "Agree in writing",
            view: "doc",
            atmosphere: "paper",
            blocks: () => [
                makeBlock("heading", "Agreement", { level: 1 }),
                makeBlock("text", "<p>Between: client name and developer name.</p>"),
                makeBlock("heading", "Scope of work", { level: 2 }),
                makeBlock("text", "<p>Exactly what will be delivered, and what will not.</p>"),
                makeBlock("heading", "Payment", { level: 2 }),
                makeBlock("text", "<p>Amount, schedule, and what triggers each payment.</p>"),
                makeBlock("heading", "Terms", { level: 2 }),
                makeBlock("callout", "<p>A template is a starting point, not legal advice.</p>", { tone: "warn" }),
            ],
        },
        "proposal": {
            label: "Proposal",
            tagline: "Win the yes",
            view: "doc",
            atmosphere: "office",
            blocks: () => [
                makeBlock("heading", "Proposal", { level: 1 }),
                makeBlock("text", "<p>One paragraph: their problem, your plan, the price.</p>"),
                makeBlock("heading", "The plan", { level: 2 }),
                makeBlock("todo", "Milestone one", { checked: false, status: "todo" }),
                makeBlock("todo", "Milestone two", { checked: false, status: "todo" }),
                makeBlock("heading", "Investment", { level: 2 }),
                makeBlock("text", "<p>Price, terms, and what happens next.</p>"),
            ],
        },
        "changelog": {
            label: "Changelog",
            tagline: "What changed, when",
            view: "doc",
            atmosphere: "minimal",
            blocks: () => [
                makeBlock("heading", "Changelog", { level: 1 }),
                makeBlock("heading", esc(todayLabel()), { level: 2 }),
                makeBlock("text", "<p>Added: </p><p>Fixed: </p>"),
                makeBlock("divider", ""),
                makeBlock("text", "<p>Copy the entry above for each release.</p>"),
            ],
        },
    };

    const DOC_TYPE_KEYS = Object.keys(TYPE_SEEDS);

    const emptyWorld = () => ({
        v: 2,
        view: "doc",
        camera: { x: 0, y: 0, z: 1 },
        blocks: [],
        edges: [],
        mentions: [],
    });

    const placeLinearBlocks = (blocks) => {
        let y = 80;
        blocks.forEach((b, i) => {
            b.order = i;
            if (!b.__placed) {
                b.x = 80;
                b.y = y;
                if (!b.w) b.w = 480;
            }
            delete b.__placed;
            y += 150;
        });
    };

    const worldFromSeed = (typeKey) => {
        const seed = TYPE_SEEDS[typeKey] || TYPE_SEEDS.brainstorm;
        const blocks = seed.blocks();
        placeLinearBlocks(blocks);
        const world = emptyWorld();
        world.view = seed.view;
        world.blocks = blocks;
        world.edges = seed.edges ? seed.edges(blocks) : [];
        return world;
    };

    // Defensive normalization of a server-provided payload, the engine
    // trusts the shape as little as possible.
    const normalizeWorld = (raw) => {
        if (!raw || typeof raw !== "object" || !Array.isArray(raw.blocks)) {
            return null;
        }
        const world = emptyWorld();
        if (VIEWS.some((v) => v.key === raw.view)) world.view = raw.view;
        const cam = raw.camera || {};
        world.camera = {
            x: clamp(num(cam.x, 0), -200000, 200000),
            y: clamp(num(cam.y, 0), -200000, 200000),
            z: clamp(num(cam.z, 1), 0.25, 2),
        };
        const ids = new Set();
        raw.blocks.slice(0, 600).forEach((b) => {
            if (!b || typeof b !== "object") return;
            const type = BLOCK_TYPES.indexOf(b.type) >= 0 ? b.type : "text";
            let id = typeof b.id === "string" && /^b_[a-z0-9]{4,16}$/.test(b.id)
                ? b.id
                : uid();
            while (ids.has(id)) id = uid();
            ids.add(id);
            world.blocks.push({
                id,
                type,
                html: typeof b.html === "string" ? b.html.slice(0, 40000) : "",
                meta: b.meta && typeof b.meta === "object" ? b.meta : {},
                order: clamp(num(b.order, world.blocks.length), 0, 9999),
                x: clamp(num(b.x, 0), -200000, 200000),
                y: clamp(num(b.y, 0), -200000, 200000),
                w: clamp(num(b.w, 480), 120, 2400),
            });
        });
        world.blocks.sort((a, b) => a.order - b.order);
        world.blocks.forEach((b, i) => {
            b.order = i;
        });
        if (Array.isArray(raw.edges)) {
            raw.edges.slice(0, 400).forEach((e) => {
                if (!e || !ids.has(e.from) || !ids.has(e.to)) return;
                world.edges.push({
                    from: e.from,
                    to: e.to,
                    label: typeof e.label === "string" ? e.label.slice(0, 80) : "",
                });
            });
        }
        if (Array.isArray(raw.mentions)) {
            raw.mentions.slice(0, 100).forEach((m) => {
                if (!m || typeof m.id !== "string") return;
                const kind = ["doc", "user", "workspace"].indexOf(m.kind) >= 0
                    ? m.kind
                    : "doc";
                world.mentions.push({
                    kind,
                    id: m.id.slice(0, 128),
                    label: typeof m.label === "string" ? m.label.slice(0, 120) : "",
                });
            });
        }
        return world;
    };

    // Legacy HTML -> blocks: top-level elements become ordered blocks;
    // consecutive paragraph-ish nodes collapse into one text block.
    const worldFromLegacyHtml = (html) => {
        const world = emptyWorld();
        const body = parseHtml(html);
        const blocks = [];
        let textBuffer = [];
        const flushText = () => {
            if (!textBuffer.length) return;
            blocks.push(makeBlock("text", textBuffer.join("")));
            textBuffer = [];
        };
        Array.from(body.childNodes).forEach((node) => {
            if (node.nodeType === 3) {
                const t = node.textContent.trim();
                if (t) textBuffer.push("<p>" + esc(t) + "</p>");
                return;
            }
            if (node.nodeType !== 1) return;
            const tag = node.tagName.toLowerCase();
            if (tag === "h1" || tag === "h2" || tag === "h3") {
                flushText();
                blocks.push(makeBlock("heading", node.innerHTML, {
                    level: Number(tag.slice(1)),
                }));
                return;
            }
            if (tag === "ul" && node.classList.contains("doc-check")) {
                flushText();
                // Direct children only: a nested sub-list's <li>s belong to
                // their parent item, not the top-level todo list.
                Array.from(node.querySelectorAll(":scope > li")).forEach((li) => {
                    const checked = li.getAttribute("data-checked") === "true" ||
                        li.classList.contains("is-checked");
                    blocks.push(makeBlock("todo", li.innerHTML, {
                        checked,
                        status: checked ? "done" : "todo",
                    }));
                });
                return;
            }
            if (tag === "pre") {
                flushText();
                blocks.push(makeBlock("code", esc(node.textContent || ""), {
                    lang: "",
                }));
                return;
            }
            if (tag === "blockquote") {
                flushText();
                blocks.push(makeBlock("quote", node.innerHTML));
                return;
            }
            if (tag === "table") {
                flushText();
                blocks.push(makeBlock("table", node.outerHTML));
                return;
            }
            if (tag === "hr") {
                flushText();
                blocks.push(makeBlock("divider", ""));
                return;
            }
            if (tag === "div" && node.classList.contains("doc-callout")) {
                flushText();
                blocks.push(makeBlock("callout", node.innerHTML, {
                    tone: "info",
                }));
                return;
            }
            if (tag === "img" || (tag === "figure" && node.querySelector("img"))) {
                const img = tag === "img" ? node : node.querySelector("img");
                const src = img.getAttribute("src") || "";
                if (isSafeUrl(src)) {
                    flushText();
                    blocks.push(makeBlock("image", "", { url: src }));
                    return;
                }
            }
            textBuffer.push(node.outerHTML);
        });
        flushText();
        if (!blocks.length) blocks.push(makeBlock("text", "<p></p>"));
        placeLinearBlocks(blocks);
        world.blocks = blocks;
        return world;
    };

    const sortedBlocks = (world) =>
        world.blocks.slice().sort((a, b) => a.order - b.order);

    const headingTag = (meta) => {
        const level = clamp(num(meta && meta.level, 2), 1, 3);
        return "h" + level;
    };

    // Client mirror of the server's renderBlocksHtml, deterministic linear
    // projection used for the staff save adapter and present slides. The
    // server re-sanitizes everything it receives.
    const renderLinearHtml = (world, subset) => {
        const blocks = subset || sortedBlocks(world);
        const out = [];
        let todoRun = [];
        const flushTodos = () => {
            if (!todoRun.length) return;
            out.push(
                '<ul class="doc-check">' +
                    todoRun
                        .map(
                            (b) =>
                                '<li data-checked="' +
                                (b.meta && b.meta.checked ? "true" : "false") +
                                '">' +
                                b.html +
                                "</li>"
                        )
                        .join("") +
                    "</ul>"
            );
            todoRun = [];
        };
        blocks.forEach((b) => {
            if (b.type === "todo") {
                todoRun.push(b);
                return;
            }
            flushTodos();
            if (b.type === "heading") {
                const tag = headingTag(b.meta);
                out.push("<" + tag + ">" + b.html + "</" + tag + ">");
            } else if (b.type === "text" || b.type === "table") {
                out.push(b.html);
            } else if (b.type === "code") {
                out.push("<pre>" + b.html + "</pre>");
            } else if (b.type === "sticky" || b.type === "callout") {
                out.push('<div class="doc-callout">' + b.html + "</div>");
            } else if (b.type === "quote") {
                out.push("<blockquote>" + b.html + "</blockquote>");
            } else if (b.type === "divider") {
                out.push("<hr />");
            } else if (b.type === "image") {
                const url = b.meta && isSafeUrl(b.meta.url) ? b.meta.url : "";
                if (url) {
                    out.push(
                        '<p><a href="' + esc(url) + '">' + esc(url) + "</a></p>"
                    );
                }
            } else if (b.type === "embed") {
                const url = b.meta && isSafeUrl(b.meta.url) ? b.meta.url : "";
                if (url) {
                    const title = (b.meta && b.meta.title) || url;
                    out.push(
                        '<p><a href="' + esc(url) + '">' + esc(title) + "</a></p>"
                    );
                }
            } else if (b.type === "frame") {
                out.push("<h2>" + esc((b.meta && b.meta.title) || "Frame") + "</h2>");
            }
        });
        flushTodos();
        return out.join("\n");
    };

    const blockPlainText = (b) => {
        if (b.type === "code") return stripHtml(b.html);
        if (b.type === "image") return (b.meta && b.meta.url) || "";
        if (b.type === "embed") {
            return ((b.meta && b.meta.title) || "") + " " +
                ((b.meta && b.meta.url) || "");
        }
        if (b.type === "frame") return (b.meta && b.meta.title) || "";
        return stripHtml(b.html);
    };

    const plainTextOf = (world, cap) => {
        const lines = [];
        sortedBlocks(world).forEach((b) => {
            const text = blockPlainText(b).trim();
            if (!text && b.type !== "divider") return;
            if (b.type === "heading") {
                lines.push("#".repeat(clamp(num(b.meta.level, 2), 1, 3)) + " " + text);
            } else if (b.type === "todo") {
                lines.push((b.meta && b.meta.checked ? "[x] " : "[ ] ") + text);
            } else if (b.type === "divider") {
                lines.push("---");
            } else {
                lines.push(text);
            }
        });
        const joined = lines.join("\n");
        return cap ? joined.slice(0, cap) : joined;
    };

    // Serialize: clamp everything and rebuild doc mentions from the actual
    // anchors so the payload never drifts from the visible chips.
    const serializeWorld = (world) => {
        const blocks = sortedBlocks(world).slice(0, 600);
        const mentions = [];
        const seenMentions = new Set();
        const pushMention = (kind, id, label) => {
            const key = kind + ":" + id;
            if (!id || seenMentions.has(key) || mentions.length >= 100) return;
            seenMentions.add(key);
            mentions.push({
                kind,
                id: String(id).slice(0, 128),
                label: String(label || "").slice(0, 120),
            });
        };
        blocks.forEach((b) => {
            if (!b.html || b.html.indexOf("dw-mention") < 0) return;
            const body = parseHtml(b.html);
            Array.from(body.querySelectorAll("a.dw-mention")).forEach((a) => {
                const href = a.getAttribute("href") || "";
                // Workspace docs live at /workspaces/documents/:id, staff
                // docs at /documents/:id, recognize both anchors.
                const match = href.match(
                    /^\/(?:workspaces\/)?documents\/(.+)$/
                );
                if (!match) return;
                let id = match[1];
                try {
                    id = decodeURIComponent(id);
                } catch (_) { /* keep raw */ }
                pushMention("doc", id, a.textContent || "");
            });
        });
        (world.mentions || []).forEach((m) => {
            if (m && m.kind !== "doc") pushMention(m.kind, m.id, m.label);
        });
        return {
            v: 2,
            view: VIEWS.some((v) => v.key === world.view) ? world.view : "doc",
            camera: {
                x: clamp(num(world.camera.x, 0), -200000, 200000),
                y: clamp(num(world.camera.y, 0), -200000, 200000),
                z: clamp(num(world.camera.z, 1), 0.25, 2),
            },
            blocks: blocks.map((b, i) => ({
                id: b.id,
                type: b.type,
                html: String(b.html || "").slice(0, 40000),
                meta: b.meta || {},
                order: i,
                x: clamp(num(b.x, 0), -200000, 200000),
                y: clamp(num(b.y, 0), -200000, 200000),
                w: clamp(num(b.w, 480), 120, 2400),
            })),
            edges: (world.edges || [])
                .filter(
                    (e) =>
                        e &&
                        blocks.some((b) => b.id === e.from) &&
                        blocks.some((b) => b.id === e.to)
                )
                .slice(0, 400)
                .map((e) => ({
                    from: e.from,
                    to: e.to,
                    label: String(e.label || "").slice(0, 80),
                })),
            mentions,
        };
    };

    /* ================================================================
       Ambience, the mixer engine.

       Two sources behind one façade:
         • "stream", the curated real recording for a scene, played through
           the YouTube IFrame API (hidden 1×1 player, looped, volume-mapped).
         • "generative", a procedural WebAudio loop; always works, no ads,
           and the automatic fallback whenever a stream is blocked/removed.

       The AudioContext and the YT script both spin up only on the first
       user gesture (a mixer click). Volume is 0–1 and applies live to both.
       ================================================================ */

    const Ambience = (() => {
        let volume01 = 0.45;
        let statusCb = null;
        let status = "idle"; // idle | loading | streaming | generative | error
        const emit = (s) => {
            status = s;
            if (statusCb) {
                try {
                    statusCb(s);
                } catch (_) { /* ignore */ }
            }
        };

        /* ---------- procedural engine (generative source / fallback) ------ */
        let ctx = null;
        let master = null;
        let teardown = [];
        let proceduralProfile = null;
        // Procedural loops are meant to sit under the work, not over it, so the
        // master caps low; streamed recordings ride the player's own 0–100.
        const gainFor = (v) => Math.max(0, Math.min(1, v)) * 0.14;

        const ensureContext = () => {
            if (ctx) return ctx;
            const Ctor = window.AudioContext || window.webkitAudioContext;
            if (!Ctor) return null;
            ctx = new Ctor();
            master = ctx.createGain();
            master.gain.value = gainFor(volume01);
            master.connect(ctx.destination);
            document.addEventListener("visibilitychange", () => {
                if (!ctx) return;
                if (document.visibilityState === "hidden") {
                    ctx.suspend().catch(() => {});
                } else if (proceduralProfile) {
                    ctx.resume().catch(() => {});
                }
            });
            return ctx;
        };

        const noiseBuffer = (brown) => {
            const seconds = 4;
            const rate = ctx.sampleRate;
            const buffer = ctx.createBuffer(1, rate * seconds, rate);
            const data = buffer.getChannelData(0);
            let last = 0;
            for (let i = 0; i < data.length; i += 1) {
                const white = Math.random() * 2 - 1;
                if (brown) {
                    last = (last + 0.02 * white) / 1.02;
                    data[i] = last * 3.5;
                } else {
                    data[i] = white;
                }
            }
            return buffer;
        };

        const loopNoise = (brown) => {
            const src = ctx.createBufferSource();
            src.buffer = noiseBuffer(brown);
            src.loop = true;
            src.start();
            teardown.push(() => {
                try {
                    src.stop();
                } catch (_) { /* already stopped */ }
            });
            return src;
        };

        const startProfile = (name) => {
            if (!ctx || !name) return;
            if (name === "room" || name === "hush") {
                const src = loopNoise(true);
                const lp = ctx.createBiquadFilter();
                lp.type = "lowpass";
                lp.frequency.value = name === "hush" ? 200 : 260;
                const g = ctx.createGain();
                g.gain.value = name === "hush" ? 0.3 : 0.5;
                src.connect(lp).connect(g).connect(master);
            } else if (name === "snow") {
                // soft wind bed: brown noise, gentle lowpass, slow gusts
                const src = loopNoise(true);
                const lp = ctx.createBiquadFilter();
                lp.type = "lowpass";
                lp.frequency.value = 420;
                const g = ctx.createGain();
                g.gain.value = 0.34;
                src.connect(lp).connect(g).connect(master);
                const gust = setInterval(() => {
                    if (!ctx || ctx.state !== "running") return;
                    const t = ctx.currentTime;
                    g.gain.cancelScheduledValues(t);
                    g.gain.setValueAtTime(g.gain.value, t);
                    g.gain.linearRampToValueAtTime(
                        0.22 + Math.random() * 0.2,
                        t + 3.2
                    );
                    lp.frequency.linearRampToValueAtTime(
                        360 + Math.random() * 200,
                        t + 3.2
                    );
                }, 3400);
                teardown.push(() => clearInterval(gust));
            } else if (name === "rain") {
                const src = loopNoise(false);
                const hp = ctx.createBiquadFilter();
                hp.type = "highpass";
                hp.frequency.value = 500;
                const lp = ctx.createBiquadFilter();
                lp.type = "lowpass";
                lp.frequency.value = 5200;
                const g = ctx.createGain();
                g.gain.value = 0.32;
                src.connect(hp).connect(lp).connect(g).connect(master);
                const gust = setInterval(() => {
                    if (!ctx || ctx.state !== "running") return;
                    const t = ctx.currentTime;
                    g.gain.cancelScheduledValues(t);
                    g.gain.setValueAtTime(g.gain.value, t);
                    g.gain.linearRampToValueAtTime(
                        0.2 + Math.random() * 0.28,
                        t + 2.4
                    );
                }, 2600);
                teardown.push(() => clearInterval(gust));
            } else if (name === "cafe") {
                const src = loopNoise(true);
                const bp = ctx.createBiquadFilter();
                bp.type = "bandpass";
                bp.frequency.value = 640;
                bp.Q.value = 0.7;
                const g = ctx.createGain();
                g.gain.value = 0.42;
                src.connect(bp).connect(g).connect(master);
                const murmur = setInterval(() => {
                    if (!ctx || ctx.state !== "running") return;
                    const t = ctx.currentTime;
                    bp.frequency.cancelScheduledValues(t);
                    bp.frequency.setValueAtTime(bp.frequency.value, t);
                    bp.frequency.linearRampToValueAtTime(
                        420 + Math.random() * 520,
                        t + 1.8
                    );
                }, 2000);
                teardown.push(() => clearInterval(murmur));
            } else if (name === "night") {
                const bed = loopNoise(true);
                const lp = ctx.createBiquadFilter();
                lp.type = "lowpass";
                lp.frequency.value = 160;
                const bedGain = ctx.createGain();
                bedGain.gain.value = 0.3;
                bed.connect(lp).connect(bedGain).connect(master);
                const ticks = setInterval(() => {
                    if (!ctx || ctx.state !== "running") return;
                    if (Math.random() < 0.45) return;
                    const t = ctx.currentTime;
                    const osc = ctx.createOscillator();
                    osc.type = "sine";
                    osc.frequency.value = 900 + Math.random() * 1400;
                    const g = ctx.createGain();
                    g.gain.setValueAtTime(0.0001, t);
                    g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
                    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
                    osc.connect(g).connect(master);
                    osc.start(t);
                    osc.stop(t + 0.26);
                }, 2400);
                teardown.push(() => clearInterval(ticks));
            }
        };

        const stopProcedural = () => {
            teardown.forEach((fn) => fn());
            teardown = [];
            proceduralProfile = null;
        };

        const startProcedural = (profile) => {
            if (!ensureContext()) return false;
            ctx.resume().catch(() => {});
            stopProcedural();
            proceduralProfile = profile || "room";
            startProfile(proceduralProfile);
            return true;
        };

        /* ---------- streamed source (YouTube IFrame API) ------------------ */
        let ytPlayer = null;
        let ytHost = null;
        let ytApiPromise = null;
        let fallbackProfile = null;
        // Serialize player creation: the IFrame API attaches no transport
        // methods until onReady, so two quick scene clicks during first load
        // must not each spawn a player. pendingVideo is the latest desired scene.
        let ytReady = false;
        let ytCreating = false;
        let pendingVideo = null;

        const loadYtApi = () => {
            if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
            if (ytApiPromise) return ytApiPromise;
            ytApiPromise = new Promise((resolve) => {
                let settled = false;
                let tries = 0;
                let iv = null;
                const done = (value) => {
                    if (settled) return;
                    settled = true;
                    if (iv) clearInterval(iv);
                    resolve(value);
                };
                const prior = window.onYouTubeIframeAPIReady;
                window.onYouTubeIframeAPIReady = () => {
                    if (typeof prior === "function") {
                        try {
                            prior();
                        } catch (_) { /* ignore */ }
                    }
                };
                iv = setInterval(() => {
                    if (window.YT && window.YT.Player) done(window.YT);
                    else if (++tries > 120) done(null);
                }, 100);
                const s = document.createElement("script");
                s.src = "https://www.youtube.com/iframe_api";
                s.async = true;
                s.onerror = () => done(null); // also clears the poll interval
                document.head.appendChild(s);
            });
            return ytApiPromise;
        };

        const ensureHost = () => {
            if (ytHost && document.body.contains(ytHost)) return ytHost;
            const wrap = document.createElement("div");
            wrap.setAttribute("aria-hidden", "true");
            wrap.style.cssText =
                "position:fixed;left:-9999px;bottom:0;width:1px;height:1px;" +
                "overflow:hidden;opacity:0;pointer-events:none;";
            const inner = document.createElement("div");
            wrap.appendChild(inner);
            document.body.appendChild(wrap);
            ytHost = inner;
            return inner;
        };

        const toFallback = () => {
            if (startProcedural(fallbackProfile)) emit("generative");
            else emit("error");
        };

        const createPlayer = (videoId, YT) => {
            const host = ensureHost();
            try {
                ytPlayer = new YT.Player(host, {
                    host: "https://www.youtube-nocookie.com",
                    width: "1",
                    height: "1",
                    videoId,
                    playerVars: {
                        autoplay: 1,
                        controls: 0,
                        disablekb: 1,
                        loop: 1,
                        playlist: videoId,
                        modestbranding: 1,
                        playsinline: 1,
                        rel: 0,
                        fs: 0,
                        iv_load_policy: 3,
                    },
                    events: {
                        onReady: (e) => {
                            ytReady = true;
                            ytCreating = false;
                            try {
                                // A newer scene may have been requested while
                                // the player was initializing, honor it.
                                const want = pendingVideo || videoId;
                                if (want && want !== videoId) {
                                    e.target.loadVideoById({ videoId: want });
                                }
                                e.target.setVolume(Math.round(volume01 * 100));
                                e.target.playVideo();
                            } catch (_) { /* ignore */ }
                        },
                        onStateChange: (e) => {
                            if (e.data === YT.PlayerState.PLAYING) {
                                emit("streaming");
                            } else if (e.data === YT.PlayerState.ENDED) {
                                try {
                                    e.target.playVideo();
                                } catch (_) { /* ignore */ }
                            }
                        },
                        onError: () => {
                            // removed / region-blocked / embedding disabled
                            ytCreating = false;
                            try {
                                ytPlayer && ytPlayer.stopVideo();
                            } catch (_) { /* ignore */ }
                            toFallback();
                        },
                    },
                });
            } catch (_) {
                ytCreating = false;
                toFallback();
            }
        };

        const stopStream = () => {
            if (ytPlayer) {
                try {
                    ytPlayer.pauseVideo();
                } catch (_) { /* ignore */ }
            }
        };

        const playStream = async (videoId, profile) => {
            stopProcedural();
            fallbackProfile = profile;
            pendingVideo = videoId; // latest requested scene wins
            emit("loading");
            const YT = await loadYtApi();
            if (!YT || !YT.Player) {
                toFallback();
                return;
            }
            // pendingVideo may have advanced while awaiting the API.
            const want = pendingVideo || videoId;
            if (
                ytPlayer &&
                ytReady &&
                typeof ytPlayer.loadVideoById === "function"
            ) {
                try {
                    ytPlayer.loadVideoById({ videoId: want });
                    ytPlayer.setVolume(Math.round(volume01 * 100));
                    ytPlayer.playVideo();
                    return;
                } catch (_) {
                    try {
                        ytPlayer.destroy();
                    } catch (__) { /* ignore */ }
                    ytPlayer = null;
                    ytReady = false;
                }
            }
            // A creation is already in flight, its onReady will pick up
            // pendingVideo, so don't spawn a second player.
            if (ytCreating) return;
            ytCreating = true;
            createPlayer(want, YT);
        };

        /* ---------- public façade ---------------------------------------- */
        return {
            onStatus(cb) {
                statusCb = cb;
            },
            getStatus() {
                return status;
            },
            getVolume() {
                return volume01;
            },
            setVolume(v) {
                volume01 = Math.max(0, Math.min(1, v));
                if (master) master.gain.value = gainFor(volume01);
                if (ytPlayer) {
                    try {
                        ytPlayer.setVolume(Math.round(volume01 * 100));
                    } catch (_) { /* ignore */ }
                }
            },
            stop() {
                stopStream();
                stopProcedural();
                if (ctx) ctx.suspend().catch(() => {});
                emit("idle");
            },
            // Called from a click handler (user gesture).
            // scene: an AMBIENCE_SCENES entry; source: "stream" | "generative".
            play(scene, source) {
                if (!scene) return;
                if (source === "generative" || !scene.yt) {
                    stopStream();
                    if (startProcedural(scene.profile)) emit("generative");
                    else emit("error");
                    return;
                }
                playStream(scene.yt, scene.profile);
            },
        };
    })();

    /* ================================================================
       Editor
       ================================================================ */

    function bootEditor(root, cfg) {
        const stage = root.querySelector("[data-dw-stage]");
        const fallback = root.querySelector("[data-dw-fallback]");
        if (!stage) return;

        const mode = cfg.mode === "staff" ? "staff" : "workspace";
        const caps = cfg.capabilities || {};
        const canEdit = caps.canEdit === false ? false : true;
        // Both products send explicit capabilities now (Living Documents).
        // Workspace manage (sharing, pinning) means "owner"; configs without
        // the key keep the historical editor == manager rule. Staff pinning
        // needs manage on the server either way.
        const canManage =
            mode === "workspace"
                ? typeof caps.canManage === "boolean"
                    ? caps.canManage
                    : canEdit
                : caps.canManage === true;
        // Living Documents verbs: absent -> false (plain viewers).
        const canComment = caps.canComment === true;
        const canSuggest = caps.canSuggest === true;
        const canApprove = caps.canApprove === true;
        void canComment; // reserved: decision writes ride canEdit (server rule)
        const doc = cfg.doc || null;
        const docsIndex = Array.isArray(cfg.docsIndex) ? cfg.docsIndex : [];
        // Where a doc id resolves as a page, for mentions/palette jumps.
        const DOC_BASE =
            mode === "staff" ? "/documents/" : "/workspaces/documents/";

        /* ---- World bootstrap ---- */
        let world = null;
        let seededType = null;
        let seedCaptured = false;
        if (doc && doc.world) world = normalizeWorld(doc.world);
        if (!world && doc && doc.legacyHtml) {
            world = worldFromLegacyHtml(doc.legacyHtml);
        }
        if (!world) {
            const seedKey =
                cfg.seedType && TYPE_SEEDS[cfg.seedType] ? cfg.seedType : null;
            if (seedKey) {
                world = worldFromSeed(seedKey);
                seededType = seedKey;
            } else {
                world = emptyWorld();
                world.blocks = [makeBlock("text", "<p></p>")];
                placeLinearBlocks(world.blocks);
            }
            // Quick-capture text from the home page (?qn=) lands as one new
            // block appended after the seed. Place ONLY this block so a canvas
            // seed keeps its hand-placed coordinates (re-running
            // placeLinearBlocks over everything would flatten them).
            if (typeof cfg.seedText === "string" && cfg.seedText.trim()) {
                const captured = makeBlock(
                    "text",
                    "<p>" + esc(cfg.seedText.trim().slice(0, 240)) + "</p>"
                );
                captured.order = world.blocks.length;
                captured.x = 80;
                captured.y = 80 + captured.order * 150;
                captured.__placed = true;
                world.blocks.push(captured);
                seedCaptured = true;
            }
        }

        const seedAtmosphere = seededType
            ? TYPE_SEEDS[seededType].atmosphere
            : null;

        const state = {
            docId: (doc && doc.id) || cfg.docId || "",
            title: (doc && doc.title) || "",
            icon: (doc && doc.icon) || null,
            coverUrl: (doc && doc.coverUrl) || null,
            docType: (doc && doc.docType) || seededType || null,
            atmosphere:
                (doc && doc.atmosphere) || seedAtmosphere || "minimal",
            pinned: !!(doc && doc.pinned),
            // Only ship `pinned` after the user toggles it HERE, echoing
            // the load-time value on every autosave would silently revert
            // pins made from the library/hub while the editor is open.
            pinnedDirty: false,
            view: world.view,
            read: false,
            gen: 0,
            savedGen: 0,
            committing: false,
            saveTimer: null,
            retryTimer: null,
            focusedBlockId: null,
            selectedBlockId: null,
            ambience: loadAmbiencePrefs(),
        };
        let staffEndpoint = cfg.endpoint || "";

        /* ---- Layer stack (Escape closes topmost) ---- */
        const layers = [];
        const pushLayer = (name, close) => {
            const entry = { name, close };
            layers.push(entry);
            return entry;
        };
        const removeLayer = (entry) => {
            const i = layers.indexOf(entry);
            if (i >= 0) layers.splice(i, 1);
        };
        const closeTopLayer = () => {
            const top = layers[layers.length - 1];
            if (!top) return false;
            top.close();
            return true;
        };

        /* ---- Block helpers ---- */
        const getBlock = (id) => world.blocks.find((b) => b.id === id) || null;
        const renumber = () => {
            sortedBlocks(world).forEach((b, i) => {
                b.order = i;
            });
        };
        const insertBlockAfter = (block, afterId) => {
            const list = sortedBlocks(world);
            let at = list.length;
            if (afterId) {
                const i = list.findIndex((b) => b.id === afterId);
                if (i >= 0) at = i + 1;
            }
            list.splice(at, 0, block);
            list.forEach((b, i) => {
                b.order = i;
            });
            if (!world.blocks.includes(block)) world.blocks.push(block);
            // Give canvas placement near the previous block.
            const prev = at > 0 ? list[at - 1] : null;
            if (prev && !block.__placed) {
                block.x = prev.x + 24;
                block.y = prev.y + 130;
            }
            delete block.__placed;
            return block;
        };
        const removeBlock = (id) => {
            const i = world.blocks.findIndex((b) => b.id === id);
            if (i < 0) return;
            world.blocks.splice(i, 1);
            world.edges = world.edges.filter(
                (e) => e.from !== id && e.to !== id
            );
            renumber();
        };

        /* ---- Status pill + persistence ---- */
        let statusEl = null;
        const setStatus = (kind, label) => {
            if (!statusEl) return;
            statusEl.setAttribute("data-state", kind);
            const labelEl = statusEl.querySelector(".dw-status__label");
            if (labelEl) labelEl.textContent = label;
        };

        const isDirty = () => state.gen !== state.savedGen;

        function markDirty() {
            if (!canEdit) return;
            state.gen += 1;
            setStatus("editing", "Editing…");
            scheduleSideUpdate();
            if (state.saveTimer) clearTimeout(state.saveTimer);
            state.saveTimer = setTimeout(() => {
                state.saveTimer = null;
                doSave();
            }, 900);
        }

        async function saveWorkspace() {
            const payload = {
                title: state.title || "Untitled",
                icon: state.icon,
                coverUrl: state.coverUrl,
                atmosphere: state.atmosphere,
                world: serializeWorld(world),
            };
            const sentPinned = state.pinnedDirty ? state.pinned : null;
            if (sentPinned !== null) payload.pinned = sentPinned;
            if (state.docType) payload.docType = state.docType;
            if (state.docId) payload.id = state.docId;
            if (cfg.workspaceId) payload.workspaceId = cfg.workspaceId;
            const data = await api(cfg.endpoint, "POST", payload);
            if (sentPinned !== null && sentPinned === state.pinned) {
                state.pinnedDirty = false;
            }
            if (!state.docId && data.doc && data.doc.id) {
                state.docId = data.doc.id;
                history.replaceState(
                    null,
                    "",
                    "/workspaces/documents/" +
                        encodeURIComponent(state.docId)
                );
                // The doc now has a home: flush any envelope the user edited
                // before the id existed (it was waiting for exactly this).
                if (livingDirty && cfg.livingEndpoint) scheduleLivingSave();
            }
        }

        async function saveStaff() {
            const body = {
                title: state.title || "Untitled",
                content: renderLinearHtml(world),
                contentFormat: "html",
                icon: state.icon || null,
                atmosphere: state.atmosphere || null,
                blocksJson: JSON.stringify(serializeWorld(world)),
            };
            if (state.docType) body.docType = state.docType;
            // pinned is a manage-level field server-side; sending it from an
            // edit-only session would fail the whole save.
            const sentPinned =
                canManage && state.pinnedDirty ? !!state.pinned : null;
            if (sentPinned !== null) body.pinned = sentPinned;
            if (state.docId && staffEndpoint) {
                await api(staffEndpoint, "PUT", body);
                if (sentPinned !== null && sentPinned === !!state.pinned) {
                    state.pinnedDirty = false;
                }
                return;
            }
            const createBody = Object.assign(
                {},
                cfg.staffDefaults || {},
                body
            );
            const data = await api(
                cfg.createEndpoint || "/api/documents",
                "POST",
                createBody
            );
            const created = data.document || data.doc || null;
            const createdId = (created && created.id) || data.id || null;
            if (createdId) {
                state.docId = createdId;
                staffEndpoint =
                    "/api/documents/" + encodeURIComponent(createdId);
                history.replaceState(
                    null,
                    "",
                    "/documents/" + encodeURIComponent(createdId)
                );
                // The doc now has a home: flush any envelope the user edited
                // before the id existed (it was waiting for exactly this).
                if (livingDirty && cfg.livingEndpoint) scheduleLivingSave();
            }
            if (sentPinned !== null && sentPinned === !!state.pinned) {
                state.pinnedDirty = false;
            }
        }

        // Returns Promise<boolean>: true only when the current dirty
        // generation is VERIFIED committed to the server (or there was
        // nothing to save). Resolves false on the terminal size guard, a
        // failed POST, or while a create is still in flight, callers that
        // must confirm a landed save (e.g. approving an add_blocks
        // suggestion) key off this so they never report "applied" for
        // blocks that were dropped. markDirty-driven autosaves ignore the
        // return value, so their behavior is unchanged.
        async function doSave() {
            if (!canEdit) return false;
            if (!isDirty()) {
                setStatus("ready", "Ready");
                return true;
            }
            // Terminal guard: a world past the server cap can only ever fail
            // with a 400, so stop here rather than retry every 4s forever.
            // The next edit that shrinks it re-enters this path and saves.
            if (JSON.stringify(serializeWorld(world)).length > DW_PAYLOAD_MAX) {
                if (state.saveTimer) {
                    clearTimeout(state.saveTimer);
                    state.saveTimer = null;
                }
                if (state.retryTimer) {
                    clearTimeout(state.retryTimer);
                    state.retryTimer = null;
                }
                setStatus("error", "Document is too large to autosave.");
                return false;
            }
            if (state.committing) {
                // A create in flight must assign an id before follow-ups,
                // or rapid edits would spawn duplicate documents.
                if (state.saveTimer) clearTimeout(state.saveTimer);
                state.saveTimer = setTimeout(() => {
                    state.saveTimer = null;
                    doSave();
                }, 400);
                return false;
            }
            state.committing = true;
            const gen = state.gen;
            setStatus("saving", "Saving…");
            let ok = false;
            try {
                if (mode === "staff") await saveStaff();
                else await saveWorkspace();
                state.savedGen = gen;
                ok = true;
                if (state.retryTimer) {
                    clearTimeout(state.retryTimer);
                    state.retryTimer = null;
                }
                setStatus("saved", isDirty() ? "Editing…" : "Saved");
            } catch (err) {
                setStatus("error", "Save failed. Retrying…");
                if (state.retryTimer) clearTimeout(state.retryTimer);
                state.retryTimer = setTimeout(() => {
                    state.retryTimer = null;
                    doSave();
                }, 4000);
            } finally {
                state.committing = false;
            }
            if (isDirty() && !state.saveTimer && !state.retryTimer) {
                state.saveTimer = setTimeout(() => {
                    state.saveTimer = null;
                    doSave();
                }, 200);
            }
            return ok;
        }

        // Returns the doSave() Promise<boolean> so awaitable callers can
        // confirm the save landed; fire-and-forget callers may ignore it.
        const forceSave = () => {
            if (state.saveTimer) {
                clearTimeout(state.saveTimer);
                state.saveTimer = null;
            }
            return doSave();
        };

        window.addEventListener("beforeunload", (e) => {
            // Guard both pipelines: the world autosave AND a pending/in-flight/
            // failed-retry living envelope save (its own endpoint, own dirty
            // flag). livingDirty is initialized below and only read on unload.
            if (!isDirty() && !livingDirty) return;
            e.preventDefault();
            e.returnValue = "";
        });

        /* ---- Living Documents: envelope model + saver ----
           The structured envelope (status/roles/decisions/references/
           dependencies/task links/sharing) is server-authoritative and is
           saved through its OWN endpoint; it never rides the world autosave.
           Every successful save REPLACES the local model with the server's
           echo (decision stamps, dropped entries, permission rules). */

        const LIVING_STATUSES = [
            { key: "draft", label: "Draft" },
            { key: "in_review", label: "In review" },
            { key: "approved", label: "Approved" },
            { key: "deprecated", label: "Deprecated" },
            { key: "archived", label: "Archived" },
        ];
        const livingStatusMeta = (key) =>
            LIVING_STATUSES.find((s) => s.key === key) || null;
        const DEPENDENCY_RELS = [
            { key: "depends_on", label: "Depends on" },
            { key: "supersedes", label: "Supersedes" },
            { key: "replaces", label: "Replaces" },
            { key: "blocks", label: "Blocks" },
        ];
        const relLabel = (key) => {
            const r = DEPENDENCY_RELS.find((x) => x.key === key);
            return r ? r.label : key;
        };
        const LIVING_CAPS = {
            roles: 20,
            decisions: 100,
            references: 100,
            dependencies: 50,
            taskIds: 50,
        };
        const SHARING_PERMS = [
            ["read", "Read"],
            ["comment", "Comment"],
            ["suggest", "Suggest"],
            ["edit", "Edit"],
            ["approve", "Approve"],
        ];

        // Entry ids match the server's /^[a-z]{1,2}_[a-z0-9]{4,16}$/ with the
        // d / r / p prefixes it expects (decision/reference/dependency).
        const livingUid = (prefix) => {
            let s = "";
            while (s.length < 10) s += Math.random().toString(36).slice(2);
            return prefix + "_" + s.replace(/[^a-z0-9]/g, "").slice(0, 8);
        };

        const emptyLivingModel = () => ({
            v: 1,
            status: null,
            roles: [],
            decisions: [],
            references: [],
            dependencies: [],
            links: { taskIds: [] },
        });

        // Defensive copy of a server envelope (or null) into a mutable model.
        // Ids stay VERBATIM (VinDB ids can contain spaces), never trimmed.
        const normalizeLivingModel = (raw) => {
            const m = emptyLivingModel();
            if (!raw || typeof raw !== "object") return m;
            if (
                typeof raw.status === "string" &&
                livingStatusMeta(raw.status)
            ) {
                m.status = raw.status;
            }
            if (Array.isArray(raw.roles)) {
                m.roles = raw.roles
                    .filter((r) => r && typeof r === "object" && r.label)
                    .map((r) => {
                        const role = {
                            key: String(r.key || ""),
                            label: String(r.label),
                        };
                        if (r.note) role.note = String(r.note);
                        return role;
                    });
            }
            if (Array.isArray(raw.decisions)) {
                m.decisions = raw.decisions
                    .filter((d) => d && typeof d === "object" && d.id && d.title)
                    .map((d) => {
                        const dec = {
                            id: String(d.id),
                            title: String(d.title),
                        };
                        if (d.detail) dec.detail = String(d.detail);
                        if (d.decidedAt) dec.decidedAt = String(d.decidedAt);
                        if (d.decidedBy && typeof d.decidedBy === "object") {
                            dec.decidedBy = {
                                id: String(d.decidedBy.id || ""),
                                name: String(d.decidedBy.name || ""),
                            };
                        }
                        return dec;
                    });
            }
            if (Array.isArray(raw.references)) {
                m.references = raw.references
                    .filter(
                        (r) =>
                            r && typeof r === "object" && r.id && r.label &&
                            r.kind
                    )
                    .map((r) => {
                        const ref = {
                            id: String(r.id),
                            kind: String(r.kind),
                            label: String(r.label),
                        };
                        if (r.href) ref.href = String(r.href);
                        if (r.targetId) ref.targetId = String(r.targetId);
                        return ref;
                    });
            }
            if (Array.isArray(raw.dependencies)) {
                m.dependencies = raw.dependencies
                    .filter(
                        (d) =>
                            d && typeof d === "object" && d.id && d.label &&
                            d.rel && d.kind
                    )
                    .map((d) => {
                        const dep = {
                            id: String(d.id),
                            rel: String(d.rel),
                            kind: String(d.kind),
                            label: String(d.label),
                        };
                        if (d.href) dep.href = String(d.href);
                        if (d.targetId) dep.targetId = String(d.targetId);
                        return dep;
                    });
            }
            if (raw.links && Array.isArray(raw.links.taskIds)) {
                m.links.taskIds = raw.links.taskIds.filter(
                    (t) => typeof t === "string" && t
                );
            }
            const ws = raw.permissions && raw.permissions.workspace;
            if (ws && typeof ws === "object" && ws.read === true) {
                m.permissions = {
                    workspace: {
                        read: true,
                        comment: ws.comment === true,
                        suggest: ws.suggest === true,
                        edit: ws.edit === true,
                        approve: ws.approve === true,
                    },
                };
            }
            return m;
        };

        let livingModel = normalizeLivingModel(doc && doc.living);
        const livingHasStructure = () =>
            !!(
                livingModel.status ||
                livingModel.roles.length ||
                livingModel.references.length ||
                livingModel.dependencies.length ||
                livingModel.links.taskIds.length ||
                livingModel.permissions
            );
        // Once the owner opts into structure the full editor stays out,
        // even while the envelope is still empty (session-local).
        let structExpanded = false;

        let livingTimer = null;
        let livingSaving = false;
        let livingQueued = false;
        let livingRetried = false;
        let livingWaitTries = 0;
        let livingGen = 0; // bumped on local mutation
        // True whenever the envelope has unsaved/in-flight/failed-retry
        // changes; cleared only on a confirmed successful save echo. Mirrors
        // the world's isDirty() so beforeunload can guard the envelope too.
        let livingDirty = false;
        let statusChip = null;

        // Tiny save note in the Structure section head; the top status pill
        // belongs to the world autosave and is left alone.
        function setLivingNote(text, tone) {
            if (!side) return;
            const note = side.querySelector("[data-side-living-note]");
            if (!note) return;
            note.textContent = text || "";
            note.hidden = !text;
            if (tone === "error") note.setAttribute("data-tone", "error");
            else note.removeAttribute("data-tone");
        }

        function updateStatusChip() {
            if (!statusChip) return;
            const meta = livingModel.status
                ? livingStatusMeta(livingModel.status)
                : null;
            statusChip.hidden = !meta;
            statusChip.setAttribute("data-state", meta ? meta.key : "none");
            const dot = statusChip.querySelector(".dw-livingdot");
            if (dot) dot.setAttribute("data-state", meta ? meta.key : "none");
            const label = statusChip.querySelector(".dw-bar__statuslabel");
            if (label) label.textContent = meta ? meta.label : "";
        }

        // Single entry point after any local envelope mutation.
        function livingChanged() {
            livingGen += 1;
            updateStatusChip();
            updateSide();
            scheduleLivingSave();
            // A brand-new doc (/documents/new) has no id until the first world
            // save mints one, and envelope edits never touch the world, so
            // without this the doc is never created and the envelope save loop
            // gives up, silently dropping the structure. Kick the world create
            // the same way a captured quick note (?qn=) does; once state.docId
            // exists this branch is skipped and envelope edits ride only their
            // own endpoint (never the world save).
            if (!state.docId && canEdit && cfg.livingEndpoint) {
                markDirty();
                forceSave();
            }
        }

        function scheduleLivingSave() {
            if (!cfg.livingEndpoint || !canEdit) return;
            livingDirty = true;
            if (livingTimer) clearTimeout(livingTimer);
            livingTimer = setTimeout(() => {
                livingTimer = null;
                saveLiving();
            }, 900);
        }

        async function saveLiving() {
            if (!cfg.livingEndpoint || !canEdit) return;
            if (livingSaving) {
                livingQueued = true;
                return;
            }
            if (!state.docId) {
                // A brand-new doc has no id until the first world save mints
                // one. livingChanged() already kicked that world create, and
                // saveWorkspace/saveStaff re-kick this save the moment the id
                // arrives, so this short poll is only a bounded fallback.
                // livingDirty stays true throughout, so the re-kick (or the
                // next envelope edit) always resumes the save, giving up here
                // never drops the envelope, it just stops busy-polling.
                if (livingWaitTries >= 5) return;
                livingWaitTries += 1;
                if (livingTimer) clearTimeout(livingTimer);
                livingTimer = setTimeout(() => {
                    livingTimer = null;
                    saveLiving();
                }, 1000);
                return;
            }
            livingWaitTries = 0;
            livingSaving = true;
            const sentGen = livingGen;
            setLivingNote("Saving…");
            try {
                const data = await api(cfg.livingEndpoint, "POST", {
                    docId: state.docId,
                    living: livingModel,
                });
                // The echoed envelope is authoritative (stamps, drops);
                // null means "no structure" and resets to the empty model.
                // A mutation made while the request was in flight wins,
                // though: skip the replace and let the queued save re-post.
                if (sentGen === livingGen) {
                    livingModel = normalizeLivingModel(data.living);
                    updateStatusChip();
                    scheduleSideUpdate();
                    // Server holds the latest envelope: clean. A mutation made
                    // while the request was in flight (else branch) keeps it
                    // dirty and re-posts via the queued save.
                    livingDirty = false;
                } else {
                    livingQueued = true;
                }
                livingRetried = false;
                setLivingNote("");
            } catch (_) {
                if (!livingRetried) {
                    livingRetried = true;
                    setLivingNote("Save failed. Retrying…", "error");
                    if (livingTimer) clearTimeout(livingTimer);
                    livingTimer = setTimeout(() => {
                        livingTimer = null;
                        saveLiving();
                    }, 4000);
                } else {
                    livingRetried = false;
                    setLivingNote("Structure not saved. Edit to retry.", "error");
                }
            } finally {
                livingSaving = false;
                if (livingQueued) {
                    livingQueued = false;
                    scheduleLivingSave();
                }
            }
        }

        function openStatusPicker(x, y) {
            if (!canEdit) return;
            openPopover("dw-status-picker", x, y, (handle) => {
                handle.el.setAttribute("role", "menu");
                handle.el.setAttribute("aria-label", "Document status");
                handle.el.appendChild(
                    el("div", "dw-popover__head", "Status")
                );
                LIVING_STATUSES.concat([
                    { key: null, label: "No status" },
                ]).forEach((s) => {
                    const current = (livingModel.status || null) === s.key;
                    const b = el(
                        "button",
                        "dw-popover__item" + (current ? " is-active" : "")
                    );
                    b.type = "button";
                    b.setAttribute("role", "menuitemradio");
                    b.setAttribute("aria-checked", current ? "true" : "false");
                    const dot = el("span", "dw-livingdot");
                    dot.setAttribute("data-state", s.key || "none");
                    b.appendChild(dot);
                    b.appendChild(el("span", "dw-status-picker__label", s.label));
                    if (current) {
                        const tick = el("span", "dw-status-picker__check");
                        tick.innerHTML = ICONS.check;
                        b.appendChild(tick);
                    }
                    b.addEventListener("click", () => {
                        handle.close();
                        if ((livingModel.status || null) === s.key) return;
                        livingModel.status = s.key;
                        livingChanged();
                    });
                    handle.el.appendChild(b);
                });
            });
        }

        /* ---- Living Documents: side drawer sections ---- */
        let caseTasks = null; // null → not fetched yet; [] after fetch
        let caseTasksLoading = false;
        let caseTasksPromise = null; // in-flight fetch; also the await handle

        // Returns a Promise that settles once caseTasks is populated (or the
        // fetch failed → []), so a caller such as the task-link popover can
        // repaint itself in place instead of leaving "Loading tasks…" forever.
        function ensureCaseTasks() {
            if (caseTasks) return Promise.resolve(caseTasks);
            if (caseTasksPromise) return caseTasksPromise;
            if (!cfg.caseTasksEndpoint || !cfg.workspaceId) {
                return Promise.resolve(null);
            }
            caseTasksLoading = true;
            caseTasksPromise = api(
                cfg.caseTasksEndpoint +
                    "?w=" +
                    encodeURIComponent(cfg.workspaceId),
                "GET"
            )
                .then((data) => {
                    let list = Array.isArray(data.tasks) ? data.tasks : null;
                    if (!list && Array.isArray(data.workspaces)) {
                        const hit = data.workspaces.find(
                            (w) => w && w.caseId === cfg.workspaceId
                        );
                        list = hit && Array.isArray(hit.tasks) ? hit.tasks : [];
                    }
                    caseTasks = (list || []).filter((t) => t && t.id);
                })
                .catch(() => {
                    caseTasks = [];
                })
                .finally(() => {
                    caseTasksLoading = false;
                    scheduleSideUpdate();
                });
            return caseTasksPromise;
        }
        const taskById = (id) =>
            (caseTasks || []).find((t) => t.id === id) || null;

        const confirmRemove = (title, body) =>
            window.VinDialog
                ? window.VinDialog.confirm({
                      title,
                      body,
                      confirmLabel: "Remove",
                      danger: true,
                  })
                : Promise.resolve(true);

        const structHead = (text) => el("div", "dw-struct__sub", text);
        const structAdd = (label, onClick) => {
            const b = el("button", "dw-struct__add", label);
            b.type = "button";
            b.addEventListener("click", () => onClick(b));
            return b;
        };
        const structRemoveBtn = (tip, run) => {
            const b = el("button", "dw-struct__x");
            b.type = "button";
            b.setAttribute("aria-label", tip);
            b.setAttribute("data-vd-tip", tip);
            b.innerHTML = ICONS.close;
            b.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                run();
            });
            return b;
        };

        function openStructPopover(anchor, title, build) {
            const rect = anchor.getBoundingClientRect();
            openPopover(
                "dw-struct-pop",
                rect.left,
                rect.bottom + 8,
                (handle) => {
                    handle.el.appendChild(
                        el("div", "dw-popover__head", title)
                    );
                    build(handle);
                    handle.reposition();
                }
            );
        }
        const structInput = (placeholder, maxLen) => {
            const input = el("input", "dw-struct__input");
            input.type = "text";
            input.placeholder = placeholder;
            if (maxLen) input.maxLength = maxLen;
            return input;
        };
        const structError = (err, message) => {
            err.textContent = message;
            err.hidden = false;
        };
        const onEnter = (input, submit) => {
            input.addEventListener("keydown", (e) => {
                if (e.key === "Enter" && !e.isComposing) {
                    e.preventDefault();
                    submit();
                }
            });
        };

        function openRolePopover(anchor) {
            openStructPopover(anchor, "Add role", (handle) => {
                const label = structInput("Role, e.g. Owner, Reviewer", 60);
                const note = structInput("Note (optional)", 200);
                const err = el("div", "dw-struct-pop__err");
                err.hidden = true;
                const add = el("button", "dw-popover__action", "Add role");
                add.type = "button";
                const submit = () => {
                    const text = label.value.trim();
                    if (!text) {
                        label.focus();
                        return;
                    }
                    if (livingModel.roles.length >= LIVING_CAPS.roles) {
                        structError(err, "Role limit reached.");
                        return;
                    }
                    const key = text
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, "-")
                        .replace(/^-+|-+$/g, "")
                        .slice(0, 40);
                    if (!key) {
                        structError(err, "Use letters or numbers in the label.");
                        return;
                    }
                    if (livingModel.roles.some((r) => r.key === key)) {
                        structError(err, "That role already exists.");
                        return;
                    }
                    const role = { key, label: text };
                    const noteText = note.value.trim();
                    if (noteText) role.note = noteText;
                    livingModel.roles.push(role);
                    livingChanged();
                    handle.close();
                };
                add.addEventListener("click", submit);
                onEnter(label, submit);
                onEnter(note, submit);
                handle.el.appendChild(label);
                handle.el.appendChild(note);
                handle.el.appendChild(err);
                const row = el("div", "dw-struct-pop__actions");
                row.appendChild(add);
                handle.el.appendChild(row);
                label.focus();
            });
        }

        function openDependencyPopover(anchor) {
            openStructPopover(anchor, "Add dependency", (handle) => {
                const rel = el("select", "dw-struct__select");
                rel.setAttribute("aria-label", "Relation");
                DEPENDENCY_RELS.forEach((r) => {
                    const opt = el("option", "", r.label);
                    opt.value = r.key;
                    rel.appendChild(opt);
                });
                const label = structInput("What it points at", 120);
                const url = structInput("https:// link (optional)", 500);
                const err = el("div", "dw-struct-pop__err");
                err.hidden = true;
                const add = el("button", "dw-popover__action", "Add");
                add.type = "button";
                const submit = () => {
                    const text = label.value.trim();
                    if (!text) {
                        label.focus();
                        return;
                    }
                    if (
                        livingModel.dependencies.length >=
                        LIVING_CAPS.dependencies
                    ) {
                        structError(err, "Dependency limit reached.");
                        return;
                    }
                    const href = url.value.trim();
                    if (href && (!/^https?:\/\//i.test(href) || !isSafeUrl(href))) {
                        structError(err, "Links must start with http(s)://.");
                        return;
                    }
                    const entry = {
                        id: livingUid("p"),
                        rel: rel.value,
                        kind: href ? "url" : "doc",
                        label: text,
                    };
                    if (href) entry.href = href;
                    livingModel.dependencies.push(entry);
                    livingChanged();
                    handle.close();
                };
                add.addEventListener("click", submit);
                onEnter(label, submit);
                onEnter(url, submit);
                handle.el.appendChild(rel);
                handle.el.appendChild(label);
                handle.el.appendChild(url);
                handle.el.appendChild(err);
                const row = el("div", "dw-struct-pop__actions");
                row.appendChild(add);
                handle.el.appendChild(row);
                label.focus();
            });
        }

        const referenceKindFor = (href) => {
            try {
                const host = new URL(href).hostname.toLowerCase();
                const is = (h, d) => h === d || h.endsWith("." + d);
                if (is(host, "github.com")) return "github";
                if (is(host, "figma.com")) return "figma";
                if (is(host, "discord.com") || is(host, "discord.gg")) {
                    return "discord";
                }
            } catch (_) {
                /* fall through */
            }
            return "url";
        };

        function openReferencePopover(anchor) {
            openStructPopover(anchor, "Add reference", (handle) => {
                const label = structInput("What is it?", 120);
                const url = structInput("https:// link", 500);
                const err = el("div", "dw-struct-pop__err");
                err.hidden = true;
                const add = el("button", "dw-popover__action", "Add");
                add.type = "button";
                const submit = () => {
                    const text = label.value.trim();
                    if (!text) {
                        label.focus();
                        return;
                    }
                    if (
                        livingModel.references.length >= LIVING_CAPS.references
                    ) {
                        structError(err, "Reference limit reached.");
                        return;
                    }
                    const href = url.value.trim();
                    if (!href || !/^https?:\/\//i.test(href) || !isSafeUrl(href)) {
                        structError(err, "A full http(s):// link is required.");
                        return;
                    }
                    livingModel.references.push({
                        id: livingUid("r"),
                        kind: referenceKindFor(href),
                        label: text,
                        href,
                    });
                    livingChanged();
                    handle.close();
                };
                add.addEventListener("click", submit);
                onEnter(label, submit);
                onEnter(url, submit);
                handle.el.appendChild(label);
                handle.el.appendChild(url);
                handle.el.appendChild(err);
                const row = el("div", "dw-struct-pop__actions");
                row.appendChild(add);
                handle.el.appendChild(row);
                label.focus();
            });
        }

        function openDecisionPopover(anchor) {
            openStructPopover(anchor, "Record a decision", (handle) => {
                const title = structInput("What was decided", 200);
                const detail = el("textarea", "dw-struct__textarea");
                detail.maxLength = 2000;
                detail.placeholder = "Context (optional)";
                const err = el("div", "dw-struct-pop__err");
                err.hidden = true;
                const save = el("button", "dw-popover__action", "Record");
                save.type = "button";
                const submit = () => {
                    const text = title.value.trim();
                    if (!text) {
                        title.focus();
                        return;
                    }
                    if (
                        livingModel.decisions.length >= LIVING_CAPS.decisions
                    ) {
                        structError(err, "Decision limit reached.");
                        return;
                    }
                    const entry = { id: livingUid("d"), title: text };
                    const detailText = detail.value.trim();
                    if (detailText) entry.detail = detailText;
                    livingModel.decisions.push(entry);
                    livingChanged();
                    handle.close();
                };
                save.addEventListener("click", submit);
                onEnter(title, submit);
                handle.el.appendChild(title);
                handle.el.appendChild(detail);
                handle.el.appendChild(err);
                const row = el("div", "dw-struct-pop__actions");
                row.appendChild(save);
                handle.el.appendChild(row);
                title.focus();
            });
        }

        function openTaskLinkPopover(anchor) {
            let open = true;
            let listEl = null;
            // Repaints the checklist body in place. Called once on open (may
            // show "Loading tasks…") and again after ensureCaseTasks() resolves
            // if the popover is still open, the old bug left it on "Loading…"
            // forever because the fetch only redrew the drawer, not this popover.
            const paint = () => {
                if (!listEl) return;
                listEl.textContent = "";
                if (!caseTasks) {
                    listEl.appendChild(
                        el("div", "dw-side__empty", "Loading tasks…")
                    );
                } else if (!caseTasks.length) {
                    listEl.appendChild(
                        el(
                            "div",
                            "dw-side__empty",
                            "No tasks in this workspace yet."
                        )
                    );
                } else {
                    caseTasks.slice(0, 100).forEach((t) => {
                        const row = el(
                            "label",
                            "dw-popover__item dw-taskpick__item" +
                                (t.status === "done" ? " is-done" : "")
                        );
                        const box = el("input");
                        box.type = "checkbox";
                        box.checked =
                            livingModel.links.taskIds.indexOf(t.id) >= 0;
                        box.addEventListener("change", () => {
                            const ids = livingModel.links.taskIds;
                            const at = ids.indexOf(t.id);
                            if (box.checked) {
                                if (at >= 0) return;
                                if (ids.length >= LIVING_CAPS.taskIds) {
                                    box.checked = false;
                                    return;
                                }
                                ids.push(t.id);
                            } else if (at >= 0) {
                                ids.splice(at, 1);
                            }
                            livingChanged();
                        });
                        row.appendChild(box);
                        row.appendChild(
                            el(
                                "span",
                                "dw-taskpick__label",
                                t.title || "Untitled task"
                            )
                        );
                        listEl.appendChild(row);
                    });
                }
            };
            openStructPopover(anchor, "Link a task", (handle) => {
                handle.onClose = () => {
                    open = false;
                };
                listEl = el("div", "dw-taskpick");
                handle.el.appendChild(listEl);
                paint();
                ensureCaseTasks().then(() => {
                    if (!open) return;
                    paint();
                    handle.reposition();
                });
            });
        }

        function setSharingPerm(perm, on) {
            const current =
                livingModel.permissions && livingModel.permissions.workspace;
            const ws = {
                read: !!(current && current.read),
                comment: !!(current && current.comment),
                suggest: !!(current && current.suggest),
                edit: !!(current && current.edit),
                approve: !!(current && current.approve),
            };
            ws[perm] = on;
            // Any grant implies read; dropping read drops sharing entirely
            // (mirrors the server: read=false removes the subtree).
            if (on && perm !== "read") ws.read = true;
            if (perm === "read" && !on) {
                ws.comment = ws.suggest = ws.edit = ws.approve = false;
            }
            if (ws.read) livingModel.permissions = { workspace: ws };
            else delete livingModel.permissions;
            livingChanged();
        }

        function renderLivingSide() {
            if (!side || !cfg.livingEndpoint) return;
            const structEl = side.querySelector("[data-side-structure]");
            const decisionsEl = side.querySelector("[data-side-decisions]");
            if (!structEl || !decisionsEl) return;
            structEl.textContent = "";
            decisionsEl.textContent = "";

            /* Structure */
            const expanded = structExpanded || livingHasStructure();
            if (!expanded) {
                if (canEdit) {
                    structEl.appendChild(
                        structAdd(
                            "Add structure, status, roles, dependencies",
                            () => {
                                structExpanded = true;
                                updateSide();
                            }
                        )
                    );
                } else {
                    structEl.appendChild(
                        el("div", "dw-side__empty", "No structure yet.")
                    );
                }
            } else {
                // Status
                structEl.appendChild(structHead("Status"));
                const statusRow = el("div", "dw-struct__row");
                const meta = livingModel.status
                    ? livingStatusMeta(livingModel.status)
                    : null;
                if (canEdit) {
                    const btn = el("button", "dw-struct__statusbtn");
                    btn.type = "button";
                    const dot = el("span", "dw-livingdot");
                    dot.setAttribute(
                        "data-state",
                        livingModel.status || "none"
                    );
                    btn.appendChild(dot);
                    btn.appendChild(
                        el("span", "", meta ? meta.label : "Set status")
                    );
                    btn.addEventListener("click", () => {
                        const rect = btn.getBoundingClientRect();
                        openStatusPicker(rect.left, rect.bottom + 6);
                    });
                    statusRow.appendChild(btn);
                } else {
                    const dot = el("span", "dw-livingdot");
                    dot.setAttribute(
                        "data-state",
                        livingModel.status || "none"
                    );
                    statusRow.appendChild(dot);
                    statusRow.appendChild(
                        el("span", "", meta ? meta.label : "No status")
                    );
                }
                structEl.appendChild(statusRow);

                // Roles
                structEl.appendChild(structHead("Roles"));
                if (livingModel.roles.length) {
                    const chips = el("div", "dw-chiplist");
                    livingModel.roles.forEach((role) => {
                        const chip = el("span", "dw-chip");
                        if (role.note) {
                            chip.setAttribute("data-vd-tip", role.note);
                        }
                        chip.appendChild(
                            el("span", "dw-chip__label", role.label)
                        );
                        if (canEdit) {
                            chip.appendChild(
                                structRemoveBtn("Remove role", async () => {
                                    const ok = await confirmRemove(
                                        "Remove role",
                                        "Remove “" +
                                            role.label +
                                            "” from this document?"
                                    );
                                    if (!ok) return;
                                    const at = livingModel.roles.findIndex(
                                        (r) => r.key === role.key
                                    );
                                    if (at < 0) return;
                                    livingModel.roles.splice(at, 1);
                                    livingChanged();
                                })
                            );
                        }
                        chips.appendChild(chip);
                    });
                    structEl.appendChild(chips);
                } else if (!canEdit) {
                    structEl.appendChild(
                        el("div", "dw-side__empty", "None.")
                    );
                }
                if (canEdit) {
                    structEl.appendChild(
                        structAdd("+ Add role", (btn) => openRolePopover(btn))
                    );
                }

                // Dependencies
                structEl.appendChild(structHead("Dependencies"));
                livingModel.dependencies.forEach((dep) => {
                    const row = el("div", "dw-struct__row");
                    const text = el("span", "dw-struct__text");
                    text.appendChild(
                        el("span", "dw-struct__rel", relLabel(dep.rel))
                    );
                    if (dep.href && isSafeUrl(dep.href)) {
                        const a = el("a", "dw-struct__link", dep.label);
                        a.href = dep.href;
                        a.target = "_blank";
                        a.rel = "noopener noreferrer";
                        text.appendChild(a);
                    } else {
                        text.appendChild(
                            el("span", "dw-struct__name", dep.label)
                        );
                    }
                    row.appendChild(text);
                    if (canEdit) {
                        row.appendChild(
                            structRemoveBtn("Remove dependency", async () => {
                                const ok = await confirmRemove(
                                    "Remove dependency",
                                    "Remove “" +
                                        dep.label +
                                        "” from this document?"
                                );
                                if (!ok) return;
                                const at = livingModel.dependencies.findIndex(
                                    (d) => d.id === dep.id
                                );
                                if (at < 0) return;
                                livingModel.dependencies.splice(at, 1);
                                livingChanged();
                            })
                        );
                    }
                    structEl.appendChild(row);
                });
                if (!livingModel.dependencies.length && !canEdit) {
                    structEl.appendChild(
                        el("div", "dw-side__empty", "None.")
                    );
                }
                if (canEdit) {
                    structEl.appendChild(
                        structAdd("+ Add dependency", (btn) =>
                            openDependencyPopover(btn)
                        )
                    );
                }

                // References
                structEl.appendChild(structHead("References"));
                livingModel.references.forEach((ref) => {
                    const row = el("div", "dw-struct__row");
                    const text = el("span", "dw-struct__text");
                    text.appendChild(
                        el("span", "dw-struct__kind", ref.kind)
                    );
                    if (ref.href && isSafeUrl(ref.href)) {
                        const a = el("a", "dw-struct__link", ref.label);
                        a.href = ref.href;
                        a.target = "_blank";
                        a.rel = "noopener noreferrer";
                        text.appendChild(a);
                    } else {
                        text.appendChild(
                            el("span", "dw-struct__name", ref.label)
                        );
                    }
                    row.appendChild(text);
                    if (canEdit) {
                        row.appendChild(
                            structRemoveBtn("Remove reference", async () => {
                                const ok = await confirmRemove(
                                    "Remove reference",
                                    "Remove “" +
                                        ref.label +
                                        "” from this document?"
                                );
                                if (!ok) return;
                                const at = livingModel.references.findIndex(
                                    (r) => r.id === ref.id
                                );
                                if (at < 0) return;
                                livingModel.references.splice(at, 1);
                                livingChanged();
                            })
                        );
                    }
                    structEl.appendChild(row);
                });
                if (!livingModel.references.length && !canEdit) {
                    structEl.appendChild(
                        el("div", "dw-side__empty", "None.")
                    );
                }
                if (canEdit) {
                    structEl.appendChild(
                        structAdd("+ Add reference", (btn) =>
                            openReferencePopover(btn)
                        )
                    );
                }

                // Linked tasks (workspace-linked docs only)
                if (
                    mode === "workspace" &&
                    cfg.workspaceId &&
                    cfg.caseTasksEndpoint
                ) {
                    structEl.appendChild(structHead("Linked tasks"));
                    if (livingModel.links.taskIds.length) ensureCaseTasks();
                    livingModel.links.taskIds.forEach((taskId) => {
                        const row = el("div", "dw-struct__row");
                        const t = taskById(taskId);
                        const label = t
                            ? t.title || "Untitled task"
                            : caseTasks
                              ? taskId.slice(0, 10) +
                                (taskId.length > 10 ? "…" : "")
                              : "Loading…";
                        row.appendChild(
                            el(
                                "span",
                                "dw-struct__name" +
                                    (t && t.status === "done"
                                        ? " is-done"
                                        : ""),
                                label
                            )
                        );
                        if (canEdit) {
                            row.appendChild(
                                structRemoveBtn("Unlink task", () => {
                                    const ids = livingModel.links.taskIds;
                                    const at = ids.indexOf(taskId);
                                    if (at < 0) return;
                                    ids.splice(at, 1);
                                    livingChanged();
                                })
                            );
                        }
                        structEl.appendChild(row);
                    });
                    if (canEdit) {
                        structEl.appendChild(
                            structAdd("+ Link a task", (btn) =>
                                openTaskLinkPopover(btn)
                            )
                        );
                    }
                }

                // Sharing (owner only, workspace-linked docs only)
                if (
                    canManage &&
                    mode === "workspace" &&
                    cfg.workspaceId
                ) {
                    structEl.appendChild(structHead("Sharing"));
                    const ws =
                        livingModel.permissions &&
                        livingModel.permissions.workspace;
                    SHARING_PERMS.forEach(([key, label]) => {
                        const row = el("label", "dw-struct__check");
                        const box = el("input");
                        box.type = "checkbox";
                        box.checked = !!(ws && ws[key]);
                        box.addEventListener("change", () =>
                            setSharingPerm(key, box.checked)
                        );
                        row.appendChild(box);
                        row.appendChild(el("span", "", label));
                        structEl.appendChild(row);
                    });
                    structEl.appendChild(
                        el(
                            "div",
                            "dw-struct__hint",
                            "Shares this document with everyone in the linked workspace."
                        )
                    );
                }
            }

            /* Decisions (newest first; server appends chronologically) */
            const decisions = livingModel.decisions.slice().reverse();
            if (!decisions.length) {
                if (canEdit) {
                    decisionsEl.appendChild(
                        structAdd("Record a decision", (btn) =>
                            openDecisionPopover(btn)
                        )
                    );
                } else {
                    decisionsEl.appendChild(
                        el("div", "dw-side__empty", "No decisions yet.")
                    );
                }
            } else {
                decisions.forEach((d) => {
                    const entry = el("div", "dw-dec");
                    const head = el("div", "dw-dec__head");
                    head.appendChild(el("strong", "dw-dec__title", d.title));
                    if (canEdit) {
                        head.appendChild(
                            structRemoveBtn("Remove decision", async () => {
                                const ok = await confirmRemove(
                                    "Remove decision",
                                    "Remove “" + d.title + "” from the log?"
                                );
                                if (!ok) return;
                                const at = livingModel.decisions.findIndex(
                                    (x) => x.id === d.id
                                );
                                if (at < 0) return;
                                livingModel.decisions.splice(at, 1);
                                livingChanged();
                            })
                        );
                    }
                    entry.appendChild(head);
                    if (d.detail) {
                        entry.appendChild(
                            el("div", "dw-dec__detail", d.detail)
                        );
                    }
                    // Fresh local entries are stamped by the server on save;
                    // show the viewer until the echo lands.
                    const by =
                        d.decidedBy && d.decidedBy.name
                            ? d.decidedBy.name
                            : (cfg.viewer && cfg.viewer.name) || "You";
                    const when = d.decidedAt
                        ? relTime(d.decidedAt)
                        : "just now";
                    entry.appendChild(
                        el("div", "dw-dec__meta", by + " - " + when)
                    );
                    decisionsEl.appendChild(entry);
                });
                if (canEdit) {
                    decisionsEl.appendChild(
                        structAdd("+ Record a decision", (btn) =>
                            openDecisionPopover(btn)
                        )
                    );
                }
            }
        }

        /* ---- Popovers (anchored floating panels) ---- */
        function openPopover(className, x, y, build) {
            let closed = false;
            // One floating panel at a time: a popover opening dismisses the
            // Astral dock so they never stack in the same corner.
            toggleAiDock(false);
            const pop = el("div", "dw-popover " + className);
            // No hardcoded role: these popovers are a mix of menus, listboxes,
            // and small forms. Each caller sets the correct role + item roles.
            // Positioned absolute against .dw: the root has contain:layout,
            // so even position:fixed would resolve against it, use root
            // coordinates on purpose instead of pretending we have viewport.
            pop.style.position = "absolute";
            pop.style.left = "0px";
            pop.style.top = "0px";
            pop.style.zIndex = "60";
            root.appendChild(pop);
            const entry = pushLayer(className, close);
            entry.isPopover = true;
            const onDown = (e) => {
                if (!pop.contains(e.target)) close();
            };
            setTimeout(() => {
                document.addEventListener("pointerdown", onDown, true);
            }, 0);
            function close() {
                if (closed) return;
                closed = true;
                document.removeEventListener("pointerdown", onDown, true);
                removeLayer(entry);
                pop.remove();
                if (handle.onClose) handle.onClose();
            }
            // Re-clamp against the current size. Menus that fill in their items
            // after build() (slash, mention) call this again so a tall menu is
            // never left clamped to the empty-state height and pushed offscreen.
            // Anchor coords arrive as viewport values (getBoundingClientRect);
            // convert to root space and clamp inside the frame, .dw is
            // overflow:hidden, so anything past its edge is simply cut off.
            const reposition = () => {
                const rootRect = root.getBoundingClientRect();
                const rect = pop.getBoundingClientRect();
                pop.style.left =
                    clamp(
                        x - rootRect.left,
                        8,
                        Math.max(8, rootRect.width - rect.width - 8)
                    ) + "px";
                pop.style.top =
                    clamp(
                        y - rootRect.top,
                        8,
                        Math.max(8, rootRect.height - rect.height - 8)
                    ) + "px";
            };
            const handle = { el: pop, close, reposition };
            build(handle);
            reposition();
            return handle;
        }

        /* ---- Atmosphere ---- */
        const atmosLocked = (a) =>
            a.premium && mode === "workspace" && !cfg.premium;

        /* ---- Ambience mixer plumbing ---- */
        const AMBIENCE_STATUS = {
            idle: "Off",
            loading: "Connecting…",
            streaming: "Streaming",
            generative: "Generative",
            error: "Stream unavailable - generative",
        };
        // Live handles the open mixer registers so state changes reflect in it.
        const mixer = {
            statusEl: null,
            syncActive: null,
            syncPlay: null,
        };
        Ambience.onStatus((s) => {
            if (mixer.statusEl) {
                mixer.statusEl.textContent = AMBIENCE_STATUS[s] || "";
                mixer.statusEl.setAttribute("data-status", s);
            }
        });
        // Push state.ambience into the engine and persist it.
        function applyAmbience() {
            const a = state.ambience;
            Ambience.setVolume(a.volume);
            if (a.on) {
                Ambience.play(sceneByKey(a.scene) || AMBIENCE_SCENES[0], a.source);
            } else {
                Ambience.stop();
            }
            saveAmbiencePrefs(a);
            if (mixer.syncPlay) mixer.syncPlay();
        }

        function applyAtmosphere(key, silent) {
            const a = atmosphereByKey(key) || ATMOSPHERES[0];
            state.atmosphere = a.key;
            root.setAttribute("data-atmosphere", a.key);
            // Cohesion: while the mixer is on and the user hasn't hand-picked a
            // scene, an atmosphere change carries its suggested scene along.
            if (
                state.ambience.on &&
                !state.ambience.sceneManual &&
                a.sound &&
                sceneByKey(a.sound) &&
                a.sound !== state.ambience.scene
            ) {
                state.ambience.scene = a.sound;
                applyAmbience();
                if (mixer.syncActive) mixer.syncActive();
            }
            if (!silent) markDirty();
        }

        function openAtmospherePicker(anchor) {
            const rect = anchor.getBoundingClientRect();
            openPopover(
                "dw-atmos-picker",
                rect.right - 300,
                rect.bottom + 8,
                (handle) => {
                    const pop = handle.el;
                    pop.setAttribute("aria-label", "Atmosphere");
                    const head = el("div", "dw-popover__head", "Atmosphere");
                    pop.appendChild(head);
                    const grid = el("div", "dw-atmos-picker__grid");
                    ATMOSPHERES.forEach((a) => {
                        const locked = atmosLocked(a);
                        const item = el(
                            locked ? "a" : "button",
                            "dw-atmos-picker__swatch" +
                                (state.atmosphere === a.key
                                    ? " is-active"
                                    : "") +
                                (locked ? " is-locked" : "")
                        );
                        item.setAttribute("data-key", a.key);
                        if (locked) {
                            item.href = "/premium";
                            item.setAttribute(
                                "data-vd-tip",
                                a.label + " needs Premium"
                            );
                        } else {
                            item.type = "button";
                            item.setAttribute(
                                "aria-pressed",
                                state.atmosphere === a.key ? "true" : "false"
                            );
                        }
                        const preview = el("span", "dw-atmos-picker__preview");
                        preview.setAttribute("data-key", a.key);
                        item.appendChild(preview);
                        item.appendChild(
                            el("span", "dw-atmos-picker__label", a.label)
                        );
                        if (locked) {
                            const lock = el("span", "dw-atmos-picker__lock");
                            lock.innerHTML = ICONS.lock;
                            item.appendChild(lock);
                        }
                        if (!locked) {
                            item.addEventListener("click", () => {
                                applyAtmosphere(a.key);
                                handle.close();
                            });
                        }
                        grid.appendChild(item);
                    });
                    pop.appendChild(grid);
                    pop.appendChild(buildAmbienceMixer(handle));
                }
            );
        }

        /* ---- Ambience mixer (inside the atmosphere popover) ---- */
        function buildAmbienceMixer(handle) {
            const a = state.ambience;
            const wrap = el("div", "dw-ambience");
            // When the popover closes, drop the live refs so the persistent
            // Ambience status callback (and applyAtmosphere) stop writing to the
            // now-detached mixer DOM.
            if (handle) {
                handle.onClose = () => {
                    mixer.statusEl = null;
                    mixer.syncPlay = null;
                    mixer.syncActive = null;
                };
            }

            // header: label + live status pill
            const head = el("div", "dw-ambience__head");
            head.appendChild(el("span", "dw-ambience__title", "Ambience"));
            const status = el("span", "dw-ambience__status");
            status.setAttribute("data-status", Ambience.getStatus());
            status.textContent = a.on
                ? AMBIENCE_STATUS[Ambience.getStatus()] || "On"
                : "Off";
            head.appendChild(status);
            mixer.statusEl = status;
            wrap.appendChild(head);

            // transport: play/pause + volume
            const transport = el("div", "dw-ambience__transport u-row-10");
            const playBtn = el("button", "dw-ambience__play");
            playBtn.type = "button";
            const syncPlay = () => {
                playBtn.innerHTML = state.ambience.on ? ICONS.pause : ICONS.play;
                playBtn.setAttribute(
                    "aria-pressed",
                    state.ambience.on ? "true" : "false"
                );
                playBtn.setAttribute(
                    "data-vd-tip",
                    state.ambience.on ? "Pause ambience" : "Play ambience"
                );
                if (!state.ambience.on && mixer.statusEl) {
                    mixer.statusEl.textContent = "Off";
                    mixer.statusEl.setAttribute("data-status", "idle");
                }
            };
            mixer.syncPlay = syncPlay;
            syncPlay();
            playBtn.addEventListener("click", () => {
                state.ambience.on = !state.ambience.on;
                applyAmbience();
            });
            transport.appendChild(playBtn);

            const vol = el("label", "dw-ambience__vol");
            const volIcon = el("span", "dw-ambience__volicon");
            volIcon.innerHTML = a.volume <= 0.001 ? ICONS.mute : ICONS.sound;
            vol.appendChild(volIcon);
            const slider = el("input", "dw-ambience__slider");
            slider.type = "range";
            slider.min = "0";
            slider.max = "100";
            slider.value = String(Math.round(a.volume * 100));
            slider.setAttribute("aria-label", "Ambience volume");
            slider.addEventListener("input", () => {
                state.ambience.volume = Number(slider.value) / 100;
                volIcon.innerHTML =
                    state.ambience.volume <= 0.001 ? ICONS.mute : ICONS.sound;
                Ambience.setVolume(state.ambience.volume);
                saveAmbiencePrefs(state.ambience);
            });
            vol.appendChild(slider);
            transport.appendChild(vol);
            wrap.appendChild(transport);

            // scene chips
            const scenes = el("div", "dw-ambience__scenes");
            const syncActive = () => {
                scenes
                    .querySelectorAll(".dw-ambience__scene")
                    .forEach((chip) => {
                        const on = chip.getAttribute("data-scene") ===
                            state.ambience.scene;
                        chip.classList.toggle("is-active", on);
                        chip.setAttribute("aria-pressed", on ? "true" : "false");
                    });
            };
            mixer.syncActive = syncActive;
            AMBIENCE_SCENES.forEach((s) => {
                const chip = el(
                    "button",
                    "dw-ambience__scene" +
                        (s.key === a.scene ? " is-active" : "")
                );
                chip.type = "button";
                chip.setAttribute("data-scene", s.key);
                chip.setAttribute(
                    "aria-pressed",
                    s.key === a.scene ? "true" : "false"
                );
                chip.textContent = s.label;
                chip.addEventListener("click", () => {
                    state.ambience.scene = s.key;
                    state.ambience.sceneManual = true;
                    if (!state.ambience.on) state.ambience.on = true;
                    applyAmbience();
                    syncActive();
                });
                scenes.appendChild(chip);
            });
            wrap.appendChild(scenes);

            // source toggle: streamed recording vs generative loop
            const source = el("div", "dw-ambience__source");
            source.setAttribute("role", "group");
            source.setAttribute("aria-label", "Ambience source");
            [
                ["stream", "Streamed"],
                ["generative", "Generative"],
            ].forEach(([key, label]) => {
                const b = el(
                    "button",
                    "dw-ambience__srcbtn" +
                        (a.source === key ? " is-active" : "")
                );
                b.type = "button";
                b.setAttribute("data-source", key);
                b.setAttribute("aria-pressed", a.source === key ? "true" : "false");
                b.textContent = label;
                b.addEventListener("click", () => {
                    if (state.ambience.source === key) return;
                    state.ambience.source = key;
                    source
                        .querySelectorAll(".dw-ambience__srcbtn")
                        .forEach((n) => {
                            const on = n.getAttribute("data-source") === key;
                            n.classList.toggle("is-active", on);
                            n.setAttribute(
                                "aria-pressed",
                                on ? "true" : "false"
                            );
                        });
                    if (state.ambience.on) applyAmbience();
                    else saveAmbiencePrefs(state.ambience);
                });
                source.appendChild(b);
            });
            wrap.appendChild(source);

            wrap.appendChild(
                el(
                    "div",
                    "dw-ambience__note",
                    "Streamed scenes play the curated recording. " +
                        "Generative is an offline synth loop, no ads, always on."
                )
            );
            return wrap;
        }

        /* ---- Top bar ---- */
        let bar = null;
        let viewButtons = [];
        let viewSelect = null;

        function buildBar() {
            bar = el("div", "dw-bar");
            bar.setAttribute("role", "toolbar");
            bar.setAttribute("aria-label", "Document controls");
            const backHref =
                mode === "staff" ? "/documents" : "/workspaces/documents";

            const back = el("a", "dw-bar__back");
            back.href = backHref;
            back.setAttribute("aria-label", "Back to documents");
            back.setAttribute("data-vd-tip", "Back to documents");
            back.setAttribute("data-vd-tip-pos", "bottom");
            back.innerHTML = ICONS.back;
            bar.appendChild(back);

            const iconBtn = el("button", "dw-bar__icon");
            iconBtn.type = "button";
            iconBtn.setAttribute("aria-label", "Document icon");
            iconBtn.setAttribute("data-vd-tip", "Document icon");
            iconBtn.setAttribute("data-vd-tip-pos", "bottom");
            iconBtn.textContent = state.icon || "📄";
            if (canEdit) {
                iconBtn.addEventListener("click", () => {
                    const rect = iconBtn.getBoundingClientRect();
                    openPopover(
                        "dw-icon-picker",
                        rect.left,
                        rect.bottom + 8,
                        (handle) => {
                            const input = el("input", "dw-icon-picker__input");
                            input.type = "text";
                            input.maxLength = 4;
                            input.placeholder = "Emoji";
                            input.value = state.icon || "";
                            handle.el.appendChild(input);
                            const apply = el(
                                "button",
                                "dw-popover__action",
                                "Set icon"
                            );
                            apply.type = "button";
                            apply.addEventListener("click", () => {
                                state.icon = input.value.trim() || null;
                                iconBtn.textContent = state.icon || "📄";
                                markDirty();
                                handle.close();
                            });
                            handle.el.appendChild(apply);
                            input.focus();
                            input.addEventListener("keydown", (e) => {
                                if (e.key === "Enter") apply.click();
                            });
                        }
                    );
                });
            } else {
                iconBtn.disabled = true;
            }
            bar.appendChild(iconBtn);

            const title = el("input", "dw-bar__title");
            title.type = "text";
            title.placeholder = "Untitled";
            title.value = state.title;
            title.setAttribute("aria-label", "Document title");
            if (!canEdit) title.readOnly = true;
            title.addEventListener("input", () => {
                state.title = title.value;
                markDirty();
            });
            title.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    title.blur();
                    focusFirstBlock();
                }
            });
            bar.appendChild(title);

            const views = el("div", "dw-views");
            views.setAttribute("role", "group");
            views.setAttribute("aria-label", "View");
            viewButtons = VIEWS.map((v) => {
                const b = el("button", "dw-views__btn");
                b.type = "button";
                b.setAttribute("data-view", v.key);
                b.setAttribute(
                    "aria-pressed",
                    state.view === v.key ? "true" : "false"
                );
                b.innerHTML = ICONS[v.key] + "<span>" + v.label + "</span>";
                b.addEventListener("click", () => switchView(v.key));
                views.appendChild(b);
                return b;
            });
            bar.appendChild(views);

            // <600px fallback: CSS hides .dw-views and reveals this select so
            // phones keep the Doc/Canvas/Outline/Board switcher.
            viewSelect = el("select", "dw-viewselect");
            viewSelect.setAttribute("aria-label", "View");
            VIEWS.forEach((v) => {
                const opt = el("option", "", v.label);
                opt.value = v.key;
                viewSelect.appendChild(opt);
            });
            viewSelect.value = state.view;
            viewSelect.addEventListener("change", () =>
                switchView(viewSelect.value)
            );
            bar.appendChild(viewSelect);

            const actions = el("div", "dw-bar__actions");

            // Living Documents status chip. Hidden until a status exists
            // (setting one lives in the overflow menu / Structure section),
            // then a colored dot + short label; read-only viewers get an
            // inert chip.
            if (cfg.livingEndpoint) {
                statusChip = el("button", "dw-bar__status");
                statusChip.type = "button";
                statusChip.hidden = true;
                statusChip.setAttribute("data-state", "none");
                statusChip.setAttribute("aria-label", "Document status");
                statusChip.setAttribute("data-vd-tip", "Document status");
                statusChip.setAttribute("data-vd-tip-pos", "bottom");
                statusChip.innerHTML =
                    '<span class="dw-livingdot" aria-hidden="true"></span>' +
                    '<span class="dw-bar__statuslabel"></span>';
                if (canEdit) {
                    statusChip.addEventListener("click", () => {
                        const rect = statusChip.getBoundingClientRect();
                        openStatusPicker(rect.left, rect.bottom + 8);
                    });
                } else {
                    statusChip.classList.add("is-static");
                }
                actions.appendChild(statusChip);
                updateStatusChip();
            }

            // Both products persist atmosphere now; read-only viewers keep
            // whatever the author chose.
            if (canEdit) {
                const atmosBtn = el("button", "dw-bar__action");
                atmosBtn.type = "button";
                atmosBtn.setAttribute("aria-label", "Atmosphere");
                atmosBtn.setAttribute("data-vd-tip", "Atmosphere");
                atmosBtn.setAttribute("data-vd-tip-pos", "bottom");
                atmosBtn.innerHTML = ICONS.moon;
                atmosBtn.addEventListener("click", () =>
                    openAtmospherePicker(atmosBtn)
                );
                actions.appendChild(atmosBtn);
            }

            if (cfg.aiEndpoint) {
                const aiBtn = el("button", "dw-bar__action dw-bar__action--ai");
                aiBtn.type = "button";
                aiBtn.setAttribute("aria-label", "Ask Astral");
                aiBtn.setAttribute("data-vd-tip", "Ask Astral");
                aiBtn.setAttribute("data-vd-tip-pos", "bottom");
                aiBtn.innerHTML = ICONS.sparkle;
                aiBtn.addEventListener("click", () => toggleAiDock(true));
                actions.appendChild(aiBtn);
            }

            const sideBtn = el("button", "dw-bar__action");
            sideBtn.type = "button";
            sideBtn.setAttribute("aria-label", "Toggle sidebar");
            sideBtn.setAttribute("data-vd-tip", "Sidebar");
            sideBtn.setAttribute("data-vd-tip-pos", "bottom");
            sideBtn.setAttribute("aria-pressed", "false");
            sideBtn.innerHTML = ICONS.side;
            sideBtn.addEventListener("click", () => toggleSide());
            actions.appendChild(sideBtn);
            sideToggleBtn = sideBtn;

            const moreBtn = el("button", "dw-bar__action");
            moreBtn.type = "button";
            moreBtn.setAttribute("aria-label", "More actions");
            moreBtn.setAttribute("data-vd-tip", "More");
            moreBtn.setAttribute("data-vd-tip-pos", "bottom");
            moreBtn.innerHTML = ICONS.more;
            moreBtn.addEventListener("click", () => {
                const rect = moreBtn.getBoundingClientRect();
                openPopover(
                    "dw-overflow",
                    rect.right - 220,
                    rect.bottom + 8,
                    (handle) => {
                        handle.el.setAttribute("role", "menu");
                        const item = (icon, label, run) => {
                            const b = el("button", "dw-popover__item");
                            b.type = "button";
                            b.setAttribute("role", "menuitem");
                            b.innerHTML =
                                icon + "<span></span>";
                            b.querySelector("span").textContent = label;
                            b.addEventListener("click", () => {
                                handle.close();
                                run();
                            });
                            handle.el.appendChild(b);
                        };
                        item(ICONS.play, "Present", () => enterPresent());
                        item(
                            ICONS.book,
                            state.read ? "Exit read mode" : "Read mode",
                            () => toggleRead()
                        );
                        // Staff pinning is a manage-level action server-side.
                        if (canEdit && canManage) {
                            item(
                                ICONS.pin,
                                state.pinned ? "Unpin" : "Pin to home",
                                () => {
                                    state.pinned = !state.pinned;
                                    state.pinnedDirty = true;
                                    markDirty();
                                }
                            );
                        }
                        if (canEdit) {
                            item(ICONS.swap, "Change type", () =>
                                openPalette("type:")
                            );
                        }
                        // Living Documents: the quiet entry points. Status
                        // lives here until one exists (then the bar chip
                        // takes over); Structure jumps into the drawer.
                        if (canEdit && cfg.livingEndpoint) {
                            item(ICONS.check, "Status", () => {
                                const r = moreBtn.getBoundingClientRect();
                                openStatusPicker(r.right - 220, r.bottom + 8);
                            });
                        }
                        if (cfg.livingEndpoint) {
                            item(ICONS.outline, "Structure", () => {
                                toggleSide(true);
                                const section = side
                                    ? side.querySelector(
                                          ".dw-side__structure"
                                      )
                                    : null;
                                if (section && section.scrollIntoView) {
                                    section.scrollIntoView({
                                        block: "nearest",
                                    });
                                }
                            });
                        }
                    }
                );
            });
            actions.appendChild(moreBtn);
            bar.appendChild(actions);

            statusEl = el("div", "dw-status");
            statusEl.setAttribute("data-state", "ready");
            statusEl.setAttribute("role", "status");
            statusEl.innerHTML =
                '<span class="dw-status__dot" aria-hidden="true"></span>' +
                '<span class="dw-status__label"></span>';
            statusEl.querySelector(".dw-status__label").textContent = canEdit
                ? "Ready"
                : "Read only";
            bar.appendChild(statusEl);

            const hint = el("div", "dw-bar__hint");
            hint.innerHTML = "<kbd>⌘K</kbd>";
            hint.setAttribute("data-vd-tip", "Command palette");
            hint.setAttribute("data-vd-tip-kbd", "⌘K");
            hint.setAttribute("data-vd-tip-pos", "bottom");
            bar.appendChild(hint);

            root.appendChild(bar);
        }

        const updateViewButtons = () => {
            viewButtons.forEach((b) => {
                b.setAttribute(
                    "aria-pressed",
                    b.getAttribute("data-view") === state.view
                        ? "true"
                        : "false"
                );
            });
            if (viewSelect && viewSelect.value !== state.view) {
                viewSelect.value = state.view;
            }
        };

        /* ---- Side drawer ---- */
        let side = null;
        let sideOpen = false;
        let sideToggleBtn = null;

        function buildSide() {
            side = el("aside", "dw-side");
            side.setAttribute("aria-label", "Document overview");
            side.setAttribute("aria-hidden", "true");
            side.innerHTML =
                '<div class="dw-side__section dw-side__outline">' +
                '<div class="dw-side__head">Outline</div>' +
                '<div class="dw-side__body u-stack-3" data-side-outline></div></div>' +
                '<div class="dw-side__section dw-side__connected">' +
                '<div class="dw-side__head">Connected</div>' +
                '<div class="dw-side__body u-stack-3" data-side-connected></div></div>' +
                '<div class="dw-side__section dw-side__inspector">' +
                '<div class="dw-side__head">Block</div>' +
                '<div class="dw-side__body u-stack-3" data-side-inspector></div></div>' +
                // Living Documents sections (static markup; bodies are
                // populated with createElement/textContent only).
                (cfg.livingEndpoint
                    ? '<div class="dw-side__section dw-side__structure">' +
                      '<div class="dw-side__head">Structure' +
                      '<span class="dw-side__saving" data-side-living-note hidden></span>' +
                      "</div>" +
                      '<div class="dw-side__body u-stack-3" data-side-structure></div></div>' +
                      '<div class="dw-side__section dw-side__decisions">' +
                      '<div class="dw-side__head">Decisions</div>' +
                      '<div class="dw-side__body u-stack-3" data-side-decisions></div></div>'
                    : "");
            root.appendChild(side);
        }

        function toggleSide(force) {
            sideOpen = force !== undefined ? !!force : !sideOpen;
            side.classList.toggle("is-open", sideOpen);
            side.setAttribute("aria-hidden", sideOpen ? "false" : "true");
            if (sideToggleBtn) {
                sideToggleBtn.setAttribute(
                    "aria-pressed",
                    sideOpen ? "true" : "false"
                );
            }
            if (sideOpen) updateSide();
        }

        function updateSide() {
            if (!side || !sideOpen) return;
            const outlineEl = side.querySelector("[data-side-outline]");
            outlineEl.textContent = "";
            const headings = sortedBlocks(world).filter(
                (b) => b.type === "heading"
            );
            if (!headings.length) {
                outlineEl.appendChild(
                    el("div", "dw-side__empty", "No headings yet.")
                );
            }
            headings.forEach((b) => {
                const item = el(
                    "button",
                    "dw-side__toc dw-side__toc--" + headingTag(b.meta)
                );
                item.type = "button";
                item.textContent =
                    blockPlainText(b).trim() || "Untitled heading";
                item.addEventListener("click", () => {
                    if (state.view !== "doc") switchView("doc");
                    focusBlock(b.id, true);
                });
                outlineEl.appendChild(item);
            });

            const connectedEl = side.querySelector("[data-side-connected]");
            connectedEl.textContent = "";
            const serialized = serializeWorld(world);
            if (!serialized.mentions.length) {
                connectedEl.appendChild(
                    el(
                        "div",
                        "dw-side__empty",
                        "Mention docs with @ to connect them."
                    )
                );
            }
            serialized.mentions.forEach((m) => {
                if (m.kind === "doc") {
                    const a = el("a", "dw-side__mention");
                    a.href = DOC_BASE + encodeURIComponent(m.id);
                    a.textContent = m.label || "Untitled doc";
                    connectedEl.appendChild(a);
                } else {
                    connectedEl.appendChild(
                        el("span", "dw-side__mention", m.label || m.id)
                    );
                }
            });

            const inspectorEl = side.querySelector("[data-side-inspector]");
            inspectorEl.textContent = "";
            const focused = state.focusedBlockId
                ? getBlock(state.focusedBlockId)
                : null;
            if (!focused) {
                inspectorEl.appendChild(
                    el("div", "dw-side__empty", "Select a block to inspect.")
                );
            } else {
                const words = blockPlainText(focused)
                    .trim()
                    .split(/\s+/)
                    .filter(Boolean).length;
                const rows = [
                    ["Type", focused.type],
                    ["Words", String(words)],
                ];
                if (focused.meta && focused.meta.ai) {
                    rows.push(["Written by", "Astral"]);
                }
                rows.forEach((r) => {
                    const row = el("div", "dw-side__row");
                    row.appendChild(el("span", "dw-side__key", r[0]));
                    row.appendChild(el("span", "dw-side__val", r[1]));
                    inspectorEl.appendChild(row);
                });
            }

            if (cfg.livingEndpoint) renderLivingSide();
        }

        const scheduleSideUpdate = debounce(updateSide, 400);

        /* ---- Stage rendering + FLIP view transitions ---- */
        let viewEl = null;
        // Pan inertia runs a rAF loop that mutates the shared camera; keep its
        // id on a render-stable ref so a re-render can cancel it (otherwise it
        // keeps animating a detached plane).
        let panInertiaFrame = null;

        function captureRects() {
            const map = new Map();
            stage.querySelectorAll("[data-block-id]").forEach((n) => {
                map.set(
                    n.getAttribute("data-block-id"),
                    n.getBoundingClientRect()
                );
            });
            return map;
        }

        function playFlip(first) {
            stage.querySelectorAll("[data-block-id]").forEach((n) => {
                const id = n.getAttribute("data-block-id");
                const a = first.get(id);
                const b = n.getBoundingClientRect();
                if (!a || !b.width) {
                    n.style.opacity = "0";
                    requestAnimationFrame(() => {
                        n.style.transition =
                            "opacity 220ms var(--motion-ease-decelerate, ease-out)";
                        n.style.opacity = "";
                        setTimeout(() => {
                            n.style.transition = "";
                        }, 280);
                    });
                    return;
                }
                const dx = a.left - b.left;
                const dy = a.top - b.top;
                const s = a.width / b.width;
                if (
                    Math.abs(dx) < 1 &&
                    Math.abs(dy) < 1 &&
                    Math.abs(s - 1) < 0.02
                ) {
                    return;
                }
                n.style.transformOrigin = "top left";
                n.style.transition = "none";
                n.style.transform =
                    "translate(" + dx + "px, " + dy + "px) scale(" + s + ")";
                requestAnimationFrame(() => {
                    n.style.transition =
                        "transform 220ms var(--motion-ease-decelerate, cubic-bezier(0.2, 0, 0, 1)), opacity 220ms ease";
                    n.style.transform = "";
                    setTimeout(() => {
                        n.style.transition = "";
                        n.style.transformOrigin = "";
                    }, 300);
                });
            });
        }

        function renderStage(withFlip) {
            if (panInertiaFrame) {
                cancelAnimationFrame(panInertiaFrame);
                panInertiaFrame = null;
            }
            const first =
                withFlip && !reducedMotion() ? captureRects() : null;
            if (viewEl) viewEl.remove();
            if (fallback) fallback.hidden = true;
            if (state.view === "canvas") viewEl = renderCanvasView();
            else if (state.view === "outline") viewEl = renderOutlineView();
            else if (state.view === "board") viewEl = renderBoardView();
            else viewEl = renderDocView();
            stage.appendChild(viewEl);
            if (first) playFlip(first);
            scheduleSideUpdate();
        }

        function switchView(next) {
            if (!VIEWS.some((v) => v.key === next)) return;
            if (next === state.view) return;
            state.view = next;
            world.view = next;
            renderStage(true);
            updateViewButtons();
            if (canEdit) markDirty();
        }

        /* ---- Caret + selection helpers ---- */
        const placeCaretAtEnd = (node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            range.collapse(false);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
        };

        const isCaretAtEnd = (body) => {
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
            const r = sel.getRangeAt(0).cloneRange();
            try {
                r.setEnd(body, body.childNodes.length);
            } catch (_) {
                return false;
            }
            return r.toString().replace(/[\u200b\s]/g, "") === "";
        };

        const charBeforeCaret = (body) => {
            const sel = window.getSelection();
            if (!sel || !sel.rangeCount) return "";
            const r = sel.getRangeAt(0).cloneRange();
            r.collapse(true);
            try {
                r.setStart(body, 0);
            } catch (_) {
                return "";
            }
            return r.toString().slice(-1);
        };

        const caretRect = (body) => {
            const sel = window.getSelection();
            if (sel && sel.rangeCount) {
                const rect = sel.getRangeAt(0).getBoundingClientRect();
                if (rect && (rect.width || rect.height || rect.top)) {
                    return rect;
                }
            }
            return body.getBoundingClientRect();
        };

        const isBodyEmpty = (body) =>
            body.textContent.replace(/[\u200b\s]/g, "") === "";

        const selectionText = () => {
            const sel = window.getSelection();
            return sel ? String(sel).slice(0, 4000) : "";
        };

        function focusBlock(id, scroll) {
            state.focusedBlockId = id;
            const node = stage.querySelector(
                '[data-block-id="' + cssEscape(id) + '"]'
            );
            if (!node) return;
            stage.querySelectorAll(".dw-block.is-focused").forEach((n) =>
                n.classList.remove("is-focused")
            );
            node.classList.add("is-focused");
            if (scroll) {
                node.scrollIntoView({
                    behavior: reducedMotion() ? "auto" : "smooth",
                    block: "center",
                });
            }
            const body = node.querySelector("[data-editable]");
            if (body) {
                body.focus();
                placeCaretAtEnd(body);
            }
            scheduleSideUpdate();
        }

        const focusFirstBlock = () => {
            const first = sortedBlocks(world)[0];
            if (first) focusBlock(first.id);
        };

        /* ---- Block factories from menu keys ---- */
        const DEFAULT_TABLE =
            "<table><tbody>" +
            "<tr><td>Column</td><td>Column</td></tr>" +
            "<tr><td></td><td></td></tr>" +
            "<tr><td></td><td></td></tr>" +
            "</tbody></table>";

        const blockFromMenuKey = (key) => {
            if (key === "heading1") return makeBlock("heading", "", { level: 1 });
            if (key === "heading2") return makeBlock("heading", "", { level: 2 });
            if (key === "heading3") return makeBlock("heading", "", { level: 3 });
            if (key === "todo") {
                return makeBlock("todo", "", { checked: false, status: "todo" });
            }
            if (key === "code") return makeBlock("code", "", { lang: "" });
            if (key === "sticky") {
                return makeBlock("sticky", "<p></p>", {
                    color: 1 + Math.floor(Math.random() * 6),
                });
            }
            if (key === "callout") {
                return makeBlock("callout", "<p></p>", { tone: "info" });
            }
            if (key === "quote") return makeBlock("quote", "<p></p>");
            if (key === "table") return makeBlock("table", DEFAULT_TABLE);
            if (key === "divider") return makeBlock("divider", "");
            if (key === "image") return makeBlock("image", "", { url: "" });
            if (key === "embed") {
                return makeBlock("embed", "", { url: "", title: "" });
            }
            if (key === "frame") {
                return makeBlock("frame", "", { title: "Frame", h: 320 });
            }
            return makeBlock("text", "<p></p>");
        };

        const isEmptyTextBlock = (b) =>
            b.type === "text" && stripHtml(b.html).trim() === "";

        /* ---- URL prompt panel (image/embed, never window.prompt) ---- */
        function openUrlPanel(b, anchorRect) {
            openPopover(
                "dw-url-panel",
                anchorRect.left,
                anchorRect.bottom + 6,
                (handle) => {
                    const isEmbed = b.type === "embed";
                    handle.el.setAttribute(
                        "aria-label",
                        isEmbed ? "Embed link" : "Image URL"
                    );
                    const url = el("input", "dw-url-panel__input");
                    url.type = "url";
                    url.placeholder = "https://";
                    url.value = (b.meta && b.meta.url) || "";
                    handle.el.appendChild(url);
                    let titleInput = null;
                    if (isEmbed) {
                        titleInput = el("input", "dw-url-panel__input");
                        titleInput.type = "text";
                        titleInput.placeholder = "Title";
                        titleInput.maxLength = 160;
                        titleInput.value = (b.meta && b.meta.title) || "";
                        handle.el.appendChild(titleInput);
                    }
                    const err = el("div", "dw-url-panel__error");
                    err.hidden = true;
                    handle.el.appendChild(err);
                    const apply = el(
                        "button",
                        "dw-popover__action",
                        isEmbed ? "Add link" : "Add image"
                    );
                    apply.type = "button";
                    apply.addEventListener("click", () => {
                        const value = url.value.trim();
                        if (!isSafeUrl(value)) {
                            err.textContent =
                                "That URL does not look right. Use https.";
                            err.hidden = false;
                            return;
                        }
                        b.meta = b.meta || {};
                        b.meta.url = value;
                        if (titleInput) {
                            b.meta.title = titleInput.value.slice(0, 160);
                        }
                        markDirty();
                        handle.close();
                        renderStage();
                        focusBlock(b.id);
                    });
                    handle.el.appendChild(apply);
                    url.focus();
                    handle.el.addEventListener("keydown", (e) => {
                        if (e.key === "Enter") {
                            e.preventDefault();
                            apply.click();
                        }
                    });
                }
            );
        }

        /* ---- Slash menu ---- */
        function openSlashMenu(b, body) {
            const rect = caretRect(body);
            let query = "";
            let active = 0;
            const matches = () =>
                BLOCK_MENU.filter((m) => {
                    if (m.canvasOnly && state.view !== "canvas") return false;
                    if (m.key === "ai" && !cfg.aiEndpoint) return false;
                    const q = query.toLowerCase();
                    return (
                        !q ||
                        m.label.toLowerCase().indexOf(q) >= 0 ||
                        m.key.indexOf(q) >= 0
                    );
                });
            const handle = openPopover(
                "dw-slash",
                rect.left,
                rect.bottom + 6,
                (h) => {
                    h.el.setAttribute("role", "listbox");
                    h.el.setAttribute("aria-label", "Insert block");
                }
            );
            const paint = () => {
                const pop = handle.el;
                pop.textContent = "";
                if (query) {
                    pop.appendChild(el("div", "dw-popover__query", "/" + query));
                }
                const list = matches();
                if (active >= list.length) active = Math.max(0, list.length - 1);
                if (!list.length) {
                    pop.appendChild(
                        el("div", "dw-popover__empty", "No blocks match.")
                    );
                }
                list.forEach((m, i) => {
                    const btn = el(
                        "button",
                        "dw-popover__item" + (i === active ? " is-active" : "")
                    );
                    btn.type = "button";
                    btn.setAttribute("role", "option");
                    btn.setAttribute(
                        "aria-selected",
                        i === active ? "true" : "false"
                    );
                    btn.appendChild(el("span", "dw-popover__label", m.label));
                    btn.appendChild(el("span", "dw-popover__hint", m.hint));
                    btn.addEventListener("click", () => pick(m));
                    pop.appendChild(btn);
                });
                handle.reposition();
            };
            const pick = (m) => {
                handle.close();
                applySlashChoice(b, m);
            };
            const onKey = (e) => {
                if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    handle.close();
                    return;
                }
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    e.stopPropagation();
                    const list = matches();
                    if (!list.length) return;
                    active =
                        (active + (e.key === "ArrowDown" ? 1 : -1) +
                            list.length) %
                        list.length;
                    paint();
                    return;
                }
                if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    const list = matches();
                    if (list[active]) pick(list[active]);
                    return;
                }
                if (e.key === "Backspace") {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!query) {
                        handle.close();
                        return;
                    }
                    query = query.slice(0, -1);
                    paint();
                    return;
                }
                if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    query += e.key;
                    paint();
                }
            };
            document.addEventListener("keydown", onKey, true);
            handle.onClose = () => {
                document.removeEventListener("keydown", onKey, true);
            };
            paint();
        }

        function applySlashChoice(b, m) {
            if (m.key === "ai") {
                toggleAiDock(true);
                return;
            }
            if (m.key === "checklist") {
                let afterId = b.id;
                let firstId = null;
                for (let i = 0; i < 3; i += 1) {
                    const nb = makeBlock("todo", "", {
                        checked: false,
                        status: "todo",
                    });
                    insertBlockAfter(nb, afterId);
                    afterId = nb.id;
                    if (!firstId) firstId = nb.id;
                }
                if (isEmptyTextBlock(b)) removeBlock(b.id);
                markDirty();
                renderStage();
                focusBlock(firstId);
                return;
            }
            const nb = blockFromMenuKey(m.key);
            if (isEmptyTextBlock(b)) {
                nb.order = b.order;
                nb.x = b.x;
                nb.y = b.y;
                nb.w = b.w;
                const i = world.blocks.findIndex((x) => x.id === b.id);
                if (i >= 0) world.blocks.splice(i, 1, nb);
                renumber();
            } else {
                insertBlockAfter(nb, b.id);
            }
            markDirty();
            renderStage();
            if (m.key === "image" || m.key === "embed") {
                const node = stage.querySelector(
                    '[data-block-id="' + cssEscape(nb.id) + '"]'
                );
                openUrlPanel(
                    nb,
                    node
                        ? node.getBoundingClientRect()
                        : stage.getBoundingClientRect()
                );
            } else {
                focusBlock(nb.id);
            }
        }

        /* ---- Mention menu (@) ---- */
        function openMentionMenu(b, body) {
            const sel = window.getSelection();
            const savedRange =
                sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
            const rect = caretRect(body);
            let query = "";
            let active = 0;
            const matches = () => {
                const q = query.toLowerCase();
                return docsIndex
                    .filter((d) => d && d.id && d.id !== state.docId)
                    .filter(
                        (d) =>
                            !q ||
                            String(d.title || "")
                                .toLowerCase()
                                .indexOf(q) >= 0
                    )
                    .slice(0, 8);
            };
            const handle = openPopover(
                "dw-mentionmenu",
                rect.left,
                rect.bottom + 6,
                (h) => {
                    h.el.setAttribute("role", "listbox");
                    h.el.setAttribute("aria-label", "Mention a document");
                }
            );
            const paint = () => {
                const pop = handle.el;
                pop.textContent = "";
                pop.appendChild(
                    el("div", "dw-popover__query", "@" + query)
                );
                const list = matches();
                if (active >= list.length) active = Math.max(0, list.length - 1);
                if (!list.length) {
                    pop.appendChild(
                        el("div", "dw-popover__empty", "No documents match.")
                    );
                }
                list.forEach((d, i) => {
                    const btn = el(
                        "button",
                        "dw-popover__item" + (i === active ? " is-active" : "")
                    );
                    btn.type = "button";
                    btn.setAttribute("role", "option");
                    btn.setAttribute(
                        "aria-selected",
                        i === active ? "true" : "false"
                    );
                    btn.appendChild(
                        el(
                            "span",
                            "dw-popover__label",
                            (d.icon ? d.icon + " " : "") +
                                (d.title || "Untitled")
                        )
                    );
                    if (d.docType && TYPE_SEEDS[d.docType]) {
                        btn.appendChild(
                            el(
                                "span",
                                "dw-popover__hint",
                                TYPE_SEEDS[d.docType].label
                            )
                        );
                    }
                    btn.addEventListener("click", () => pick(d));
                    pop.appendChild(btn);
                });
                handle.reposition();
            };
            const pick = (d) => {
                handle.close();
                if (!savedRange) return;
                const a = document.createElement("a");
                a.className = "dw-mention";
                a.href = DOC_BASE + encodeURIComponent(d.id);
                a.textContent = d.title || "Untitled";
                const space = document.createTextNode(" ");
                try {
                    savedRange.collapse(true);
                    savedRange.insertNode(space);
                    savedRange.insertNode(a);
                } catch (_) {
                    body.appendChild(a);
                    body.appendChild(space);
                }
                const after = document.createRange();
                after.setStartAfter(space);
                after.collapse(true);
                const s = window.getSelection();
                s.removeAllRanges();
                s.addRange(after);
                b.html = readBlockHtml(b, body);
                if (
                    !(world.mentions || []).some(
                        (m) => m.kind === "doc" && m.id === d.id
                    )
                ) {
                    world.mentions.push({
                        kind: "doc",
                        id: d.id,
                        label: d.title || "Untitled",
                    });
                }
                markDirty();
                body.focus();
            };
            const onKey = (e) => {
                if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    handle.close();
                    return;
                }
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    e.stopPropagation();
                    const list = matches();
                    if (!list.length) return;
                    active =
                        (active + (e.key === "ArrowDown" ? 1 : -1) +
                            list.length) %
                        list.length;
                    paint();
                    return;
                }
                if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    const list = matches();
                    if (list[active]) pick(list[active]);
                    return;
                }
                if (e.key === "Backspace") {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!query) {
                        handle.close();
                        return;
                    }
                    query = query.slice(0, -1);
                    paint();
                    return;
                }
                if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    query += e.key;
                    paint();
                }
            };
            document.addEventListener("keydown", onKey, true);
            handle.onClose = () => {
                document.removeEventListener("keydown", onKey, true);
            };
            paint();
        }

        /* ---- Block bodies ---- */
        // Reads the canonical html for a block back out of its editable
        // region (code blocks store escaped text, tables store the markup).
        function readBlockHtml(b, body) {
            if (b.type === "code") return esc(body.textContent || "");
            return body.innerHTML;
        }

        // An editable is "empty" (placeholder-eligible) when it holds no text
        // and no embedded media. Relying on textContent, instead of the CSS
        // :empty/:has heuristics, is what makes the hint reliable: the browser
        // often leaves the seeded <p></p> beside freshly typed text, which kept
        // :has(> p:only-child:empty) matching and the placeholder overlapping.
        const isEditableEmpty = (node) => {
            if (!node) return true;
            if (node.querySelector("img,video,iframe,hr,table,ul,ol,li,pre")) {
                return false;
            }
            return node.textContent.replace(/[​ ]/g, "").trim() === "";
        };
        const syncPlaceholder = (node) => {
            if (!node || !node.hasAttribute("data-placeholder")) return;
            node.classList.toggle("is-empty", isEditableEmpty(node));
        };
        function makeEditable(node, b, placeholder) {
            if (!canEdit || state.read) return;
            node.contentEditable = "true";
            node.setAttribute("data-editable", "1");
            node.setAttribute("spellcheck", "true");
            if (placeholder) {
                node.setAttribute("data-placeholder", placeholder);
                syncPlaceholder(node);
            }
            node.addEventListener("input", () => {
                b.html = readBlockHtml(b, node);
                syncPlaceholder(node);
                markDirty();
                typingPulse();
            });
            if (placeholder) {
                // input misses some IME / cut / undo transitions; keep the hint
                // honest on the surrounding edit lifecycle too.
                node.addEventListener("focus", () => syncPlaceholder(node));
                node.addEventListener("blur", () => syncPlaceholder(node));
                node.addEventListener("keyup", () => syncPlaceholder(node));
            }
        }

        const CALLOUT_LABELS = { info: "Note", warn: "Careful", success: "Win" };

        function buildBlockBody(b) {
            if (b.type === "heading") {
                const h = el(
                    headingTag(b.meta),
                    "dw-block__body dw-heading"
                );
                h.innerHTML = b.html;
                makeEditable(h, b, "Heading");
                return h;
            }
            if (b.type === "todo") {
                const row = el(
                    "div",
                    "dw-block__body dw-todo" +
                        (b.meta && b.meta.checked ? " is-checked" : "")
                );
                const box = el("button", "dw-todo__box");
                box.type = "button";
                box.setAttribute("role", "checkbox");
                box.setAttribute(
                    "aria-checked",
                    b.meta && b.meta.checked ? "true" : "false"
                );
                box.innerHTML = ICONS.check;
                box.addEventListener("click", () => {
                    if (!canEdit) return;
                    b.meta = b.meta || {};
                    b.meta.checked = !b.meta.checked;
                    b.meta.status = b.meta.checked
                        ? "done"
                        : b.meta.status === "done"
                          ? "todo"
                          : b.meta.status || "todo";
                    row.classList.toggle("is-checked", b.meta.checked);
                    box.setAttribute(
                        "aria-checked",
                        b.meta.checked ? "true" : "false"
                    );
                    markDirty();
                });
                const label = el("div", "dw-todo__text");
                label.innerHTML = b.html;
                makeEditable(label, b, "To-do");
                row.appendChild(box);
                row.appendChild(label);
                return row;
            }
            if (b.type === "code") {
                const wrap = el("div", "dw-block__body dw-code");
                const head = el("div", "dw-code__head");
                const lang = el("input", "dw-code__lang");
                lang.type = "text";
                lang.placeholder = "lang";
                lang.maxLength = 24;
                lang.value = (b.meta && b.meta.lang) || "";
                if (!canEdit) lang.readOnly = true;
                lang.addEventListener("input", () => {
                    b.meta = b.meta || {};
                    b.meta.lang = lang.value
                        .toLowerCase()
                        .replace(/[^a-z0-9+#.-]/g, "")
                        .slice(0, 24);
                    markDirty();
                });
                head.appendChild(lang);
                wrap.appendChild(head);
                const pre = el("pre", "dw-code__pre");
                const code = el("code");
                code.textContent = stripHtml(b.html);
                makeEditable(code, b, "Code");
                pre.appendChild(code);
                wrap.appendChild(pre);
                return wrap;
            }
            if (b.type === "sticky") {
                const wrap = el("div", "dw-block__body dw-sticky");
                wrap.setAttribute(
                    "data-color",
                    String(clamp(num(b.meta && b.meta.color, 2), 1, 6))
                );
                const inner = el("div", "dw-sticky__text");
                inner.innerHTML = b.html;
                makeEditable(inner, b, "A thought");
                wrap.appendChild(inner);
                return wrap;
            }
            if (b.type === "callout") {
                const tone =
                    b.meta && CALLOUT_TONES.indexOf(b.meta.tone) >= 0
                        ? b.meta.tone
                        : "info";
                const wrap = el("div", "dw-block__body dw-callout");
                wrap.setAttribute("data-tone", tone);
                wrap.appendChild(
                    el("span", "dw-callout__tone", CALLOUT_LABELS[tone])
                );
                const inner = el("div", "dw-callout__text");
                inner.innerHTML = b.html;
                makeEditable(inner, b, "Say the important thing");
                wrap.appendChild(inner);
                return wrap;
            }
            if (b.type === "quote") {
                const q = el("blockquote", "dw-block__body dw-quote");
                q.innerHTML = b.html;
                makeEditable(q, b, "Quote");
                return q;
            }
            if (b.type === "divider") {
                const d = el("div", "dw-block__body dw-divider");
                d.setAttribute("aria-hidden", "true");
                d.innerHTML = "<span></span>";
                return d;
            }
            if (b.type === "table") {
                const wrap = el("div", "dw-block__body dw-table");
                wrap.innerHTML = b.html || DEFAULT_TABLE;
                makeEditable(wrap, b, "");
                return wrap;
            }
            if (b.type === "image") {
                const fig = el("figure", "dw-block__body dw-image");
                const url = b.meta && isSafeUrl(b.meta.url) ? b.meta.url : "";
                if (url) {
                    const img = document.createElement("img");
                    img.src = url;
                    img.alt = "";
                    img.loading = "lazy";
                    fig.appendChild(img);
                    if (canEdit) {
                        const change = el(
                            "button",
                            "dw-image__change",
                            "Change"
                        );
                        change.type = "button";
                        change.addEventListener("click", () =>
                            openUrlPanel(b, change.getBoundingClientRect())
                        );
                        fig.appendChild(change);
                    }
                } else {
                    const add = el(
                        "button",
                        "dw-image__empty",
                        "Add an image URL"
                    );
                    add.type = "button";
                    if (!canEdit) add.disabled = true;
                    add.addEventListener("click", () =>
                        openUrlPanel(b, add.getBoundingClientRect())
                    );
                    fig.appendChild(add);
                }
                return fig;
            }
            if (b.type === "embed") {
                const wrap = el("div", "dw-block__body dw-embed");
                const url = b.meta && isSafeUrl(b.meta.url) ? b.meta.url : "";
                if (url) {
                    const a = el("a", "dw-embed__card");
                    a.href = url;
                    a.target = "_blank";
                    a.rel = "noopener noreferrer";
                    a.innerHTML =
                        ICONS.link + '<span class="dw-embed__title"></span>' +
                        '<span class="dw-embed__url"></span>';
                    a.querySelector(".dw-embed__title").textContent =
                        (b.meta && b.meta.title) || url;
                    a.querySelector(".dw-embed__url").textContent = url;
                    wrap.appendChild(a);
                    if (canEdit) {
                        const change = el(
                            "button",
                            "dw-embed__change",
                            "Edit"
                        );
                        change.type = "button";
                        change.addEventListener("click", () =>
                            openUrlPanel(b, change.getBoundingClientRect())
                        );
                        wrap.appendChild(change);
                    }
                } else {
                    const add = el(
                        "button",
                        "dw-embed__empty",
                        "Add a link"
                    );
                    add.type = "button";
                    if (!canEdit) add.disabled = true;
                    add.addEventListener("click", () =>
                        openUrlPanel(b, add.getBoundingClientRect())
                    );
                    wrap.appendChild(add);
                }
                return wrap;
            }
            if (b.type === "frame") {
                const chip = el("div", "dw-block__body dw-framechip");
                chip.textContent =
                    "Frame: " + ((b.meta && b.meta.title) || "Untitled");
                return chip;
            }
            const t = el("div", "dw-block__body dw-text");
            t.innerHTML = b.html || "<p></p>";
            makeEditable(t, b, "Write, or press / for blocks");
            return t;
        }

        /* ---- Block hover tools ---- */
        function buildBlockTools(b) {
            const tools = el("div", "dw-block__tools");
            tools.setAttribute("role", "toolbar");
            tools.setAttribute("aria-label", "Block actions");
            const btn = (icon, label, run) => {
                const button = el("button", "dw-block__tool");
                button.type = "button";
                button.setAttribute("data-vd-tip", label);
                button.setAttribute("aria-label", label);
                button.innerHTML = icon;
                button.addEventListener("click", (e) => {
                    e.stopPropagation();
                    run(button);
                });
                tools.appendChild(button);
                return button;
            };
            btn(ICONS.swap, "Turn into", (button) => {
                const rect = button.getBoundingClientRect();
                openPopover(
                    "dw-turninto",
                    rect.left,
                    rect.bottom + 6,
                    (handle) => {
                        handle.el.setAttribute("role", "menu");
                        TURN_INTO.forEach((key) => {
                            const meta = BLOCK_MENU.find(
                                (m) => m.key === key
                            );
                            const item = el(
                                "button",
                                "dw-popover__item"
                            );
                            item.type = "button";
                            item.setAttribute("role", "menuitem");
                            item.appendChild(
                                el(
                                    "span",
                                    "dw-popover__label",
                                    meta ? meta.label : key
                                )
                            );
                            item.addEventListener("click", () => {
                                handle.close();
                                convertBlock(b, key);
                            });
                            handle.el.appendChild(item);
                        });
                    }
                );
            });
            btn(ICONS.copy, "Duplicate", () => {
                let metaCopy = {};
                try {
                    metaCopy = JSON.parse(JSON.stringify(b.meta || {}));
                } catch (_) { /* keep empty */ }
                const copy = makeBlock(b.type, b.html, metaCopy);
                copy.w = b.w;
                insertBlockAfter(copy, b.id);
                copy.x = b.x + 24;
                copy.y = b.y + 24;
                markDirty();
                renderStage();
                focusBlock(copy.id);
            });
            if (b.type === "sticky") {
                btn(ICONS.color, "Color", () => {
                    b.meta = b.meta || {};
                    b.meta.color =
                        (clamp(num(b.meta.color, 1), 1, 6) % 6) + 1;
                    markDirty();
                    renderStage();
                });
            }
            if (b.type === "callout") {
                btn(ICONS.color, "Tone", () => {
                    b.meta = b.meta || {};
                    const i = CALLOUT_TONES.indexOf(b.meta.tone);
                    b.meta.tone =
                        CALLOUT_TONES[(i + 1) % CALLOUT_TONES.length];
                    markDirty();
                    renderStage();
                });
            }
            btn(ICONS.trash, "Delete", () => {
                removeBlock(b.id);
                markDirty();
                renderStage();
            });
            return tools;
        }

        function convertBlock(b, key) {
            const text = blockPlainText(b).trim();
            if (key.indexOf("heading") === 0) {
                b.type = "heading";
                b.meta = { level: clamp(num(key.slice(7), 2), 1, 3) };
                b.html = esc(text);
            } else if (key === "todo") {
                b.type = "todo";
                b.meta = { checked: false, status: "todo" };
                b.html = esc(text);
            } else if (key === "code") {
                b.type = "code";
                b.meta = { lang: "" };
                b.html = esc(text);
            } else if (key === "quote") {
                b.type = "quote";
                b.meta = {};
                b.html = "<p>" + esc(text) + "</p>";
            } else if (key === "callout") {
                b.type = "callout";
                b.meta = { tone: "info" };
                b.html = "<p>" + esc(text) + "</p>";
            } else if (key === "sticky") {
                b.type = "sticky";
                b.meta = { color: 1 + Math.floor(Math.random() * 6) };
                b.html = "<p>" + esc(text) + "</p>";
            } else {
                b.type = "text";
                b.meta = {};
                b.html = "<p>" + esc(text) + "</p>";
            }
            markDirty();
            renderStage();
            focusBlock(b.id);
        }

        /* ---- Doc view ---- */

        // Stamp the data-* hooks doc-world.css keys on (type plus the
        // per-type meta the stylesheet styles: color/level/tone/lang/ai).
        function stampBlockAttrs(node, b) {
            node.setAttribute("data-type", b.type);
            const meta = b.meta || {};
            if (meta.color) node.setAttribute("data-color", String(meta.color));
            if (meta.level) node.setAttribute("data-level", String(meta.level));
            if (meta.tone) node.setAttribute("data-tone", String(meta.tone));
            if (meta.lang) node.setAttribute("data-lang", String(meta.lang));
            if (meta.status) node.setAttribute("data-status", String(meta.status));
            if (meta.ai) node.setAttribute("data-ai", "true");
        }

        function renderDocBlock(b) {
            const wrap = el("div", "dw-block dw-block--" + b.type);
            wrap.setAttribute("data-block-id", b.id);
            stampBlockAttrs(wrap, b);
            if (b.meta && b.meta.ai) wrap.classList.add("dw-block--ai");
            if (b.id === state.focusedBlockId) {
                wrap.classList.add("is-focused");
            }
            if (canEdit && !state.read) {
                const handle = el("button", "dw-block__handle");
                handle.type = "button";
                handle.tabIndex = -1;
                handle.draggable = true;
                handle.setAttribute("aria-label", "Drag to reorder");
                handle.setAttribute("data-vd-tip", "Drag to reorder");
                handle.setAttribute("data-vd-tip-pos", "left");
                handle.innerHTML = ICONS.drag;
                wrap.appendChild(handle);
                wrap.appendChild(buildBlockTools(b));
            }
            wrap.appendChild(buildBlockBody(b));
            return wrap;
        }

        function renderDocView() {
            const view = el("div", "dw-view dw-doc");
            const column = el("div", "dw-doc__column");
            sortedBlocks(world).forEach((b) =>
                column.appendChild(renderDocBlock(b))
            );
            if (canEdit && !state.read) {
                const append = el("button", "dw-doc__append");
                append.type = "button";
                append.innerHTML =
                    ICONS.plus + "<span>Add a block</span>";
                append.addEventListener("click", () => {
                    const last = sortedBlocks(world).slice(-1)[0];
                    const nb = makeBlock("text", "<p></p>");
                    insertBlockAfter(nb, last ? last.id : null);
                    markDirty();
                    renderStage();
                    focusBlock(nb.id);
                });
                column.appendChild(append);
                // The sheet fills the viewport, so clicking the open space
                // beneath the last block should start writing there,
                // focus a trailing empty text block or append a fresh one.
                // Left button only, and only BELOW the column: the side
                // gutters must keep native behavior (selection drags,
                // context menus, popover dismissal).
                view.addEventListener("mousedown", (e) => {
                    if (e.target !== view || e.button !== 0) return;
                    if (e.clientY <= column.getBoundingClientRect().bottom) {
                        return;
                    }
                    e.preventDefault();
                    const last = sortedBlocks(world).slice(-1)[0];
                    if (
                        last &&
                        last.type === "text" &&
                        !stripHtml(last.html).trim()
                    ) {
                        focusBlock(last.id);
                        return;
                    }
                    const nb = makeBlock("text", "<p></p>");
                    insertBlockAfter(nb, last ? last.id : null);
                    markDirty();
                    renderStage();
                    focusBlock(nb.id);
                });
            }
            view.appendChild(column);
            wireDocEvents(column);
            return view;
        }

        function wireDocEvents(column) {
            column.addEventListener("focusin", (e) => {
                const wrap = e.target.closest(".dw-block");
                if (!wrap) return;
                const id = wrap.getAttribute("data-block-id");
                if (id !== state.focusedBlockId) {
                    state.focusedBlockId = id;
                    column
                        .querySelectorAll(".dw-block.is-focused")
                        .forEach((n) => n.classList.remove("is-focused"));
                    wrap.classList.add("is-focused");
                    scheduleSideUpdate();
                }
            });
            column.addEventListener("click", (e) => {
                const wrap = e.target.closest(".dw-block");
                if (!wrap) return;
                if (
                    wrap.classList.contains("dw-block--divider") ||
                    wrap.classList.contains("dw-block--image") ||
                    wrap.classList.contains("dw-block--embed")
                ) {
                    state.focusedBlockId =
                        wrap.getAttribute("data-block-id");
                    column
                        .querySelectorAll(".dw-block.is-focused")
                        .forEach((n) => n.classList.remove("is-focused"));
                    wrap.classList.add("is-focused");
                    scheduleSideUpdate();
                }
            });
            if (!canEdit || state.read) return;

            column.addEventListener("keydown", (e) => {
                const body = e.target.closest("[data-editable]");
                if (!body) return;
                const wrap = e.target.closest(".dw-block");
                if (!wrap) return;
                const b = getBlock(wrap.getAttribute("data-block-id"));
                if (!b) return;
                const mod = e.metaKey || e.ctrlKey;
                if (mod && (e.key === "b" || e.key === "B")) {
                    e.preventDefault();
                    document.execCommand("bold");
                    b.html = readBlockHtml(b, body);
                    markDirty();
                    return;
                }
                if (mod && (e.key === "i" || e.key === "I")) {
                    e.preventDefault();
                    document.execCommand("italic");
                    b.html = readBlockHtml(b, body);
                    markDirty();
                    return;
                }
                if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.isComposing &&
                    b.type !== "code" &&
                    b.type !== "table"
                ) {
                    if (isCaretAtEnd(body)) {
                        e.preventDefault();
                        const nb =
                            b.type === "todo"
                                ? makeBlock("todo", "", {
                                      checked: false,
                                      status: "todo",
                                  })
                                : makeBlock("text", "<p></p>");
                        insertBlockAfter(nb, b.id);
                        markDirty();
                        renderStage();
                        focusBlock(nb.id);
                    }
                    return;
                }
                if (
                    e.key === "Backspace" &&
                    isBodyEmpty(body) &&
                    b.type !== "table"
                ) {
                    const list = sortedBlocks(world);
                    const i = list.findIndex((x) => x.id === b.id);
                    if (i > 0) {
                        e.preventDefault();
                        const prev = list[i - 1];
                        removeBlock(b.id);
                        markDirty();
                        renderStage();
                        focusBlock(prev.id);
                    }
                    return;
                }
                if (
                    e.key === "/" &&
                    !mod &&
                    b.type !== "code" &&
                    b.type !== "table"
                ) {
                    const before = charBeforeCaret(body);
                    if (!before || /\s/.test(before)) {
                        e.preventDefault();
                        openSlashMenu(b, body);
                    }
                    return;
                }
                if (
                    e.key === "@" &&
                    !mod &&
                    docsIndex.length > 0 &&
                    b.type !== "code" &&
                    b.type !== "table"
                ) {
                    const before = charBeforeCaret(body);
                    if (!before || /\s/.test(before)) {
                        e.preventDefault();
                        openMentionMenu(b, body);
                    }
                }
            });

            /* Reorder via drag handle */
            let dragId = null;
            let indicator = null;
            const clearIndicator = () => {
                if (indicator) indicator.remove();
                indicator = null;
            };
            const blockAfterY = (y) => {
                const nodes = Array.from(
                    column.querySelectorAll(".dw-block:not(.is-dragging)")
                );
                return nodes.reduce(
                    (closest, child) => {
                        const box = child.getBoundingClientRect();
                        const offset = y - box.top - box.height / 2;
                        if (offset < 0 && offset > closest.offset) {
                            return { offset, element: child };
                        }
                        return closest;
                    },
                    { offset: Number.NEGATIVE_INFINITY, element: null }
                ).element;
            };
            column.addEventListener("dragstart", (e) => {
                const handle = e.target.closest(".dw-block__handle");
                const wrap = e.target.closest(".dw-block");
                if (!handle || !wrap) return;
                dragId = wrap.getAttribute("data-block-id");
                wrap.classList.add("is-dragging");
                e.dataTransfer.effectAllowed = "move";
                try {
                    e.dataTransfer.setData("text/plain", dragId);
                } catch (_) { /* IE-era quirk */ }
            });
            column.addEventListener("dragover", (e) => {
                if (!dragId) return;
                e.preventDefault();
                const after = blockAfterY(e.clientY);
                if (!indicator) {
                    indicator = el("div", "dw-doc__drop");
                }
                if (after) column.insertBefore(indicator, after);
                else {
                    const append = column.querySelector(".dw-doc__append");
                    if (append) column.insertBefore(indicator, append);
                    else column.appendChild(indicator);
                }
            });
            column.addEventListener("drop", (e) => {
                if (!dragId) return;
                e.preventDefault();
                const after = indicator
                    ? indicator.nextElementSibling
                    : null;
                const afterId =
                    after && after.classList.contains("dw-block")
                        ? after.getAttribute("data-block-id")
                        : null;
                const dragged = getBlock(dragId);
                clearIndicator();
                if (!dragged) return;
                const list = sortedBlocks(world).filter(
                    (x) => x.id !== dragged.id
                );
                let idx = afterId
                    ? list.findIndex((x) => x.id === afterId)
                    : list.length;
                if (idx < 0) idx = list.length;
                list.splice(idx, 0, dragged);
                list.forEach((x, i) => {
                    x.order = i;
                });
                markDirty();
                renderStage();
            });
            column.addEventListener("dragend", () => {
                dragId = null;
                clearIndicator();
                column
                    .querySelectorAll(".dw-block.is-dragging")
                    .forEach((n) => n.classList.remove("is-dragging"));
            });
        }

        /* ---- Outline view ---- */
        function renderOutlineView() {
            const view = el("div", "dw-view dw-outline");
            const tree = el("div", "dw-outline__tree");
            tree.setAttribute("role", "tree");
            const stack = [{ level: 0, container: tree }];
            const jump = (id) => {
                switchView("doc");
                requestAnimationFrame(() => focusBlock(id, true));
            };
            sortedBlocks(world).forEach((b) => {
                if (b.type === "heading") {
                    const level = clamp(num(b.meta && b.meta.level, 2), 1, 3);
                    while (
                        stack.length > 1 &&
                        stack[stack.length - 1].level >= level
                    ) {
                        stack.pop();
                    }
                    const node = el(
                        "div",
                        "dw-outline__node dw-outline__node--h" + level
                    );
                    node.setAttribute("data-block-id", b.id);
                    const row = el("div", "dw-outline__row");
                    const caret = el("button", "dw-outline__caret");
                    caret.type = "button";
                    caret.setAttribute("aria-expanded", "true");
                    caret.setAttribute("aria-label", "Collapse section");
                    caret.innerHTML = ICONS.caret;
                    caret.addEventListener("click", () => {
                        const collapsed =
                            node.classList.toggle("is-collapsed");
                        caret.setAttribute(
                            "aria-expanded",
                            collapsed ? "false" : "true"
                        );
                    });
                    row.appendChild(caret);
                    const label = el(
                        "button",
                        "dw-outline__label",
                        blockPlainText(b).trim() || "Untitled heading"
                    );
                    label.type = "button";
                    label.addEventListener("click", () => jump(b.id));
                    row.appendChild(label);
                    node.appendChild(row);
                    const kids = el("div", "dw-outline__children");
                    node.appendChild(kids);
                    stack[stack.length - 1].container.appendChild(node);
                    stack.push({ level, container: kids });
                    return;
                }
                if (b.type === "divider") return;
                const item = el("button", "dw-outline__item");
                item.type = "button";
                item.setAttribute("data-block-id", b.id);
                const text = blockPlainText(b).trim();
                item.textContent = text
                    ? text.slice(0, 90)
                    : "(" + b.type + ")";
                item.addEventListener("click", () => jump(b.id));
                stack[stack.length - 1].container.appendChild(item);
            });
            if (!tree.childNodes.length) {
                tree.appendChild(
                    el(
                        "div",
                        "dw-outline__empty",
                        "Add headings in the doc view to build an outline."
                    )
                );
            }
            view.appendChild(tree);
            return view;
        }

        /* ---- Board view ---- */
        const boardStatus = (b) => {
            const s = b.meta && b.meta.status;
            if (s === "doing" || s === "done") return s;
            if (b.meta && b.meta.checked) return "done";
            return "todo";
        };

        function renderBoardView() {
            const view = el("div", "dw-view dw-board");
            const todos = sortedBlocks(world).filter(
                (b) => b.type === "todo"
            );
            const others = sortedBlocks(world).filter(
                (b) => b.type !== "todo" && b.type !== "divider"
            );
            const columns = [
                { key: "todo", label: "To do" },
                { key: "doing", label: "Doing" },
                { key: "done", label: "Done" },
            ];
            columns.forEach((c) => {
                const col = el("div", "dw-board__col");
                col.setAttribute("data-status", c.key);
                const head = el("div", "dw-board__head");
                head.appendChild(el("span", "dw-board__title", c.label));
                head.appendChild(
                    el(
                        "span",
                        "dw-board__count",
                        String(
                            todos.filter((b) => boardStatus(b) === c.key)
                                .length
                        )
                    )
                );
                col.appendChild(head);
                const list = el("div", "dw-board__list");
                list.setAttribute("data-board-list", c.key);
                todos
                    .filter((b) => boardStatus(b) === c.key)
                    .forEach((b) => list.appendChild(renderBoardCard(b)));
                col.appendChild(list);
                if (canEdit && !state.read) {
                    const add = el("button", "dw-board__add");
                    add.type = "button";
                    add.innerHTML = ICONS.plus + "<span>Add</span>";
                    add.addEventListener("click", () => {
                        const last = todos.slice(-1)[0];
                        const nb = makeBlock("todo", "", {
                            checked: c.key === "done",
                            status: c.key,
                        });
                        insertBlockAfter(nb, last ? last.id : null);
                        markDirty();
                        renderStage();
                        const node = stage.querySelector(
                            '[data-block-id="' + cssEscape(nb.id) + '"] [data-editable]'
                        );
                        if (node) node.focus();
                    });
                    col.appendChild(add);
                }
                view.appendChild(col);
            });

            const notes = el("div", "dw-board__col dw-board__col--notes");
            const notesHead = el("div", "dw-board__head");
            notesHead.appendChild(el("span", "dw-board__title", "Notes"));
            notesHead.appendChild(
                el("span", "dw-board__count", String(others.length))
            );
            notes.appendChild(notesHead);
            const notesList = el("div", "dw-board__list is-readonly");
            others.forEach((b) => {
                const chip = el("button", "dw-board__chip");
                chip.type = "button";
                chip.setAttribute("data-block-id", b.id);
                const text = blockPlainText(b).trim();
                chip.textContent = text
                    ? text.slice(0, 80)
                    : "(" + b.type + ")";
                chip.addEventListener("click", () => {
                    switchView("doc");
                    requestAnimationFrame(() => focusBlock(b.id, true));
                });
                notesList.appendChild(chip);
            });
            if (!others.length) {
                notesList.appendChild(
                    el("div", "dw-board__empty", "No notes yet.")
                );
            }
            notes.appendChild(notesList);
            view.appendChild(notes);

            if (canEdit && !state.read) wireBoardDnd(view);
            return view;
        }

        function renderBoardCard(b) {
            const card = el("div", "dw-board__card");
            card.setAttribute("data-block-id", b.id);
            if (canEdit && !state.read) card.draggable = true;
            const box = el("button", "dw-todo__box");
            box.type = "button";
            box.setAttribute("role", "checkbox");
            box.setAttribute(
                "aria-checked",
                b.meta && b.meta.checked ? "true" : "false"
            );
            box.innerHTML = ICONS.check;
            box.addEventListener("click", (e) => {
                e.stopPropagation();
                if (!canEdit) return;
                b.meta = b.meta || {};
                b.meta.checked = !b.meta.checked;
                b.meta.status = b.meta.checked ? "done" : "todo";
                markDirty();
                renderStage();
            });
            card.appendChild(box);
            const label = el("div", "dw-board__cardtext");
            label.innerHTML = b.html;
            if (canEdit && !state.read) {
                label.contentEditable = "true";
                label.setAttribute("data-editable", "1");
                label.addEventListener("input", () => {
                    b.html = label.innerHTML;
                    markDirty();
                    typingPulse();
                });
            }
            card.appendChild(label);
            if (b.meta && b.meta.checked) card.classList.add("is-checked");
            return card;
        }

        function wireBoardDnd(view) {
            let dragCard = null;
            let dropped = false;
            view.addEventListener("dragstart", (e) => {
                const card = e.target.closest(".dw-board__card");
                if (!card) return;
                dragCard = card;
                dropped = false;
                card.classList.add("is-dragging");
                e.dataTransfer.effectAllowed = "move";
            });
            view.addEventListener("dragend", () => {
                const moved = !!dragCard;
                if (dragCard) dragCard.classList.remove("is-dragging");
                view.querySelectorAll(".dw-board__col.is-drop").forEach(
                    (c) => c.classList.remove("is-drop")
                );
                dragCard = null;
                // dragover reparents the card into the hovered column; a drag
                // released outside any column never commits a drop, so rebuild
                // the board from the model to undo the stray DOM move.
                if (moved && !dropped) renderStage();
                dropped = false;
            });
            view.addEventListener("dragover", (e) => {
                const col = e.target.closest(
                    ".dw-board__col:not(.dw-board__col--notes)"
                );
                if (!col || !dragCard) return;
                e.preventDefault();
                view.querySelectorAll(".dw-board__col.is-drop").forEach(
                    (c) => c.classList.remove("is-drop")
                );
                col.classList.add("is-drop");
                const list = col.querySelector("[data-board-list]");
                const cards = Array.from(
                    list.querySelectorAll(
                        ".dw-board__card:not(.is-dragging)"
                    )
                );
                const after = cards.reduce(
                    (closest, child) => {
                        const box = child.getBoundingClientRect();
                        const offset = e.clientY - box.top - box.height / 2;
                        if (offset < 0 && offset > closest.offset) {
                            return { offset, element: child };
                        }
                        return closest;
                    },
                    { offset: Number.NEGATIVE_INFINITY, element: null }
                ).element;
                if (after == null) list.appendChild(dragCard);
                else list.insertBefore(dragCard, after);
            });
            view.addEventListener("drop", (e) => {
                const col = e.target.closest(
                    ".dw-board__col:not(.dw-board__col--notes)"
                );
                if (!col || !dragCard) return;
                e.preventDefault();
                col.classList.remove("is-drop");
                const status = col.getAttribute("data-status");
                const b = getBlock(dragCard.getAttribute("data-block-id"));
                if (!b) return;
                dropped = true;
                // Patch only the moved block's status in the world model.
                b.meta = b.meta || {};
                if (boardStatus(b) !== status) {
                    b.meta.status = status;
                    b.meta.checked = status === "done";
                }
                // Reflect DOM column order in the linear order of todos.
                const orderedIds = [];
                view
                    .querySelectorAll("[data-board-list] .dw-board__card")
                    .forEach((cardEl) =>
                        orderedIds.push(
                            cardEl.getAttribute("data-block-id")
                        )
                    );
                const todos = sortedBlocks(world).filter(
                    (x) => x.type === "todo"
                );
                const slots = todos.map((x) => x.order).sort((p, q) => p - q);
                orderedIds.forEach((id, i) => {
                    const blk = getBlock(id);
                    if (blk && slots[i] !== undefined) {
                        blk.order = slots[i];
                    }
                });
                renumber();
                markDirty();
                renderStage();
            });
        }

        /* ---- Canvas view ---- */
        const SVG_NS = "http://www.w3.org/2000/svg";
        let spaceHeld = false;
        document.addEventListener("keydown", (e) => {
            if (e.key === " " && !e.target.closest("[data-editable], input, textarea")) {
                spaceHeld = true;
            }
        });
        document.addEventListener("keyup", (e) => {
            if (e.key === " ") spaceHeld = false;
        });

        function selectNode(id) {
            state.selectedBlockId = id;
            stage.querySelectorAll(".dw-node.is-selected, .dw-frame.is-selected")
                .forEach((n) => n.classList.remove("is-selected"));
            if (id) {
                const node = stage.querySelector(
                    '[data-block-id="' + cssEscape(id) + '"]'
                );
                if (node) node.classList.add("is-selected");
                state.focusedBlockId = id;
                scheduleSideUpdate();
            }
        }

        function nodeHeightOf(b) {
            if (b.type === "frame") {
                return clamp(num(b.meta && b.meta.h, 320), 80, 4000);
            }
            const node = stage.querySelector(
                '[data-block-id="' + cssEscape(b.id) + '"]'
            );
            return node ? node.offsetHeight : 100;
        }

        function edgePath(from, to) {
            const fh = nodeHeightOf(from);
            const th = nodeHeightOf(to);
            let x1;
            let x2;
            if (to.x + to.w / 2 >= from.x + from.w / 2) {
                x1 = from.x + from.w;
                x2 = to.x;
            } else {
                x1 = from.x;
                x2 = to.x + to.w;
            }
            const y1 = from.y + fh / 2;
            const y2 = to.y + th / 2;
            const bend = Math.max(40, Math.abs(x2 - x1) / 2);
            const c1 = x1 < x2 ? x1 + bend : x1 - bend;
            const c2 = x1 < x2 ? x2 - bend : x2 + bend;
            return {
                d:
                    "M " + x1 + " " + y1 +
                    " C " + c1 + " " + y1 +
                    ", " + c2 + " " + y2 +
                    ", " + x2 + " " + y2,
                mx: (x1 + x2) / 2,
                my: (y1 + y2) / 2,
            };
        }

        function drawEdges(svgEl) {
            if (!svgEl) return;
            Array.from(svgEl.querySelectorAll("[data-edge]")).forEach((n) =>
                n.remove()
            );
            world.edges.forEach((eg, index) => {
                const from = getBlock(eg.from);
                const to = getBlock(eg.to);
                if (!from || !to) return;
                const geo = edgePath(from, to);
                const path = document.createElementNS(SVG_NS, "path");
                path.setAttribute("d", geo.d);
                path.setAttribute("class", "dw-edges__path");
                path.setAttribute("data-edge", String(index));
                path.setAttribute("marker-end", "url(#dw-arrow)");
                if (canEdit) {
                    path.addEventListener("click", (e) => {
                        e.stopPropagation();
                        openEdgeEditor(index, e.clientX, e.clientY);
                    });
                }
                svgEl.appendChild(path);
                if (eg.label) {
                    const text = document.createElementNS(SVG_NS, "text");
                    text.setAttribute("x", String(geo.mx));
                    text.setAttribute("y", String(geo.my - 6));
                    text.setAttribute("class", "dw-edges__label");
                    text.setAttribute("data-edge", String(index));
                    text.textContent = eg.label;
                    svgEl.appendChild(text);
                }
            });
        }

        function openEdgeEditor(index, x, y) {
            const eg = world.edges[index];
            if (!eg) return;
            openPopover("dw-edge-editor", x, y + 8, (handle) => {
                const input = el("input", "dw-edge-editor__input");
                input.type = "text";
                input.maxLength = 80;
                input.placeholder = "Label";
                input.value = eg.label || "";
                handle.el.appendChild(input);
                const row = el("div", "dw-edge-editor__row");
                const apply = el("button", "dw-popover__action", "Set label");
                apply.type = "button";
                apply.addEventListener("click", () => {
                    eg.label = input.value.slice(0, 80);
                    markDirty();
                    handle.close();
                    renderStage();
                });
                row.appendChild(apply);
                const del = el(
                    "button",
                    "dw-popover__action dw-popover__action--danger",
                    "Remove"
                );
                del.type = "button";
                del.addEventListener("click", () => {
                    world.edges.splice(index, 1);
                    markDirty();
                    handle.close();
                    renderStage();
                });
                row.appendChild(del);
                handle.el.appendChild(row);
                input.focus();
                input.addEventListener("keydown", (e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        apply.click();
                    }
                });
            });
        }

        function renderFrameNode(b) {
            const frame = el("div", "dw-frame");
            frame.setAttribute("data-block-id", b.id);
            frame.style.left = b.x + "px";
            frame.style.top = b.y + "px";
            frame.style.width = b.w + "px";
            frame.style.height =
                clamp(num(b.meta && b.meta.h, 320), 80, 4000) + "px";
            const title = el("div", "dw-frame__title");
            title.textContent = (b.meta && b.meta.title) || "Frame";
            if (canEdit && !state.read) {
                title.contentEditable = "true";
                title.setAttribute("data-editable", "1");
                title.addEventListener("input", () => {
                    b.meta = b.meta || {};
                    b.meta.title = (title.textContent || "").slice(0, 120);
                    markDirty();
                    typingPulse();
                });
            }
            frame.appendChild(title);
            if (canEdit && !state.read) {
                const resize = el("span", "dw-node__resize");
                resize.setAttribute("data-resize", "se");
                frame.appendChild(resize);
            }
            if (b.id === state.selectedBlockId) {
                frame.classList.add("is-selected");
            }
            return frame;
        }

        function renderCanvasNode(b) {
            const node = el("div", "dw-node dw-node--" + b.type);
            node.setAttribute("data-block-id", b.id);
            stampBlockAttrs(node, b);
            node.style.left = b.x + "px";
            node.style.top = b.y + "px";
            node.style.width = b.w + "px";
            if (b.meta && b.meta.ai) node.classList.add("dw-node--ai");
            // Keyboard reach: the node itself is focusable and, when focused
            // (not its inner editable), Arrow keys nudge it and Enter drops the
            // caret into the body. Ports/resize stay pointer-only.
            node.tabIndex = 0;
            node.setAttribute(
                "aria-label",
                (blockPlainText(b).trim().slice(0, 80) || b.type) +
                    " block, arrow keys move"
            );
            node.addEventListener("focus", () => {
                if (state.selectedBlockId !== b.id) selectNode(b.id);
            });
            node.appendChild(buildBlockBody(b));
            if (canEdit && !state.read) {
                const portL = el("span", "dw-node__port");
                portL.setAttribute("data-port", "l");
                const portR = el("span", "dw-node__port");
                portR.setAttribute("data-port", "r");
                const resize = el("span", "dw-node__resize");
                resize.setAttribute("data-resize", "e");
                node.appendChild(portL);
                node.appendChild(portR);
                node.appendChild(resize);
                node.addEventListener("keydown", (e) => {
                    // Only when the node itself holds focus; let editables and
                    // controls inside handle their own keys.
                    if (e.target !== node) return;
                    const isArrow =
                        e.key === "ArrowLeft" ||
                        e.key === "ArrowRight" ||
                        e.key === "ArrowUp" ||
                        e.key === "ArrowDown";
                    if (isArrow) {
                        e.preventDefault();
                        const step = e.shiftKey ? 1 : 10;
                        if (e.key === "ArrowLeft") {
                            b.x = clamp(b.x - step, -200000, 200000);
                        } else if (e.key === "ArrowRight") {
                            b.x = clamp(b.x + step, -200000, 200000);
                        } else if (e.key === "ArrowUp") {
                            b.y = clamp(b.y - step, -200000, 200000);
                        } else {
                            b.y = clamp(b.y + step, -200000, 200000);
                        }
                        node.style.left = b.x + "px";
                        node.style.top = b.y + "px";
                        const svgEl = stage.querySelector(".dw-edges");
                        if (svgEl) drawEdges(svgEl);
                        markDirty();
                    } else if (e.key === "Enter") {
                        e.preventDefault();
                        const body = node.querySelector("[data-editable]");
                        if (body) {
                            body.focus();
                            placeCaretAtEnd(body);
                        }
                    }
                });
            }
            if (b.id === state.selectedBlockId) {
                node.classList.add("is-selected");
            }
            return node;
        }

        function renderCanvasView() {
            const view = el("div", "dw-view dw-canvas");
            view.tabIndex = 0;
            view.setAttribute("aria-label", "Canvas");
            const plane = el("div", "dw-canvas__plane");
            const edgesSvg = document.createElementNS(SVG_NS, "svg");
            edgesSvg.setAttribute("class", "dw-edges");
            edgesSvg.setAttribute("aria-hidden", "true");
            const defs = document.createElementNS(SVG_NS, "defs");
            const marker = document.createElementNS(SVG_NS, "marker");
            marker.setAttribute("id", "dw-arrow");
            marker.setAttribute("viewBox", "0 0 10 10");
            marker.setAttribute("refX", "9");
            marker.setAttribute("refY", "5");
            marker.setAttribute("markerWidth", "7");
            marker.setAttribute("markerHeight", "7");
            marker.setAttribute("orient", "auto-start-reverse");
            const arrow = document.createElementNS(SVG_NS, "path");
            arrow.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
            arrow.setAttribute("class", "dw-edges__arrow");
            marker.appendChild(arrow);
            defs.appendChild(marker);
            edgesSvg.appendChild(defs);
            plane.appendChild(edgesSvg);
            const blocks = sortedBlocks(world);
            blocks
                .filter((b) => b.type === "frame")
                .forEach((b) => plane.appendChild(renderFrameNode(b)));
            blocks
                .filter((b) => b.type !== "frame")
                .forEach((b) => plane.appendChild(renderCanvasNode(b)));
            view.appendChild(plane);
            if (!blocks.length) {
                view.appendChild(
                    el("div", "dw-canvas__empty", "Drop a thought anywhere.")
                );
            }
            wireCanvas(view, plane, edgesSvg);
            requestAnimationFrame(() => drawEdges(edgesSvg));
            return view;
        }

        function wireCanvas(view, plane, edgesSvg) {
            const cam = world.camera;
            const pointers = new Map();
            let gesture = null;
            let target = null;
            let targetEl = null;
            let start = null;
            let connectFromId = null;
            let tempPath = null;
            let pinch = null;
            let vel = { x: 0, y: 0 };
            let lastPan = null;

            const applyCamera = () => {
                plane.style.transform =
                    "translate(" + cam.x + "px, " + cam.y + "px) scale(" +
                    cam.z + ")";
                const grid = 24 * cam.z;
                view.style.backgroundSize = grid + "px " + grid + "px";
                view.style.backgroundPosition =
                    cam.x + "px " + cam.y + "px";
            };

            const screenToPlane = (clientX, clientY) => {
                const rect = view.getBoundingClientRect();
                return {
                    x: (clientX - rect.left - cam.x) / cam.z,
                    y: (clientY - rect.top - cam.y) / cam.z,
                };
            };

            const stopInertia = () => {
                if (panInertiaFrame) cancelAnimationFrame(panInertiaFrame);
                panInertiaFrame = null;
            };

            const startInertia = () => {
                if (reducedMotion()) return;
                if (Math.abs(vel.x) < 2 && Math.abs(vel.y) < 2) return;
                const step = () => {
                    cam.x += vel.x;
                    cam.y += vel.y;
                    vel.x *= 0.9;
                    vel.y *= 0.9;
                    applyCamera();
                    if (Math.abs(vel.x) > 0.4 || Math.abs(vel.y) > 0.4) {
                        panInertiaFrame = requestAnimationFrame(step);
                    } else {
                        panInertiaFrame = null;
                        if (canEdit) markDirty();
                    }
                };
                panInertiaFrame = requestAnimationFrame(step);
            };

            view.addEventListener(
                "wheel",
                (e) => {
                    e.preventDefault();
                    stopInertia();
                    const rect = view.getBoundingClientRect();
                    const factor = Math.exp(-e.deltaY * 0.0016);
                    const z = clamp(cam.z * factor, 0.25, 2);
                    const px = (e.clientX - rect.left - cam.x) / cam.z;
                    const py = (e.clientY - rect.top - cam.y) / cam.z;
                    cam.x = e.clientX - rect.left - px * z;
                    cam.y = e.clientY - rect.top - py * z;
                    cam.z = z;
                    applyCamera();
                    if (canEdit) markDirty();
                },
                { passive: false }
            );

            view.addEventListener("pointerdown", (e) => {
                stopInertia();
                pointers.set(e.pointerId, {
                    x: e.clientX,
                    y: e.clientY,
                });
                if (pointers.size === 2) {
                    const pts = Array.from(pointers.values());
                    const midX = (pts[0].x + pts[1].x) / 2;
                    const midY = (pts[0].y + pts[1].y) / 2;
                    pinch = {
                        dist: Math.hypot(
                            pts[0].x - pts[1].x,
                            pts[0].y - pts[1].y
                        ),
                        z: cam.z,
                        planeMid: screenToPlane(midX, midY),
                    };
                    gesture = "pinch";
                    target = null;
                    targetEl = null;
                    return;
                }
                const editable = e.target.closest(
                    "[data-editable], input, textarea, button, a"
                );
                const portEl = e.target.closest(".dw-node__port");
                const resizeEl = e.target.closest("[data-resize]");
                const nodeEl = e.target.closest(".dw-node, .dw-frame");
                if (canEdit && !state.read && portEl && nodeEl) {
                    gesture = "connect";
                    connectFromId = nodeEl.getAttribute("data-block-id");
                    tempPath = document.createElementNS(SVG_NS, "path");
                    tempPath.setAttribute(
                        "class",
                        "dw-edges__path dw-edges__path--live"
                    );
                    tempPath.setAttribute("data-edge", "live");
                    tempPath.setAttribute("marker-end", "url(#dw-arrow)");
                    edgesSvg.appendChild(tempPath);
                    view.setPointerCapture(e.pointerId);
                    e.preventDefault();
                    return;
                }
                if (canEdit && !state.read && resizeEl && nodeEl) {
                    gesture = "resize";
                    target = getBlock(nodeEl.getAttribute("data-block-id"));
                    targetEl = nodeEl;
                    start = {
                        px: e.clientX,
                        py: e.clientY,
                        w: target ? target.w : 480,
                        h: target && target.meta
                            ? num(target.meta.h, 320)
                            : 320,
                        corner: resizeEl.getAttribute("data-resize"),
                    };
                    view.setPointerCapture(e.pointerId);
                    e.preventDefault();
                    return;
                }
                if (nodeEl && !editable && !spaceHeld && e.button === 0) {
                    const id = nodeEl.getAttribute("data-block-id");
                    selectNode(id);
                    if (canEdit && !state.read) {
                        gesture = "node";
                        target = getBlock(id);
                        targetEl = nodeEl;
                        start = {
                            px: e.clientX,
                            py: e.clientY,
                            bx: target ? target.x : 0,
                            by: target ? target.y : 0,
                        };
                        view.setPointerCapture(e.pointerId);
                        e.preventDefault();
                    }
                    return;
                }
                if (e.button === 1 || spaceHeld || (!nodeEl && !editable)) {
                    gesture = "pan";
                    start = {
                        px: e.clientX,
                        py: e.clientY,
                        camX: cam.x,
                        camY: cam.y,
                    };
                    lastPan = { x: e.clientX, y: e.clientY, t: Date.now() };
                    vel = { x: 0, y: 0 };
                    if (!nodeEl) selectNode(null);
                    view.classList.add("is-panning");
                    view.setPointerCapture(e.pointerId);
                    e.preventDefault();
                }
            });

            view.addEventListener("pointermove", (e) => {
                if (pointers.has(e.pointerId)) {
                    pointers.set(e.pointerId, {
                        x: e.clientX,
                        y: e.clientY,
                    });
                }
                if (gesture === "pinch" && pinch && pointers.size === 2) {
                    const pts = Array.from(pointers.values());
                    const midX = (pts[0].x + pts[1].x) / 2;
                    const midY = (pts[0].y + pts[1].y) / 2;
                    const dist = Math.hypot(
                        pts[0].x - pts[1].x,
                        pts[0].y - pts[1].y
                    );
                    const rect = view.getBoundingClientRect();
                    const z = clamp(
                        (pinch.z * dist) / Math.max(1, pinch.dist),
                        0.25,
                        2
                    );
                    cam.z = z;
                    cam.x = midX - rect.left - pinch.planeMid.x * z;
                    cam.y = midY - rect.top - pinch.planeMid.y * z;
                    applyCamera();
                    return;
                }
                if (gesture === "pan" && start) {
                    cam.x = start.camX + (e.clientX - start.px);
                    cam.y = start.camY + (e.clientY - start.py);
                    if (lastPan) {
                        const dt = Math.max(1, Date.now() - lastPan.t);
                        vel = {
                            x: ((e.clientX - lastPan.x) / dt) * 16,
                            y: ((e.clientY - lastPan.y) / dt) * 16,
                        };
                    }
                    lastPan = { x: e.clientX, y: e.clientY, t: Date.now() };
                    applyCamera();
                    return;
                }
                if (gesture === "node" && target && targetEl && start) {
                    target.x = clamp(
                        start.bx + (e.clientX - start.px) / cam.z,
                        -200000,
                        200000
                    );
                    target.y = clamp(
                        start.by + (e.clientY - start.py) / cam.z,
                        -200000,
                        200000
                    );
                    targetEl.style.left = target.x + "px";
                    targetEl.style.top = target.y + "px";
                    targetEl.classList.add("is-moving");
                    drawEdges(edgesSvg);
                    return;
                }
                if (gesture === "resize" && target && targetEl && start) {
                    target.w = clamp(
                        start.w + (e.clientX - start.px) / cam.z,
                        120,
                        2400
                    );
                    targetEl.style.width = target.w + "px";
                    if (start.corner === "se" && target.type === "frame") {
                        target.meta = target.meta || {};
                        target.meta.h = clamp(
                            start.h + (e.clientY - start.py) / cam.z,
                            80,
                            4000
                        );
                        targetEl.style.height = target.meta.h + "px";
                    }
                    drawEdges(edgesSvg);
                    return;
                }
                if (gesture === "connect" && connectFromId && tempPath) {
                    const from = getBlock(connectFromId);
                    if (!from) return;
                    const p = screenToPlane(e.clientX, e.clientY);
                    const fh = nodeHeightOf(from);
                    const x1 = p.x >= from.x + from.w / 2
                        ? from.x + from.w
                        : from.x;
                    const y1 = from.y + fh / 2;
                    const bend = Math.max(40, Math.abs(p.x - x1) / 2);
                    const c1 = x1 < p.x ? x1 + bend : x1 - bend;
                    const c2 = x1 < p.x ? p.x - bend : p.x + bend;
                    tempPath.setAttribute(
                        "d",
                        "M " + x1 + " " + y1 +
                            " C " + c1 + " " + y1 +
                            ", " + c2 + " " + p.y +
                            ", " + p.x + " " + p.y
                    );
                    const over = document.elementFromPoint(
                        e.clientX,
                        e.clientY
                    );
                    view.querySelectorAll(".is-connect-target").forEach(
                        (n) => n.classList.remove("is-connect-target")
                    );
                    const overNode = over
                        ? over.closest(".dw-node, .dw-frame")
                        : null;
                    if (
                        overNode &&
                        overNode.getAttribute("data-block-id") !==
                            connectFromId
                    ) {
                        overNode.classList.add("is-connect-target");
                    }
                }
            });

            const endGesture = (e) => {
                pointers.delete(e.pointerId);
                if (gesture === "connect" && connectFromId) {
                    const over = document.elementFromPoint(
                        e.clientX,
                        e.clientY
                    );
                    const overNode = over
                        ? over.closest(".dw-node, .dw-frame")
                        : null;
                    const toId = overNode
                        ? overNode.getAttribute("data-block-id")
                        : null;
                    if (
                        toId &&
                        toId !== connectFromId &&
                        world.edges.length < 400 &&
                        !world.edges.some(
                            (eg) =>
                                eg.from === connectFromId && eg.to === toId
                        )
                    ) {
                        world.edges.push({
                            from: connectFromId,
                            to: toId,
                            label: "",
                        });
                        markDirty();
                    }
                    if (tempPath) tempPath.remove();
                    tempPath = null;
                    connectFromId = null;
                    view.querySelectorAll(".is-connect-target").forEach(
                        (n) => n.classList.remove("is-connect-target")
                    );
                    drawEdges(edgesSvg);
                } else if (gesture === "node" || gesture === "resize") {
                    if (targetEl) targetEl.classList.remove("is-moving");
                    if (canEdit) markDirty();
                } else if (gesture === "pan") {
                    view.classList.remove("is-panning");
                    if (canEdit) markDirty();
                    startInertia();
                } else if (gesture === "pinch") {
                    if (canEdit) markDirty();
                }
                if (pointers.size < 2) pinch = null;
                gesture = null;
                target = null;
                targetEl = null;
                start = null;
            };
            view.addEventListener("pointerup", endGesture);
            view.addEventListener("pointercancel", endGesture);

            view.addEventListener("dblclick", (e) => {
                if (!canEdit || state.read) return;
                if (e.target.closest(".dw-node, .dw-frame")) return;
                const p = screenToPlane(e.clientX, e.clientY);
                const nb = makeBlock(
                    "sticky",
                    "<p></p>",
                    { color: 1 + Math.floor(Math.random() * 6) },
                    { x: p.x - 110, y: p.y - 40, w: 220 }
                );
                const last = sortedBlocks(world).slice(-1)[0];
                insertBlockAfter(nb, last ? last.id : null);
                nb.x = p.x - 110;
                nb.y = p.y - 40;
                markDirty();
                renderStage();
                selectNode(nb.id);
                const body = stage.querySelector(
                    '[data-block-id="' + cssEscape(nb.id) + '"] [data-editable]'
                );
                if (body) {
                    body.focus();
                    placeCaretAtEnd(body);
                }
            });

            view.addEventListener("keydown", (e) => {
                if (
                    e.key === " " &&
                    !e.target.closest("[data-editable], input, textarea")
                ) {
                    e.preventDefault();
                }
                if (!canEdit || state.read) return;
                if (e.target.closest("[data-editable], input, textarea")) {
                    return;
                }
                if (
                    (e.key === "Delete" || e.key === "Backspace") &&
                    state.selectedBlockId
                ) {
                    e.preventDefault();
                    removeBlock(state.selectedBlockId);
                    state.selectedBlockId = null;
                    markDirty();
                    renderStage();
                }
            });

            view.addEventListener("input", (e) => {
                if (e.target.closest("[data-editable]")) {
                    requestAnimationFrame(() => drawEdges(edgesSvg));
                }
            });

            applyCamera();
        }

        /* ---- Present mode ---- */
        function buildSlides() {
            const blocks = sortedBlocks(world);
            const frames = blocks.filter((b) => b.type === "frame");
            if (frames.length && state.view === "canvas") {
                const slides = frames.map((f) => {
                    const h = clamp(num(f.meta && f.meta.h, 320), 80, 4000);
                    const members = blocks.filter((b) => {
                        if (b.id === f.id || b.type === "frame") return false;
                        const cx = b.x + b.w / 2;
                        const cy = b.y + 40;
                        return (
                            cx >= f.x &&
                            cx <= f.x + f.w &&
                            cy >= f.y &&
                            cy <= f.y + h
                        );
                    });
                    return {
                        title: (f.meta && f.meta.title) || "Frame",
                        blocks: members,
                    };
                });
                return slides.filter((s) => s.blocks.length);
            }
            const slides = [];
            let current = null;
            blocks.forEach((b) => {
                if (b.type === "heading") {
                    if (current) slides.push(current);
                    current = {
                        title: blockPlainText(b).trim() || "Untitled",
                        blocks: [],
                    };
                    return;
                }
                if (!current) {
                    current = {
                        title: state.title || "Untitled",
                        blocks: [],
                    };
                }
                current.blocks.push(b);
            });
            if (current) slides.push(current);
            return slides;
        }

        function enterPresent() {
            const slides = buildSlides();
            if (!slides.length) return;
            let idx = 0;
            const overlay = el("div", "dw-present");
            overlay.setAttribute("role", "dialog");
            overlay.setAttribute("aria-modal", "true");
            overlay.setAttribute("aria-label", "Presentation");
            overlay.innerHTML =
                '<div class="dw-present__progress"><i></i></div>' +
                '<button class="dw-present__close" type="button" aria-label="Exit presentation" data-vd-tip="Exit presentation" data-vd-tip-pos="left">' +
                ICONS.close +
                "</button>" +
                '<div class="dw-present__slide">' +
                '<h1 class="dw-present__title"></h1>' +
                '<div class="dw-present__body"></div>' +
                "</div>" +
                '<div class="dw-present__counter"></div>';
            root.appendChild(overlay);
            const entry = pushLayer("present", close);
            const titleEl = overlay.querySelector(".dw-present__title");
            const bodyEl = overlay.querySelector(".dw-present__body");
            const counterEl = overlay.querySelector(".dw-present__counter");
            const progressEl = overlay.querySelector(
                ".dw-present__progress i"
            );
            const paint = () => {
                const slide = slides[idx];
                titleEl.textContent = slide.title;
                // Block html is engine/server owned or round-tripped from
                // the user's own contenteditable regions.
                bodyEl.innerHTML = renderLinearHtml(world, slide.blocks);
                counterEl.textContent = idx + 1 + " / " + slides.length;
                progressEl.style.width =
                    ((idx + 1) / slides.length) * 100 + "%";
            };
            const advance = (delta) => {
                const next = idx + delta;
                if (next < 0) return;
                if (next >= slides.length) {
                    close();
                    return;
                }
                idx = next;
                paint();
            };
            const onKey = (e) => {
                if (e.key === "ArrowRight" || e.key === " ") {
                    e.preventDefault();
                    advance(1);
                } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    advance(-1);
                }
            };
            overlay.addEventListener("click", (e) => {
                if (e.target.closest(".dw-present__close")) {
                    close();
                    return;
                }
                advance(1);
            });
            document.addEventListener("keydown", onKey, true);
            let closed = false;
            function close() {
                if (closed) return;
                closed = true;
                document.removeEventListener("keydown", onKey, true);
                removeLayer(entry);
                overlay.remove();
            }
            paint();
        }

        /* ---- Read mode ---- */
        function toggleRead(force) {
            const on = force !== undefined ? !!force : !state.read;
            state.read = on;
            root.classList.toggle("dw--read", on);
            if (on && state.view !== "doc") switchView("doc");
            else renderStage();
        }

        /* ---- AI dock (Astral) ---- */
        const AI_ACTIONS = [
            { key: "continue", label: "Continue writing" },
            { key: "improve", label: "Improve selection" },
            { key: "summarize", label: "Summarize" },
            { key: "tasks", label: "Extract tasks" },
            { key: "outline", label: "Outline plan" },
        ];

        let aiDockEl = null;
        let aiOpen = false;
        let aiBusy = false;
        let aiDisabled = false;
        let aiLayerEntry = null;
        let lastAi = null;

        // Living Documents suggestion tray (workspace product only; the
        // staff product has no suggestEndpoint, so all of this stays off).
        const suggestReady =
            mode === "workspace" &&
            !!cfg.suggestEndpoint &&
            (canSuggest || canApprove);
        let suggestions = [];
        let suggsLoaded = false;
        let suggsLoading = false;
        let suggBusy = false;

        function buildAiDock() {
            // The dock HOSTS the suggestion tray + Analyze, so it must also
            // build for a read+suggest/approve viewer who cannot edit. When
            // !canEdit only the tray + Analyze render; the generative actions
            // and the ask row (which WRITE to the doc) are omitted below and
            // stay behind their own canEdit guards.
            if (!cfg.aiEndpoint || (!canEdit && !suggestReady)) return;
            aiDockEl = el("div", "dw-ai");
            const orb = el("button", "dw-ai__orb");
            orb.type = "button";
            orb.setAttribute("aria-label", "Ask Astral");
            orb.setAttribute("data-vd-tip", "Ask Astral");
            orb.setAttribute("data-vd-tip-pos", "left");
            orb.setAttribute("aria-expanded", "false");
            orb.innerHTML = ICONS.sparkle;
            orb.addEventListener("click", () => toggleAiDock());
            aiDockEl.appendChild(orb);

            const panel = el("div", "dw-ai__panel");
            panel.setAttribute("role", "dialog");
            panel.setAttribute("aria-label", "Astral");
            const head = el("div", "dw-ai__head");
            head.appendChild(el("span", "dw-ai__name", "Ask Astral"));
            if (cfg.mcpEndpoint && canEdit) {
                const toolsBtn = el("button", "dw-ai__toolsbtn");
                toolsBtn.type = "button";
                toolsBtn.setAttribute("aria-label", "Connect tools");
                toolsBtn.setAttribute("data-vd-tip", "Connect tools (MCP)");
                toolsBtn.innerHTML = ICONS.plug;
                toolsBtn.addEventListener("click", () => toggleAiMcp());
                head.appendChild(toolsBtn);
            }
            const closeBtn = el("button", "dw-ai__close");
            closeBtn.type = "button";
            closeBtn.setAttribute("aria-label", "Close Astral");
            closeBtn.setAttribute("data-vd-tip", "Close");
            closeBtn.innerHTML = ICONS.close;
            closeBtn.addEventListener("click", () => toggleAiDock(false));
            head.appendChild(closeBtn);
            panel.appendChild(head);

            const actions = el("div", "dw-ai__actions");
            // Generative quick actions write into the document, so they are
            // edit-only. A suggest/approve-only viewer keeps just Analyze.
            if (canEdit) {
                AI_ACTIONS.forEach((a) => {
                    const b = el("button", "dw-ai__action");
                    b.type = "button";
                    b.setAttribute("data-ai-action", a.key);
                    b.textContent = a.label;
                    b.addEventListener("click", () => runAi(a.key));
                    actions.appendChild(b);
                });
            }
            if (suggestReady) {
                // Sixth quick action: structure extraction → suggestion tray.
                const analyze = el("button", "dw-ai__action");
                analyze.type = "button";
                analyze.setAttribute("data-ai-action", "analyze");
                analyze.innerHTML = ICONS.outline;
                analyze.appendChild(el("span", "", "Analyze structure"));
                analyze.addEventListener("click", () => runAnalyze());
                actions.appendChild(analyze);
            }
            panel.appendChild(actions);

            if (suggestReady) {
                const suggs = el("div", "dw-ai__suggs");
                suggs.hidden = true;
                panel.appendChild(suggs);
            }

            // The ask row runs a generative "ask" that can add blocks to the
            // doc, so it too is edit-only.
            if (canEdit) {
                const askRow = el("div", "dw-ai__askrow");
                const ask = el("input", "dw-ai__ask");
                ask.type = "text";
                ask.maxLength = 2000;
                ask.placeholder = "Ask about this doc";
                askRow.appendChild(ask);
                const go = el("button", "dw-ai__go");
                go.type = "button";
                go.setAttribute("aria-label", "Ask");
                go.setAttribute("data-vd-tip", "Ask");
                go.innerHTML = ICONS.caret;
                const submitAsk = () => {
                    const q = ask.value.trim();
                    if (!q) {
                        ask.focus();
                        return;
                    }
                    ask.value = "";
                    runAi("ask", q);
                };
                go.addEventListener("click", submitAsk);
                ask.addEventListener("keydown", (e) => {
                    if (e.key === "Enter" && !e.isComposing) {
                        e.preventDefault();
                        submitAsk();
                    }
                });
                askRow.appendChild(go);
                panel.appendChild(askRow);
            }

            if (cfg.mcpEndpoint && canEdit) {
                panel.appendChild(buildAiMcpPanel());
            }

            const progress = el("div", "dw-ai__progress");
            progress.hidden = true;
            progress.innerHTML =
                '<div class="dw-ai__progresshead">' +
                '<span class="dw-ai__dots"><i></i><i></i><i></i></span>' +
                '<span class="dw-ai__phase">Working…</span>' +
                '<span class="dw-ai__elapsed"></span>' +
                "</div>" +
                '<div class="dw-ai__bar"><i></i></div>';
            panel.appendChild(progress);

            const status = el("div", "dw-ai__status");
            status.setAttribute("role", "status");
            panel.appendChild(status);

            panel.appendChild(el("div", "dw-ai__foot", "Astral - AI"));
            aiDockEl.appendChild(panel);
            root.appendChild(aiDockEl);
        }

        /* ---- MCP installer (connect tools to Astral) ---- */
        let mcpLoaded = false;
        let mcpBusy = false;

        function buildAiMcpPanel() {
            const wrap = el("div", "dw-ai__mcp");
            wrap.hidden = true;

            const head = el("div", "dw-ai__mcphead u-row-8-2");
            const back = el("button", "dw-ai__mcpback");
            back.type = "button";
            back.setAttribute("aria-label", "Back to Astral");
            back.setAttribute("data-vd-tip", "Back");
            back.innerHTML = ICONS.back;
            back.addEventListener("click", () => toggleAiMcp(false));
            head.appendChild(back);
            head.appendChild(el("span", "dw-ai__mcptitle", "Connect tools"));
            wrap.appendChild(head);

            wrap.appendChild(
                el(
                    "div",
                    "dw-ai__mcpnote",
                    "Add an MCP server to lend its tools to Astral. Your " +
                        "built-in AI keeps working either way."
                )
            );

            const list = el("div", "dw-ai__mcplist");
            wrap.appendChild(list);

            // Add-server form
            const form = el("form", "dw-ai__mcpform");
            const nameIn = el("input", "dw-ai__mcpinput");
            nameIn.type = "text";
            nameIn.maxLength = 80;
            nameIn.placeholder = "Name (optional)";
            const urlIn = el("input", "dw-ai__mcpinput");
            urlIn.type = "url";
            urlIn.required = true;
            urlIn.placeholder = "https://your-mcp-server/mcp";
            const tokenIn = el("input", "dw-ai__mcpinput");
            tokenIn.type = "password";
            tokenIn.autocomplete = "off";
            tokenIn.placeholder = "Bearer token (optional)";
            const submit = el("button", "dw-ai__mcpadd", "Connect server");
            submit.type = "submit";
            const err = el("div", "dw-ai__mcperr");
            err.hidden = true;
            form.appendChild(nameIn);
            form.appendChild(urlIn);
            form.appendChild(tokenIn);
            form.appendChild(submit);
            form.appendChild(err);
            form.addEventListener("submit", (e) => {
                e.preventDefault();
                mcpAdd({ nameIn, urlIn, tokenIn, submit, err });
            });
            wrap.appendChild(form);
            return wrap;
        }

        function toggleAiMcp(force) {
            if (!aiDockEl) return;
            const wrap = aiDockEl.querySelector(".dw-ai__mcp");
            if (!wrap) return;
            const next = force !== undefined ? !!force : wrap.hidden;
            wrap.hidden = !next;
            aiDockEl.classList.toggle("is-mcp", next);
            if (next && !mcpLoaded) loadMcpServers();
        }

        function mcpStatusLabel(s) {
            if (s.status === "ok") {
                return s.tools.length +
                    (s.tools.length === 1 ? " tool" : " tools");
            }
            if (s.status === "error") return s.statusDetail || "Unreachable";
            return "Not checked";
        }

        function renderMcpList(servers) {
            const list = aiDockEl.querySelector(".dw-ai__mcplist");
            if (!list) return;
            list.textContent = "";
            if (!servers.length) {
                list.appendChild(
                    el(
                        "div",
                        "dw-ai__mcpempty",
                        "No servers yet. Connect one below."
                    )
                );
                return;
            }
            servers.forEach((s) => {
                const row = el(
                    "div",
                    "dw-ai__mcprow" + (s.enabled ? " is-on" : "")
                );
                row.setAttribute("data-status", s.status);
                const main = el("div", "dw-ai__mcpmain");
                const nameRow = el("div", "dw-ai__mcpname");
                nameRow.appendChild(el("span", "dw-ai__mcpdot"));
                nameRow.appendChild(document.createTextNode(s.name));
                main.appendChild(nameRow);
                main.appendChild(
                    el("div", "dw-ai__mcpmeta", mcpStatusLabel(s))
                );
                row.appendChild(main);

                const acts = el("div", "dw-ai__mcpacts");
                // enable/disable toggle
                const toggle = el("button", "dw-ai__mcptoggle");
                toggle.type = "button";
                const setToggle = () => {
                    toggle.classList.toggle("is-on", s.enabled);
                    toggle.setAttribute(
                        "aria-pressed",
                        s.enabled ? "true" : "false"
                    );
                    toggle.setAttribute(
                        "data-vd-tip",
                        s.enabled ? "Enabled" : "Disabled"
                    );
                };
                setToggle();
                toggle.innerHTML = "<i></i>";
                toggle.addEventListener("click", () =>
                    mcpToggle(s, toggle)
                );
                acts.appendChild(toggle);
                // refresh
                const refresh = el("button", "dw-ai__mcpicon");
                refresh.type = "button";
                refresh.setAttribute("data-vd-tip", "Recheck");
                refresh.setAttribute("aria-label", "Recheck server");
                refresh.innerHTML = ICONS.swap;
                refresh.addEventListener("click", () => mcpRefresh(s));
                acts.appendChild(refresh);
                // remove
                const rm = el("button", "dw-ai__mcpicon");
                rm.type = "button";
                rm.setAttribute("data-vd-tip", "Remove");
                rm.setAttribute("aria-label", "Remove server");
                rm.innerHTML = ICONS.trash;
                rm.addEventListener("click", () => mcpRemove(s));
                acts.appendChild(rm);
                row.appendChild(acts);
                list.appendChild(row);
            });
        }

        async function loadMcpServers() {
            const list = aiDockEl.querySelector(".dw-ai__mcplist");
            if (list) list.innerHTML =
                '<div class="dw-ai__mcpempty">Loading…</div>';
            try {
                const data = await api(cfg.mcpEndpoint, "GET");
                mcpLoaded = true;
                renderMcpList(Array.isArray(data.servers) ? data.servers : []);
            } catch (_) {
                if (list) list.innerHTML =
                    '<div class="dw-ai__mcpempty">Could not load servers.</div>';
            }
        }

        async function mcpAdd(refs) {
            if (mcpBusy) return;
            const url = refs.urlIn.value.trim();
            if (!url) {
                refs.urlIn.focus();
                return;
            }
            mcpBusy = true;
            refs.err.hidden = true;
            refs.submit.disabled = true;
            refs.submit.textContent = "Connecting…";
            try {
                const data = await api(cfg.mcpEndpoint, "POST", {
                    name: refs.nameIn.value.trim(),
                    url,
                    token: refs.tokenIn.value,
                });
                refs.nameIn.value = "";
                refs.urlIn.value = "";
                refs.tokenIn.value = "";
                // Refresh the whole list so status/tool counts show.
                await loadMcpServers();
                if (data.server && data.server.status === "error") {
                    refs.err.textContent =
                        "Connected, but couldn't reach it: " +
                        (data.server.statusDetail || "unknown error");
                    refs.err.hidden = false;
                }
            } catch (e) {
                refs.err.textContent =
                    (e && e.data && e.data.error) ||
                    "Could not add that server.";
                refs.err.hidden = false;
            } finally {
                mcpBusy = false;
                refs.submit.disabled = false;
                refs.submit.textContent = "Connect server";
            }
        }

        async function mcpToggle(server, toggleEl) {
            if (mcpBusy) return;
            mcpBusy = true;
            const next = !server.enabled;
            try {
                await api(
                    cfg.mcpEndpoint + "/" + encodeURIComponent(server.id),
                    "PATCH",
                    { enabled: next }
                );
                server.enabled = next;
                toggleEl.classList.toggle("is-on", next);
                toggleEl.setAttribute("aria-pressed", next ? "true" : "false");
                const row = toggleEl.closest(".dw-ai__mcprow");
                if (row) row.classList.toggle("is-on", next);
            } catch (_) { /* leave as-is */ }
            finally {
                mcpBusy = false;
            }
        }

        async function mcpRefresh(server) {
            if (mcpBusy) return;
            mcpBusy = true;
            try {
                await api(
                    cfg.mcpEndpoint + "/" + encodeURIComponent(server.id),
                    "PATCH",
                    { action: "refresh" }
                );
                await loadMcpServers();
            } catch (_) { /* ignore */ }
            finally {
                mcpBusy = false;
            }
        }

        async function mcpRemove(server) {
            if (mcpBusy) return;
            const ok = await (window.VinDialog
                ? window.VinDialog.confirm({
                      title: "Remove server",
                      body: "Disconnect “" + server.name + "” from Astral?",
                      confirmLabel: "Remove",
                      danger: true,
                  })
                : Promise.resolve(true));
            if (!ok) return;
            mcpBusy = true;
            try {
                await api(
                    cfg.mcpEndpoint + "/" + encodeURIComponent(server.id),
                    "DELETE"
                );
                await loadMcpServers();
            } catch (_) { /* ignore */ }
            finally {
                mcpBusy = false;
            }
        }

        /* ---- Suggestion tray (Living Documents) ---- */
        const SUGG_GLYPHS = {
            set_status: "check",
            add_roles: "doc",
            add_dependencies: "link",
            add_references: "link",
            add_decision: "book",
            add_blocks: "plus",
            create_task: "board",
            create_milestone: "pin",
        };

        const countPendingSuggestions = () =>
            suggestions.filter((s) => s && s.status === "pending").length;

        function updateSuggBadge() {
            if (!aiDockEl) return;
            const orb = aiDockEl.querySelector(".dw-ai__orb");
            if (!orb) return;
            const n = countPendingSuggestions();
            if (n > 0) orb.setAttribute("data-count", String(Math.min(n, 99)));
            else orb.removeAttribute("data-count");
        }

        async function loadSuggestions() {
            if (!suggestReady || suggsLoaded || suggsLoading) return;
            if (!state.docId) return;
            suggsLoading = true;
            try {
                const data = await api(
                    cfg.suggestEndpoint +
                        "?docId=" +
                        encodeURIComponent(state.docId),
                    "GET"
                );
                // An analyze that finished while this GET was in flight
                // already holds the fresher set; never clobber it.
                if (!suggsLoaded) {
                    suggestions = Array.isArray(data.suggestions)
                        ? data.suggestions
                        : [];
                    suggsLoaded = true;
                    renderSuggestions();
                }
            } catch (_) {
                /* quiet: the tray simply stays empty */
            } finally {
                suggsLoading = false;
            }
        }

        function dropSuggestion(id) {
            suggestions = suggestions.filter((s) => s && s.id !== id);
            renderSuggestions();
        }

        function suggError(card, message) {
            if (!card) return;
            let note = card.querySelector(".dw-ai__suggerr");
            if (!note) {
                note = el("div", "dw-ai__suggerr");
                card.appendChild(note);
            }
            note.textContent = message;
        }

        function suggCard(s) {
            const card = el("div", "dw-ai__sugg");
            card.setAttribute("data-kind", s.kind);
            const head = el("div", "dw-ai__sugghead");
            const glyph = el("span", "dw-ai__suggglyph");
            glyph.innerHTML = ICONS[SUGG_GLYPHS[s.kind] || "sparkle"];
            head.appendChild(glyph);
            head.appendChild(
                el("span", "dw-ai__suggtitle", s.title || "Suggestion")
            );
            card.appendChild(head);
            if (s.detail) {
                card.appendChild(el("div", "dw-ai__suggdetail", s.detail));
            }
            const row = el("div", "dw-ai__suggrow");
            if (s.status === "approved") {
                // An add_blocks approval whose insert never confirmed (tab
                // closed mid-apply). The blocks are gone; offer a discard.
                card.appendChild(
                    el(
                        "div",
                        "dw-ai__suggerr",
                        "Approved earlier but not applied."
                    )
                );
                if (canApprove) {
                    const discard = el(
                        "button",
                        "dw-ai__resultbtn dw-ai__resultbtn--quiet",
                        "Discard"
                    );
                    discard.type = "button";
                    discard.addEventListener("click", () =>
                        resolveSugg(s, "failed", card)
                    );
                    row.appendChild(discard);
                }
            } else {
                if (canApprove) {
                    const approve = el("button", "dw-ai__resultbtn", "Approve");
                    approve.type = "button";
                    approve.addEventListener("click", () =>
                        approveSugg(s, card)
                    );
                    row.appendChild(approve);
                }
                if (canSuggest || canApprove) {
                    const dismiss = el(
                        "button",
                        "dw-ai__resultbtn dw-ai__resultbtn--quiet",
                        "Dismiss"
                    );
                    dismiss.type = "button";
                    dismiss.addEventListener("click", () =>
                        resolveSugg(s, "dismiss", card)
                    );
                    row.appendChild(dismiss);
                }
            }
            if (row.childNodes.length) card.appendChild(row);
            return card;
        }

        function renderSuggestions() {
            updateSuggBadge();
            if (!aiDockEl) return;
            const wrap = aiDockEl.querySelector(".dw-ai__suggs");
            if (!wrap) return;
            wrap.textContent = "";
            const visible = suggestions.filter(
                (s) =>
                    s &&
                    (s.status === "pending" ||
                        (s.status === "approved" && s.kind === "add_blocks"))
            );
            if (!visible.length) {
                wrap.hidden = true;
                return;
            }
            wrap.hidden = false;
            wrap.appendChild(el("div", "dw-ai__suggshead", "Suggestions"));
            visible.slice(0, 12).forEach((s) => wrap.appendChild(suggCard(s)));
        }

        async function resolveSugg(s, action, card) {
            if (suggBusy) return;
            suggBusy = true;
            try {
                await api(
                    cfg.suggestEndpoint + "/" + encodeURIComponent(s.id),
                    "POST",
                    { docId: state.docId, action }
                );
                dropSuggestion(s.id);
            } catch (err) {
                if (err && err.status === 409) {
                    // Someone else already resolved it; drop the stale card.
                    dropSuggestion(s.id);
                } else {
                    suggError(card, (err && err.message) || "Could not update.");
                }
            } finally {
                suggBusy = false;
            }
        }

        // Mirror of runAi's kind:"blocks" insertion path, used when an
        // approved add_blocks suggestion returns pre-escaped block html.
        function insertSuggestedBlocks(list) {
            let afterId =
                state.focusedBlockId ||
                (sortedBlocks(world).slice(-1)[0] || {}).id ||
                null;
            let firstId = null;
            let added = 0;
            list.slice(0, 40).forEach((rb) => {
                if (!rb) return;
                const type =
                    BLOCK_TYPES.indexOf(rb.type) >= 0 ? rb.type : "text";
                const meta = Object.assign(
                    {},
                    rb.meta && typeof rb.meta === "object" ? rb.meta : {},
                    { ai: true }
                );
                const nb = makeBlock(
                    type,
                    typeof rb.html === "string" ? rb.html.slice(0, 40000) : "",
                    meta
                );
                insertBlockAfter(nb, afterId);
                afterId = nb.id;
                if (!firstId) firstId = nb.id;
                added += 1;
            });
            if (added) {
                markDirty();
                renderStage(true);
                if (firstId) focusBlock(firstId, true);
            }
            return added;
        }

        async function approveSugg(s, card) {
            if (suggBusy) return;
            suggBusy = true;
            const url = cfg.suggestEndpoint + "/" + encodeURIComponent(s.id);
            try {
                const data = await api(url, "POST", {
                    docId: state.docId,
                    action: "approve",
                });
                if (data.living !== undefined) {
                    // Server-merged envelope is authoritative.
                    livingModel = normalizeLivingModel(data.living);
                    updateStatusChip();
                    updateSide();
                }
                if (Array.isArray(data.blocks) && data.blocks.length) {
                    // insertSuggestedBlocks already markDirty + renderStage.
                    // Only confirm "applied" once the world save is VERIFIED
                    // committed, otherwise the terminal size guard (or any
                    // failed POST) would drop the blocks while the server
                    // recorded them as applied, losing them with no recovery.
                    insertSuggestedBlocks(data.blocks);
                    const saved = await forceSave();
                    if (saved) {
                        await api(url, "POST", {
                            docId: state.docId,
                            action: "applied",
                        });
                    } else {
                        // The insert did not persist. Record "failed" so the
                        // suggestion stays recoverable, surface the error, and
                        // keep the card as the "approved but not applied"
                        // recovery state instead of dropping it.
                        api(url, "POST", {
                            docId: state.docId,
                            action: "failed",
                        }).catch(() => {});
                        s.status = "approved";
                        renderSuggestions();
                        setAiStatus(
                            "Couldn't save the applied blocks, the " +
                                "suggestion is kept so you can retry.",
                            false
                        );
                        return;
                    }
                }
                if (data.task) {
                    setAiStatus("Task created in the workspace board.", false);
                } else if (data.milestone) {
                    setAiStatus(
                        "Milestone created in the workspace board.",
                        false
                    );
                }
                dropSuggestion(s.id);
            } catch (err) {
                if (err && err.status === 409) {
                    dropSuggestion(s.id);
                } else {
                    suggError(
                        card,
                        (err && err.message) || "Could not apply that."
                    );
                }
            } finally {
                suggBusy = false;
            }
        }

        async function runAnalyze() {
            if (!suggestReady || aiDisabled) return;
            if (aiBusy) {
                setAiStatus("Astral is already working.", false);
                return;
            }
            toggleAiDock(true);
            if (!state.docId) {
                setAiStatus("Save the document first, then analyze.", false);
                return;
            }
            aiBusy = true;
            const btn = aiDockEl
                ? aiDockEl.querySelector('[data-ai-action="analyze"]')
                : null;
            if (btn) btn.disabled = true;
            clearAiResult();
            setAiStatus("", false);
            startAiProgress("analyze");
            let ok = true;
            try {
                const data = await api(cfg.suggestEndpoint, "POST", {
                    docId: state.docId,
                });
                suggestions = Array.isArray(data.suggestions)
                    ? data.suggestions
                    : [];
                suggsLoaded = true;
                renderSuggestions();
                setAiStatus(
                    countPendingSuggestions()
                        ? ""
                        : "No structure suggestions right now.",
                    false
                );
            } catch (err) {
                ok = false;
                if (
                    err.status === 503 &&
                    err.data &&
                    err.data.reason === "not_configured"
                ) {
                    disableAiDock("AI is not configured on this server.");
                } else {
                    // 429 / 400 empty_doc / 502 all carry a human message;
                    // the Analyze button itself is the retry affordance.
                    setAiStatus(
                        (err && err.message) ||
                            "Astral could not analyze the document.",
                        false
                    );
                }
            } finally {
                aiBusy = false;
                if (btn) btn.disabled = aiDisabled;
                stopAiProgress(ok);
            }
        }

        function toggleAiDock(force) {
            if (!aiDockEl) return;
            const next = force !== undefined ? !!force : !aiOpen;
            if (next === aiOpen) return;
            // Mirror of openPopover's exclusivity: opening the dock dismisses
            // any floating menu so the two never overlap bottom-right.
            if (next) {
                layers.slice().forEach((entry) => {
                    if (entry.isPopover) entry.close();
                });
            }
            aiOpen = next;
            aiDockEl.classList.toggle("is-open", aiOpen);
            const orb = aiDockEl.querySelector(".dw-ai__orb");
            if (orb) {
                orb.setAttribute("aria-expanded", aiOpen ? "true" : "false");
            }
            if (aiOpen) {
                aiLayerEntry = pushLayer("ai", () => toggleAiDock(false));
                // Lazy, once, like the MCP list: the tray fills on first open.
                if (suggestReady) loadSuggestions();
            } else if (aiLayerEntry) {
                removeLayer(aiLayerEntry);
                aiLayerEntry = null;
            }
        }

        function setAiStatus(text, withRetry) {
            if (!aiDockEl) return;
            const status = aiDockEl.querySelector(".dw-ai__status");
            status.textContent = "";
            if (!text) return;
            status.appendChild(el("span", "dw-ai__statustext", text));
            if (withRetry && lastAi && !aiDisabled) {
                const retry = el("button", "dw-ai__retry", "Retry");
                retry.type = "button";
                retry.addEventListener("click", () =>
                    runAi(lastAi.action, lastAi.prompt)
                );
                status.appendChild(retry);
            }
        }

        // Staged progress, the old dock showed a static "thinking…" forever,
        // which read as stuck. Now it names the phase it's in, fills a bar that
        // eases toward ~92% (real latency is unknown), and counts elapsed time,
        // then completes to 100% so finishing is unmistakable.
        const AI_PHASES = {
            ask: ["Reading your document", "Thinking it through", "Writing the answer"],
            summarize: ["Reading your document", "Finding what matters", "Summarizing"],
            continue: ["Reading your document", "Picking up the thread", "Writing"],
            improve: ["Reading the selection", "Weighing options", "Rewriting"],
            tasks: ["Reading your document", "Spotting action items", "Listing tasks"],
            outline: ["Reading your document", "Structuring the plan", "Drafting the outline"],
            analyze: ["Reading the document", "Extracting structure", "Drafting suggestions"],
            _default: ["Reading your document", "Thinking", "Writing"],
        };
        const aiProg = { phaseTimer: null, tick: null, done: true };

        function startAiProgress(action) {
            if (!aiDockEl) return;
            const prog = aiDockEl.querySelector(".dw-ai__progress");
            const phaseEl = prog.querySelector(".dw-ai__phase");
            const elapsedEl = prog.querySelector(".dw-ai__elapsed");
            const bar = prog.querySelector(".dw-ai__bar > i");
            const phases = AI_PHASES[action] || AI_PHASES._default;
            clearInterval(aiProg.phaseTimer);
            clearInterval(aiProg.tick);
            aiProg.done = false;
            let value = 0;
            let pi = 0;
            const startedAt = Date.now();
            prog.hidden = false;
            prog.removeAttribute("data-done");
            aiDockEl.classList.add("is-thinking");
            phaseEl.textContent = phases[0] + "…";
            elapsedEl.textContent = "0s";
            bar.style.width = "4%";
            aiProg.phaseTimer = setInterval(() => {
                if (aiProg.done) return;
                pi = Math.min(pi + 1, phases.length - 1);
                phaseEl.textContent = phases[pi] + "…";
            }, 2600);
            aiProg.tick = setInterval(() => {
                if (aiProg.done) return;
                value += (92 - value) * 0.06;
                bar.style.width = value.toFixed(1) + "%";
                elapsedEl.textContent =
                    Math.max(0, Math.round((Date.now() - startedAt) / 1000)) + "s";
            }, 200);
        }

        function stopAiProgress(ok) {
            if (!aiDockEl) return;
            aiProg.done = true;
            clearInterval(aiProg.phaseTimer);
            clearInterval(aiProg.tick);
            aiProg.phaseTimer = null;
            aiProg.tick = null;
            const prog = aiDockEl.querySelector(".dw-ai__progress");
            const bar = prog.querySelector(".dw-ai__bar > i");
            aiDockEl.classList.remove("is-thinking");
            if (ok) {
                const phaseEl = prog.querySelector(".dw-ai__phase");
                phaseEl.textContent = "Done";
                bar.style.width = "100%";
                prog.setAttribute("data-done", "true");
                setTimeout(() => {
                    if (!aiProg.done) return;
                    prog.hidden = true;
                    bar.style.width = "0%";
                    prog.removeAttribute("data-done");
                }, 620);
            } else {
                prog.hidden = true;
                bar.style.width = "0%";
            }
        }

        function disableAiDock(message) {
            aiDisabled = true;
            if (!aiDockEl) return;
            aiDockEl.classList.add("is-disabled");
            aiDockEl
                .querySelectorAll(".dw-ai__action, .dw-ai__go, .dw-ai__ask")
                .forEach((n) => {
                    n.disabled = true;
                    n.setAttribute("aria-disabled", "true");
                });
            setAiStatus(message, false);
        }

        // Insert plain-text paragraphs as AI-authored text blocks after the
        // focused (or last) block. Shared by "Continue writing" responses and
        // the result panel's "Add to doc".
        function insertAiParagraphs(text) {
            if (!canEdit) return 0;
            let afterId =
                state.focusedBlockId ||
                (sortedBlocks(world).slice(-1)[0] || {}).id ||
                null;
            let firstId = null;
            let added = 0;
            String(text || "")
                .split(/\n\s*\n/)
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 12)
                .forEach((para) => {
                    const nb = makeBlock(
                        "text",
                        "<p>" +
                            esc(para).replace(/\n/g, "<br />") +
                            "</p>",
                        { ai: true }
                    );
                    insertBlockAfter(nb, afterId);
                    afterId = nb.id;
                    if (!firstId) firstId = nb.id;
                    added += 1;
                });
            if (added) {
                markDirty();
                renderStage();
                if (firstId) focusBlock(firstId, true);
            }
            return added;
        }

        function clearAiResult() {
            if (!aiDockEl) return;
            aiDockEl
                .querySelectorAll(".dw-ai__result, .dw-ai__resultactions")
                .forEach((n) => n.remove());
        }

        // Answer surface for ask/summarize: the reply belongs in the dock,
        // not spliced into the document. "Add to doc" opts in explicitly.
        function showAiResult(text) {
            if (!aiDockEl) return;
            clearAiResult();
            const panel = aiDockEl.querySelector(".dw-ai__panel");
            const anchor = aiDockEl.querySelector(".dw-ai__progress");
            const result = el("div", "dw-ai__result");
            String(text)
                .split(/\n\s*\n/)
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 12)
                .forEach((para) => {
                    const p = document.createElement("p");
                    p.textContent = para;
                    result.appendChild(p);
                });
            const rowEl = el("div", "dw-ai__resultactions");
            if (canEdit && !state.read) {
                const add = el("button", "dw-ai__resultbtn", "Add to doc");
                add.type = "button";
                add.addEventListener("click", () => {
                    const added = insertAiParagraphs(text);
                    clearAiResult();
                    setAiStatus(
                        added === 1
                            ? "Astral added a block."
                            : "Astral added " + added + " blocks.",
                        false
                    );
                });
                rowEl.appendChild(add);
            }
            const dismiss = el(
                "button",
                "dw-ai__resultbtn dw-ai__resultbtn--quiet",
                "Dismiss"
            );
            dismiss.type = "button";
            dismiss.addEventListener("click", () => clearAiResult());
            rowEl.appendChild(dismiss);
            panel.insertBefore(result, anchor);
            panel.insertBefore(rowEl, anchor);
        }

        async function runAi(action, promptText) {
            // Generative; the dock can now exist for suggest/approve-only
            // viewers, so guard here even though no !canEdit control invokes it.
            if (!canEdit) return;
            if (!cfg.aiEndpoint || aiDisabled) return;
            if (aiBusy) {
                setAiStatus("Astral is already working.", false);
                return;
            }
            toggleAiDock(true);
            aiBusy = true;
            lastAi = { action, prompt: promptText };
            clearAiResult();
            setAiStatus("", false);
            startAiProgress(action);
            let ok = true;
            try {
                const body = {
                    action,
                    text: plainTextOf(world, 24000),
                };
                if (state.docId) body.docId = state.docId;
                const sel = selectionText();
                if (sel) body.selection = sel;
                if (action === "ask") {
                    body.prompt = String(promptText || "").slice(0, 2000);
                }
                const data = await api(cfg.aiEndpoint, "POST", body);
                // Answers stay in the dock; only generative actions write
                // into the document directly.
                if (
                    (action === "ask" || action === "summarize") &&
                    typeof data.text === "string" &&
                    data.text.trim()
                ) {
                    showAiResult(data.text.trim());
                    return;
                }
                let afterId =
                    state.focusedBlockId ||
                    (sortedBlocks(world).slice(-1)[0] || {}).id ||
                    null;
                let firstId = null;
                let added = 0;
                if (data.kind === "blocks" && Array.isArray(data.blocks)) {
                    data.blocks.slice(0, 40).forEach((rb) => {
                        if (!rb) return;
                        const type =
                            BLOCK_TYPES.indexOf(rb.type) >= 0
                                ? rb.type
                                : "text";
                        const meta = Object.assign(
                            {},
                            rb.meta && typeof rb.meta === "object"
                                ? rb.meta
                                : {},
                            { ai: true }
                        );
                        const nb = makeBlock(
                            type,
                            typeof rb.html === "string"
                                ? rb.html.slice(0, 40000)
                                : "",
                            meta
                        );
                        insertBlockAfter(nb, afterId);
                        afterId = nb.id;
                        if (!firstId) firstId = nb.id;
                        added += 1;
                    });
                } else if (typeof data.text === "string") {
                    // Helper handles markDirty/renderStage/focus itself.
                    added += insertAiParagraphs(data.text);
                    firstId = null;
                }
                if (added) {
                    if (firstId) {
                        markDirty();
                        renderStage();
                        focusBlock(firstId, true);
                    }
                    setAiStatus(
                        added === 1
                            ? "Astral added a block."
                            : "Astral added " + added + " blocks.",
                        false
                    );
                } else {
                    setAiStatus("Astral had nothing to add.", false);
                }
            } catch (err) {
                ok = false;
                if (
                    err.status === 503 &&
                    err.data &&
                    err.data.reason === "not_configured"
                ) {
                    disableAiDock("AI is not configured on this server.");
                } else if (err.status === 429) {
                    setAiStatus(
                        "Astral is catching up. Try again in a moment.",
                        true
                    );
                } else {
                    setAiStatus("Astral could not answer. Try again.", true);
                }
            } finally {
                aiBusy = false;
                stopAiProgress(ok);
            }
        }

        /* ---- Command palette ---- */
        function paletteCommands() {
            const cmds = [];
            VIEWS.forEach((v) => {
                cmds.push({
                    group: "View",
                    label: "Switch to " + v.label,
                    run: () => switchView(v.key),
                });
            });
            cmds.push({
                group: "View",
                label: "Present",
                run: () => enterPresent(),
            });
            cmds.push({
                group: "View",
                label: state.read ? "Exit read mode" : "Read mode",
                run: () => toggleRead(),
            });
            if (canEdit && !state.read) {
                BLOCK_MENU.forEach((m) => {
                    if (m.canvasOnly && state.view !== "canvas") return;
                    if (m.key === "ai" && !cfg.aiEndpoint) return;
                    cmds.push({
                        group: "Insert",
                        label: "Insert " + m.label,
                        run: () => insertFromPalette(m),
                    });
                });
            }
            if (canEdit) {
                ATMOSPHERES.forEach((a) => {
                    const locked = atmosLocked(a);
                    cmds.push({
                        group: "Atmosphere",
                        label: locked ? a.label + " (Premium)" : a.label,
                        run: () => {
                            if (locked) window.location.href = "/premium";
                            else applyAtmosphere(a.key);
                        },
                    });
                });
            }
            if (cfg.aiEndpoint && canEdit && !state.read) {
                AI_ACTIONS.forEach((a) => {
                    cmds.push({
                        group: "Astral",
                        label: a.label,
                        run: () => runAi(a.key),
                    });
                });
                cmds.push({
                    group: "Astral",
                    label: "Ask about this doc",
                    run: () => {
                        toggleAiDock(true);
                        const ask = aiDockEl
                            ? aiDockEl.querySelector(".dw-ai__ask")
                            : null;
                        if (ask) ask.focus();
                    },
                });
            }
            if (canEdit) {
                DOC_TYPE_KEYS.forEach((key) => {
                    cmds.push({
                        group: "Type",
                        label: "Type: " + TYPE_SEEDS[key].label,
                        run: () => {
                            state.docType = key;
                            markDirty();
                        },
                    });
                });
            }
            // Staff pinning is a manage-level action server-side.
            if (canEdit && canManage) {
                cmds.push({
                    group: "Do",
                    label: state.pinned ? "Unpin" : "Pin to home",
                    run: () => {
                        state.pinned = !state.pinned;
                        state.pinnedDirty = true;
                        markDirty();
                    },
                });
            }
            if (canEdit) {
                cmds.push({
                    group: "Do",
                    label: "Save now",
                    run: () => forceSave(),
                });
            }
            cmds.push({
                group: "Do",
                label: "Toggle sidebar",
                run: () => toggleSide(),
            });
            docsIndex.forEach((d) => {
                if (!d || !d.id || d.id === state.docId) return;
                cmds.push({
                    group: "Open",
                    label:
                        (d.icon ? d.icon + " " : "") +
                        (d.title || "Untitled"),
                    run: () => {
                        window.location.href =
                            DOC_BASE + encodeURIComponent(d.id);
                    },
                });
            });
            return cmds;
        }

        function insertFromPalette(m) {
            const focused = state.focusedBlockId
                ? getBlock(state.focusedBlockId)
                : null;
            const anchor = focused || sortedBlocks(world).slice(-1)[0];
            if (anchor) {
                applySlashChoice(anchor, m);
                return;
            }
            const nb = blockFromMenuKey(m.key === "checklist" ? "todo" : m.key);
            insertBlockAfter(nb, null);
            markDirty();
            renderStage();
            focusBlock(nb.id);
        }

        let paletteOpen = false;
        function openPalette(prefill) {
            if (paletteOpen) return;
            paletteOpen = true;
            const overlay = el("div", "dw-palette");
            overlay.innerHTML =
                '<div class="dw-palette__backdrop"></div>' +
                '<div class="dw-palette__box" role="dialog" aria-label="Command palette">' +
                '<div class="dw-palette__inputrow">' +
                ICONS.search +
                '<input class="dw-palette__input" type="text" ' +
                'placeholder="Search views, blocks, docs…" />' +
                "</div>" +
                '<div class="dw-palette__results"></div>' +
                "</div>";
            root.appendChild(overlay);
            const entry = pushLayer("palette", close);
            const input = overlay.querySelector(".dw-palette__input");
            const results = overlay.querySelector(".dw-palette__results");
            const commands = paletteCommands();
            let active = 0;
            let filtered = commands;
            const paint = () => {
                results.textContent = "";
                if (active >= filtered.length) {
                    active = Math.max(0, filtered.length - 1);
                }
                if (!filtered.length) {
                    results.appendChild(
                        el("div", "dw-palette__empty", "Nothing matches.")
                    );
                    return;
                }
                let lastGroup = null;
                filtered.slice(0, 40).forEach((c, i) => {
                    if (c.group !== lastGroup) {
                        lastGroup = c.group;
                        results.appendChild(
                            el("div", "dw-palette__group", c.group)
                        );
                    }
                    const item = el(
                        "button",
                        "dw-palette__item" +
                            (i === active ? " is-active" : "")
                    );
                    item.type = "button";
                    item.textContent = c.label;
                    item.addEventListener("click", () => pick(c));
                    results.appendChild(item);
                });
            };
            const filter = () => {
                const q = input.value.trim().toLowerCase();
                filtered = !q
                    ? commands
                    : commands.filter(
                          (c) =>
                              c.label.toLowerCase().indexOf(q) >= 0 ||
                              c.group.toLowerCase().indexOf(q) >= 0
                      );
                active = 0;
                paint();
            };
            const pick = (c) => {
                close();
                c.run();
            };
            input.addEventListener("input", filter);
            input.addEventListener("keydown", (e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const visible = Math.min(filtered.length, 40);
                    if (!visible) return;
                    active =
                        (active + (e.key === "ArrowDown" ? 1 : -1) +
                            visible) %
                        visible;
                    paint();
                    return;
                }
                if (e.key === "Enter") {
                    e.preventDefault();
                    if (filtered[active]) pick(filtered[active]);
                }
            });
            overlay
                .querySelector(".dw-palette__backdrop")
                .addEventListener("click", close);
            let closed = false;
            function close() {
                if (closed) return;
                closed = true;
                paletteOpen = false;
                removeLayer(entry);
                overlay.remove();
            }
            if (prefill) input.value = prefill;
            filter();
            input.focus();
        }

        /* ---- Keyboard layer + chrome fade ---- */
        let typingTimer = null;
        function typingPulse() {
            if (reducedMotion()) return;
            if (typingTimer) clearTimeout(typingTimer);
            typingTimer = setTimeout(() => {
                typingTimer = null;
                if (!layers.length) {
                    root.classList.add("dw--chrome-hidden");
                    // A hover label must not linger over faded chrome.
                    if (window.VinTip) window.VinTip.hide();
                }
            }, 1200);
        }
        function restoreChrome() {
            if (typingTimer) {
                clearTimeout(typingTimer);
                typingTimer = null;
            }
            root.classList.remove("dw--chrome-hidden");
        }
        document.addEventListener("pointermove", () => {
            if (
                typingTimer ||
                root.classList.contains("dw--chrome-hidden")
            ) {
                restoreChrome();
            }
        });
        // Keyboard users must never land focus on a faded, pointer-events:none
        // control: any focus entering the chrome brings it back into view.
        root.addEventListener("focusin", () => {
            if (root.classList.contains("dw--chrome-hidden")) {
                restoreChrome();
            }
        });

        document.addEventListener("keydown", (e) => {
            const mod = e.metaKey || e.ctrlKey;
            if (mod && (e.key === "k" || e.key === "K")) {
                e.preventDefault();
                openPalette();
                return;
            }
            if (mod && (e.key === "s" || e.key === "S")) {
                e.preventDefault();
                if (canEdit) forceSave();
                return;
            }
            if (mod && e.key === "\\") {
                e.preventDefault();
                toggleSide();
                return;
            }
            if (e.key === "Escape") {
                if (closeTopLayer()) {
                    e.preventDefault();
                    return;
                }
                if (state.read && canEdit) {
                    toggleRead(false);
                    return;
                }
                restoreChrome();
            }
        });

        /* ---- Boot sequence ---- */
        buildBar();
        buildSide();
        buildAiDock();
        applyAtmosphere(state.atmosphere, true);
        if (!canEdit) {
            state.read = true;
            root.classList.add("dw--read");
        }
        renderStage();
        updateViewButtons();
        root.classList.add("dw--live");
        if (cfg.isNew && canEdit) {
            const titleInput = bar.querySelector(".dw-bar__title");
            if (titleInput) titleInput.focus();
        }
        // A captured quick note (?qn=) is real content: mark the fresh world
        // dirty and save at once so it survives navigation instead of showing
        // "Ready" and being lost.
        if (seedCaptured && canEdit) {
            markDirty();
            forceSave();
        }
    }

    /* ================================================================
       Home, the desk. SSR renders everything; this enhances it with a
       working quick note, Cmd+K jump palette, live relative times and
       keyboard navigation over the type constellation.
       ================================================================ */

    function bootHome(rootEl, cfg) {
        const docs = Array.isArray(cfg.docs) ? cfg.docs : [];

        /* ---- Quick note ---- */
        const quick = rootEl.querySelector(".dw-quick");
        if (quick) {
            const input = quick.querySelector("input");
            const button = quick.querySelector("button");
            let sending = false;
            const noteError = el("div", "dw-quick__error");
            noteError.hidden = true;
            quick.appendChild(noteError);
            const submit = async () => {
                if (sending) return;
                const text = input ? input.value.trim() : "";
                if (!text) {
                    if (input) input.focus();
                    return;
                }
                sending = true;
                noteError.hidden = true;
                if (button) {
                    button.disabled = true;
                    button.setAttribute("aria-busy", "true");
                }
                try {
                    const world = emptyWorld();
                    world.blocks = [
                        makeBlock("text", "<p>" + esc(text) + "</p>"),
                    ];
                    placeLinearBlocks(world.blocks);
                    const data = await api(
                        "/api/workspaces/documents",
                        "POST",
                        {
                            title: text.slice(0, 60),
                            docType: "journal",
                            world: serializeWorld(world),
                        }
                    );
                    if (data.doc && data.doc.id) {
                        window.location.href =
                            "/workspaces/documents/" +
                            encodeURIComponent(data.doc.id);
                        return;
                    }
                    throw new Error("No document came back.");
                } catch (_) {
                    noteError.textContent =
                        "Could not save that note. Try again.";
                    noteError.hidden = false;
                    sending = false;
                    if (button) {
                        button.disabled = false;
                        button.removeAttribute("aria-busy");
                    }
                }
            };
            if (quick.tagName === "FORM") {
                quick.addEventListener("submit", (e) => {
                    e.preventDefault();
                    submit();
                });
            } else if (button) {
                button.addEventListener("click", submit);
            }
            if (input) {
                input.addEventListener("keydown", (e) => {
                    if (e.key === "Enter" && !e.isComposing) {
                        e.preventDefault();
                        submit();
                    }
                });
            }
        }

        /* ---- Live relative times ---- */
        rootEl.querySelectorAll("time[datetime]").forEach((t) => {
            const label = relTime(t.getAttribute("datetime"));
            if (label) t.textContent = label;
        });

        /* ---- Type constellation keyboard nav ---- */
        const types = Array.from(rootEl.querySelectorAll(".dw-type"));
        if (types.length) {
            const columnsOf = () => {
                const firstTop = types[0].getBoundingClientRect().top;
                let cols = 0;
                for (const t of types) {
                    if (Math.abs(t.getBoundingClientRect().top - firstTop) > 4) {
                        break;
                    }
                    cols += 1;
                }
                return Math.max(1, cols);
            };
            types.forEach((tile, i) => {
                tile.addEventListener("keydown", (e) => {
                    let next = -1;
                    if (e.key === "ArrowRight") next = i + 1;
                    else if (e.key === "ArrowLeft") next = i - 1;
                    else if (e.key === "ArrowDown") next = i + columnsOf();
                    else if (e.key === "ArrowUp") next = i - columnsOf();
                    else return;
                    if (next < 0 || next >= types.length) return;
                    e.preventDefault();
                    types[next].focus();
                });
            });
        }

        /* ---- Card hover lift is CSS; add a subtle focus pairing ---- */
        rootEl.querySelectorAll(".dw-card").forEach((card) => {
            card.addEventListener("focusin", () =>
                card.classList.add("is-focus")
            );
            card.addEventListener("focusout", () =>
                card.classList.remove("is-focus")
            );
        });

        /* ---- Filter over the SSR'd shelves (client-injected input) ----
           Plain text match on card text; non-matches hide via [hidden]
           (.dw-card[hidden] has an explicit display:none, the class sets
           display:flex). ⌘F is left alone on purpose. */
        const homeBody = rootEl.querySelector(".dw-home__body");
        const filterCards = Array.from(rootEl.querySelectorAll(".dw-card"));
        if (homeBody && homeBody.parentNode && filterCards.length) {
            const wrap = el("div", "dw-homefilter");
            const input = el("input", "dw-homefilter__input");
            input.type = "search";
            input.placeholder = "Filter documents…";
            input.setAttribute("aria-label", "Filter documents");
            input.autocomplete = "off";
            wrap.appendChild(input);
            homeBody.parentNode.insertBefore(wrap, homeBody);
            const sections = Array.from(
                rootEl.querySelectorAll(".dw-shelf__row, .dw-shared")
            );
            input.addEventListener("input", () => {
                const q = input.value.trim().toLowerCase();
                filterCards.forEach((card) => {
                    card.hidden =
                        !!q &&
                        (card.textContent || "")
                            .toLowerCase()
                            .indexOf(q) < 0;
                });
                // Collapse shelf groups whose every card is filtered out.
                sections.forEach((section) => {
                    const cards = section.querySelectorAll(".dw-card");
                    let any = false;
                    cards.forEach((c) => {
                        if (!c.hidden) any = true;
                    });
                    section.hidden = !!q && cards.length > 0 && !any;
                });
            });
        }

        /* ---- Cmd+K jump palette ---- */
        let paletteOpen = false;
        function openHomePalette() {
            if (paletteOpen) return;
            paletteOpen = true;
            const overlay = el("div", "dw-palette");
            overlay.innerHTML =
                '<div class="dw-palette__backdrop"></div>' +
                '<div class="dw-palette__box" role="dialog" aria-label="Jump to">' +
                '<div class="dw-palette__inputrow">' +
                ICONS.search +
                '<input class="dw-palette__input" type="text" ' +
                'placeholder="Jump to a doc, or start a new kind…" />' +
                "</div>" +
                '<div class="dw-palette__results"></div>' +
                "</div>";
            rootEl.appendChild(overlay);
            const input = overlay.querySelector(".dw-palette__input");
            const results = overlay.querySelector(".dw-palette__results");
            const commands = [];
            docs.forEach((d) => {
                if (!d || !d.id) return;
                commands.push({
                    group: "Open",
                    label:
                        (d.icon ? d.icon + " " : "") +
                        (d.title || "Untitled"),
                    run: () => {
                        window.location.href =
                            "/workspaces/documents/" +
                            encodeURIComponent(d.id);
                    },
                });
            });
            DOC_TYPE_KEYS.forEach((key) => {
                commands.push({
                    group: "New",
                    label: "New " + TYPE_SEEDS[key].label,
                    run: () => {
                        window.location.href =
                            "/workspaces/documents/new?type=" +
                            encodeURIComponent(key);
                    },
                });
            });
            let filtered = commands;
            let active = 0;
            const paint = () => {
                results.textContent = "";
                if (active >= filtered.length) {
                    active = Math.max(0, filtered.length - 1);
                }
                if (!filtered.length) {
                    results.appendChild(
                        el("div", "dw-palette__empty", "Nothing matches.")
                    );
                    return;
                }
                let lastGroup = null;
                filtered.slice(0, 40).forEach((c, i) => {
                    if (c.group !== lastGroup) {
                        lastGroup = c.group;
                        results.appendChild(
                            el("div", "dw-palette__group", c.group)
                        );
                    }
                    const item = el(
                        "button",
                        "dw-palette__item" +
                            (i === active ? " is-active" : "")
                    );
                    item.type = "button";
                    item.textContent = c.label;
                    item.addEventListener("click", () => pick(c));
                    results.appendChild(item);
                });
            };
            const filter = () => {
                const q = input.value.trim().toLowerCase();
                filtered = !q
                    ? commands
                    : commands.filter(
                          (c) =>
                              c.label.toLowerCase().indexOf(q) >= 0 ||
                              c.group.toLowerCase().indexOf(q) >= 0
                      );
                active = 0;
                paint();
            };
            const close = () => {
                paletteOpen = false;
                document.removeEventListener("keydown", onKey, true);
                overlay.remove();
            };
            const pick = (c) => {
                close();
                c.run();
            };
            const onKey = (e) => {
                if (e.key === "Escape") {
                    e.preventDefault();
                    close();
                    return;
                }
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const visible = Math.min(filtered.length, 40);
                    if (!visible) return;
                    active =
                        (active + (e.key === "ArrowDown" ? 1 : -1) +
                            visible) %
                        visible;
                    paint();
                    return;
                }
                if (e.key === "Enter") {
                    e.preventDefault();
                    if (filtered[active]) pick(filtered[active]);
                }
            };
            document.addEventListener("keydown", onKey, true);
            input.addEventListener("input", filter);
            overlay
                .querySelector(".dw-palette__backdrop")
                .addEventListener("click", close);
            filter();
            input.focus();
        }
        document.addEventListener("keydown", (e) => {
            if (
                (e.metaKey || e.ctrlKey) &&
                (e.key === "k" || e.key === "K")
            ) {
                e.preventDefault();
                openHomePalette();
            }
        });
    }

    /* ================================================================
       Boot
       ================================================================ */

    if (editorRoot) {
        const editorCfg = readConfig(editorRoot, "[data-dw-config]");
        if (editorCfg) {
            try {
                bootEditor(editorRoot, editorCfg);
            } catch (err) {
                // Leave the SSR fallback intact if the engine cannot boot.
                console.warn("[doc-world] editor boot failed", err);
            }
        }
    }
    if (homeRoot) {
        const homeCfg = readConfig(homeRoot, "[data-dw-home-config]") || {};
        try {
            bootHome(homeRoot, homeCfg);
        } catch (err) {
            console.warn("[doc-world] home boot failed", err);
        }
    }
})();
