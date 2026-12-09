/* VinDevs Knowledge World.

   ONE script, TWO surfaces, one payload contract:

     data-kw-mode="world"   /workspaces/knowledge
                            immersive 3D galaxy (three.js + OrbitControls from
                            esm.sh, already CSP-allowed and used by
                            growth-studio). Progressive: the page ships an SSR
                            fallback list, this replaces it when WebGL is
                            available.

     data-kw-mode="radial"  /organizations/<slug>/knowledge
                            a radial typed-hub graph in plain SVG. No WebGL, no
                            network, no perpetual animation. The hub is the org,
                            ring 1 is one node per entity TYPE, ring 2 is the
                            real records inside the type you open.

   Nothing here mutates data and nothing here invents any: every node, count,
   name and edge comes from the embedded payload, which KnowledgeGraphService
   builds from production rows.

   Payload contract (embedded as <script type="application/json" data-kw-config>):
     {
       generatedAt: ISO string,
       viewer: { id, label },
       hub: { id, label, handle|null, chip, avatarUrl|null, since|null,
              sinceLabel, href|null, hrefLabel, summary },
       nodes: [{
         id, type, label, cluster, clusterLabel,
         createdAt|null, updatedAt|null, source, summary,
         href|null, size, avatarUrl?, meta: { [k]: string }
       }],
       edges: [{ source, target, rel }],
       stats: { [type]: number },
       timeline: { min: ISO|null, max: ISO|null }
     }
*/
(function () {
    "use strict";

    const stage = document.querySelector("[data-kw]");
    if (!stage) return;

    const cfgEl = stage.querySelector("[data-kw-config]");
    let DATA;
    try {
        DATA = JSON.parse(cfgEl.textContent);
    } catch (err) {
        console.warn("[knowledge-world] bad config", err);
        showFatal("This view could not read its data.");
        return;
    }
    if (!DATA || !Array.isArray(DATA.nodes)) {
        showFatal("This view could not read its data.");
        return;
    }

    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const coarse = matchMedia("(pointer: coarse)").matches;

    /* ------------------------------------------------------------------ *
     * Type registry.                                                      *
     *                                                                     *
     * Labels + icons live here; COLOUR DOES NOT. The categorical palette   *
     * is defined once, as --kw-c-<type> custom properties scoped to .kw in *
     * workspaces.css, so it can never leak into product chrome. SVG marks  *
     * reference the token directly; the 3D world reads the computed token  *
     * and converts it to the numeric hex three.js needs. Every mark is     *
     * always paired with an icon and a text label, so type is never        *
     * carried by hue alone.                                                *
     * ------------------------------------------------------------------ */
    const ICON = {
        you: '<circle cx="12" cy="8" r="3.4"/><path d="M5 20a7 7 0 0 1 14 0"/>',
        organization:
            '<path d="M4 21V6.5L12 3l8 3.5V21"/><path d="M9.5 21v-5h5v5"/><path d="M8 10h1.5M14.5 10H16M8 13.5h1.5M14.5 13.5H16"/>',
        project:
            '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
        workspace:
            '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 13h18"/>',
        document:
            '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 16h4"/>',
        task:
            '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="m8 12 2.6 2.6L16 9.4"/>',
        person:
            '<circle cx="9" cy="8" r="3.1"/><path d="M3.5 20a5.5 5.5 0 0 1 11 0"/><path d="M17 8.2a3 3 0 0 1 0 5.6"/><path d="M19 20a5 5 0 0 0-3-4.6"/>',
        asset:
            '<path d="M12 3 3 7.5 12 12l9-4.5L12 3Z"/><path d="M3 12l9 4.5L21 12"/><path d="M3 16.5 12 21l9-4.5"/>',
        listing:
            '<path d="M4 8h16l-1 4H5L4 8Z"/><path d="M4 8 3 5H1"/><path d="M6 12v7h12v-7"/>',
        payment:
            '<rect x="2.5" y="5.5" width="19" height="13" rx="2"/><path d="M2.5 10h19"/><path d="M6 14.5h4"/>',
        skill:
            '<path d="m12 3 2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.5-4.8 2.5.9-5.4L3.8 8.7l5.4-.8Z"/>',
    };

    // Fallback hexes only, used when the CSS token is unreadable (stylesheet
    // blocked, ancient browser). The tokens in workspaces.css are the source.
    const TYPE_DEFS = [
        { key: "organization", label: "Organizations", fallback: 0x8ab4ff },
        { key: "project", label: "Projects", fallback: 0x7cc8ff },
        { key: "workspace", label: "Workspaces", fallback: 0x5eead4 },
        { key: "person", label: "Collaborators", fallback: 0xc8a8ff },
        { key: "document", label: "Documents", fallback: 0x7be38f },
        { key: "task", label: "Tasks", fallback: 0x6ea8ff },
        { key: "asset", label: "Assets", fallback: 0xf0b45e },
        { key: "listing", label: "Listings", fallback: 0xff9ec7 },
        { key: "payment", label: "Payments", fallback: 0xf5d84f },
        { key: "skill", label: "Skills", fallback: 0x67e8f9 },
    ];
    const TYPE_ORDER = TYPE_DEFS.map((t) => t.key);

    /* Mirrors KgEdgeWeight in KnowledgeGraphService: these four rels are
     * structural (drawn solid), everything else is a weaker association
     * (drawn dashed). Declared HERE, above the mode switch, because
     * startRadial() runs before the rest of this IIFE's `const`s initialise
     * and would otherwise hit the temporal dead zone. */
    const DIRECT_RELS = new Set([
        "belongs-to",
        "created-by",
        "assigned-to",
        "paid-through",
    ]);
    const REL_LABEL = {
        "created-by": "created by",
        "belongs-to": "belongs to",
        "referenced-in": "referenced in",
        "paid-through": "paid through",
        "assigned-to": "assigned to",
        "discussed-in": "discussed in",
        "linked-to": "linked to",
    };

    const stageStyles = getComputedStyle(stage);
    const readStageVar = (name) => {
        try {
            return (stageStyles.getPropertyValue(name) || "").trim();
        } catch (e) {
            return "";
        }
    };
    const typeLabel = (key) => {
        const def = TYPE_DEFS.find((t) => t.key === key);
        return def ? def.label : String(key || "Item");
    };
    const typeIcon = (key) => ICON[key] || ICON.project;

    const MODE = stage.getAttribute("data-kw-mode") || "world";
    if (MODE === "radial") {
        try {
            startRadial();
        } catch (err) {
            console.warn("[knowledge-world] radial render failed", err);
            showFatal(
                "The knowledge map could not be drawn. Nothing is missing from the organization, only this view failed."
            );
        }
        return;
    }

    /* ------------------------------------------------------------------ *
     * Palette, read the live theme accent, then the scoped type tokens.   *
     * ------------------------------------------------------------------ */
    const css = getComputedStyle(document.documentElement);
    const readVar = (name, fallback) => {
        const v = css.getPropertyValue(name).trim();
        return v || fallback;
    };
    const accentHex = cssColorToHex(readVar("--accent-primary", "#6fffe0"), 0x6fffe0);

    // type -> { color (0xRRGGBB), label }, colour resolved from the scoped
    // --kw-c-<type> token so the palette has exactly one definition.
    const TYPES = { you: { color: accentHex, label: "You" } };
    for (const def of TYPE_DEFS) {
        TYPES[def.key] = {
            color: cssColorToHex(readStageVar("--kw-c-" + def.key), def.fallback),
            label: def.label,
        };
    }
    const REL = {
        "created-by": { color: 0x9ab9ff, label: "created by" },
        "belongs-to": { color: 0x6fe0d0, label: "belongs to" },
        "referenced-in": { color: 0x4ade9d, label: "referenced in" },
        "paid-through": { color: 0xf5c451, label: "paid through" },
        "assigned-to": { color: 0xb595ff, label: "assigned to" },
        "discussed-in": { color: 0x7ecbff, label: "discussed in" },
        "linked-to": { color: 0x8fa0b8, label: "linked to" },
    };
    const typeColor = (t) => (TYPES[t] ? TYPES[t].color : 0x8fa0b8);
    const relInfo = (r) => REL[r] || { color: 0x8fa0b8, label: r || "linked" };

    /* ------------------------------------------------------------------ *
     * DOM handles                                                         *
     * ------------------------------------------------------------------ */
    const canvas = stage.querySelector("[data-kw-canvas]");
    const labelLayer = stage.querySelector("[data-kw-labels]");
    const loadingEl = stage.querySelector("[data-kw-loading]");
    const fallbackEl = stage.querySelector("[data-kw-fallback]");
    const panelEl = stage.querySelector("[data-kw-panel]");
    const searchEl = stage.querySelector("[data-kw-search]");
    const timeEl = stage.querySelector("[data-kw-time]");
    const timeLabelEl = stage.querySelector("[data-kw-time-label]");
    const playBtn = stage.querySelector("[data-kw-play]");
    const resetBtn = stage.querySelector("[data-kw-reset]");
    const rotateBtn = stage.querySelector("[data-kw-rotate]");
    const hudCountEl = stage.querySelector("[data-kw-count]");
    const filterBtns = Array.from(stage.querySelectorAll("[data-kw-filter]"));

    /* ------------------------------------------------------------------ *
     * Feature detection, bail to the SSR fallback if 3D can't fly.       *
     * ------------------------------------------------------------------ */
    const realNodeCount = DATA.nodes.filter((n) => n && n.type !== "you").length;
    if (!supportsWebGL() || !canvas || realNodeCount === 0) {
        if (loadingEl) loadingEl.hidden = true;
        stage.classList.add("kw--flat");
        return; // SSR fallback stays visible (no WebGL, or nothing to map yet)
    }

    // Filter/time state
    const disabledTypes = new Set();
    let timeCut = Infinity; // show nodes created on/before this epoch ms
    let searchTerm = "";
    let selectedId = null;
    let hoverId = null;

    const tMin = DATA.timeline && DATA.timeline.min ? Date.parse(DATA.timeline.min) : null;
    const tMax = DATA.timeline && DATA.timeline.max ? Date.parse(DATA.timeline.max) : null;

    main().catch((err) => {
        console.warn("[knowledge-world] 3D pipeline unavailable", err);
        if (loadingEl) loadingEl.hidden = true;
        stage.classList.add("kw--flat");
    });

    async function main() {
        if (loadingEl) loadingEl.hidden = false; // reveal spinner while three.js loads
        const THREE_VERSION = "0.165.0";
        const THREE_BASE = `https://esm.sh/three@${THREE_VERSION}`;
        const [THREE, controlsMod] = await Promise.all([
            import(THREE_BASE),
            import(`${THREE_BASE}/examples/jsm/controls/OrbitControls`),
        ]);
        const OrbitControls = controlsMod.OrbitControls;

        // Success, hide fallback, reveal canvas
        if (fallbackEl) fallbackEl.hidden = true;
        stage.classList.add("kw--live");

        /* ---- Build the working node/edge model ------------------------ */
        const nodeById = new Map();
        const nodes = DATA.nodes.map((n) => {
            const node = {
                ...n,
                createdMs: n.createdAt ? Date.parse(n.createdAt) : null,
                updatedMs: n.updatedAt ? Date.parse(n.updatedAt) : null,
                // position + velocity for the force sim
                x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
                neighbors: [],
                visible: true,
            };
            nodeById.set(node.id, node);
            return node;
        });
        const edges = [];
        for (const e of DATA.edges || []) {
            const a = nodeById.get(e.source);
            const b = nodeById.get(e.target);
            if (!a || !b) continue;
            const edge = { a, b, rel: e.rel, visible: true };
            edges.push(edge);
            a.neighbors.push({ node: b, rel: e.rel, dir: "out" });
            b.neighbors.push({ node: a, rel: e.rel, dir: "in" });
        }

        // Cluster centroids scattered on a sphere so workspaces separate
        const clusterIds = Array.from(new Set(nodes.map((n) => n.cluster || n.type)));
        const clusterCenter = new Map();
        clusterIds.forEach((cid, i) => {
            const seed = hashStr(cid);
            const phi = Math.acos(1 - 2 * ((i + 0.5) / clusterIds.length));
            const theta = (i * 2.399963) + (seed % 100) / 100; // golden angle + jitter
            const R = clusterIds.length > 1 ? 64 : 0;
            clusterCenter.set(cid, {
                x: R * Math.sin(phi) * Math.cos(theta),
                y: R * Math.cos(phi) * 0.7,
                z: R * Math.sin(phi) * Math.sin(theta),
            });
        });

        // Seed positions near cluster centers (deterministic per id)
        for (const n of nodes) {
            const c = clusterCenter.get(n.cluster || n.type) || { x: 0, y: 0, z: 0 };
            const s = hashStr(n.id);
            const jitter = n.type === "you" ? 0 : 14;
            n.x = c.x + (rand(s) - 0.5) * jitter;
            n.y = c.y + (rand(s + 1) - 0.5) * jitter;
            n.z = c.z + (rand(s + 2) - 0.5) * jitter;
            if (n.type === "you") { n.x = 0; n.y = 0; n.z = 0; n.pinned = true; }
        }

        runForce(nodes, edges, clusterCenter, 260);

        /* ---- Scene ---------------------------------------------------- */
        const scene = new THREE.Scene();
        scene.fog = new THREE.FogExp2(0x05070d, 0.0075);

        const camera = new THREE.PerspectiveCamera(
            52, sizeOf().w / sizeOf().h, 0.1, 4000
        );
        camera.position.set(0, 18, 128);

        const renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: devicePixelRatio < 2,
            alpha: true,
            powerPreference: "high-performance",
        });
        renderer.setPixelRatio(Math.min(devicePixelRatio, 1.9));
        renderer.setSize(sizeOf().w, sizeOf().h, false);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.08;

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.rotateSpeed = 0.62;
        controls.zoomSpeed = 0.9;
        controls.panSpeed = 0.6;
        controls.minDistance = 8;
        controls.maxDistance = 620;
        controls.autoRotate = !reduceMotion;
        controls.autoRotateSpeed = 0.32;

        // Ambient starfield backdrop
        scene.add(makeStarfield(THREE));

        // Soft light so the small core spheres read as dimensional
        const ambient = new THREE.AmbientLight(0x8fb6c8, 0.9);
        scene.add(ambient);
        const key = new THREE.PointLight(accentHex, 1.1, 0, 1.6);
        key.position.set(60, 80, 60);
        scene.add(key);

        /* ---- Glow sprite textures (one per color, cached) ------------- */
        const glowCache = new Map();
        const glowTexture = (colorHex) => {
            if (glowCache.has(colorHex)) return glowCache.get(colorHex);
            const size = 128;
            const cv = document.createElement("canvas");
            cv.width = cv.height = size;
            const ctx = cv.getContext("2d");
            const c = "#" + colorHex.toString(16).padStart(6, "0");
            const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
            g.addColorStop(0, hexToRgba(c, 1));
            g.addColorStop(0.18, hexToRgba(c, 0.9));
            g.addColorStop(0.45, hexToRgba(c, 0.32));
            g.addColorStop(1, hexToRgba(c, 0));
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, size, size);
            const tex = new THREE.CanvasTexture(cv);
            tex.colorSpace = THREE.SRGBColorSpace;
            glowCache.set(colorHex, tex);
            return tex;
        };

        /* ---- Node meshes: glow sprite + crisp core ------------------- */
        const nodeGroup = new THREE.Group();
        const coreGeo = new THREE.SphereGeometry(1, 18, 18);
        for (const n of nodes) {
            const color = typeColor(n.type);
            const radius = nodeRadius(n);

            const glow = new THREE.Sprite(new THREE.SpriteMaterial({
                map: glowTexture(color),
                color: 0xffffff,
                transparent: true,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                opacity: 0.95,
            }));
            const glowScale = radius * (n.type === "you" ? 7.5 : 6.2);
            glow.scale.set(glowScale, glowScale, 1);

            const core = new THREE.Mesh(coreGeo, new THREE.MeshStandardMaterial({
                color,
                emissive: color,
                emissiveIntensity: 1.35,
                roughness: 0.35,
                metalness: 0.1,
            }));
            core.scale.setScalar(radius);

            const g = new THREE.Group();
            g.add(glow);
            g.add(core);
            g.position.set(n.x, n.y, n.z);
            g.userData.node = n;
            n.obj = g;
            n.glow = glow;
            n.core = core;
            n.baseGlow = glowScale;
            n.baseCore = radius;
            n.color = color;
            nodeGroup.add(g);
        }
        scene.add(nodeGroup);

        /* ---- Edges: a single additive line-segment cloud -------------- */
        const positions = new Float32Array(edges.length * 6);
        const colors = new Float32Array(edges.length * 6);
        edges.forEach((e, i) => {
            const info = relInfo(e.rel);
            const cr = ((info.color >> 16) & 255) / 255;
            const cg = ((info.color >> 8) & 255) / 255;
            const cb = (info.color & 255) / 255;
            for (let k = 0; k < 2; k++) {
                colors[i * 6 + k * 3] = cr;
                colors[i * 6 + k * 3 + 1] = cg;
                colors[i * 6 + k * 3 + 2] = cb;
            }
            e.i = i;
        });
        const edgeGeo = new THREE.BufferGeometry();
        edgeGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        edgeGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
        const edgeLines = new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: 0.34,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
        }));
        edgeLines.frustumCulled = false;
        scene.add(edgeLines);
        const syncEdges = () => {
            edges.forEach((e) => {
                const i = e.i;
                positions[i * 6] = e.a.x; positions[i * 6 + 1] = e.a.y; positions[i * 6 + 2] = e.a.z;
                positions[i * 6 + 3] = e.b.x; positions[i * 6 + 4] = e.b.y; positions[i * 6 + 5] = e.b.z;
            });
            edgeGeo.attributes.position.needsUpdate = true;
        };
        syncEdges();

        /* ---- Raycasting ---------------------------------------------- */
        const raycaster = new THREE.Raycaster();
        const pointer = new THREE.Vector2();
        const cores = nodes.map((n) => n.core);
        let pointerInside = false;

        const pickAt = (clientX, clientY) => {
            const rect = renderer.domElement.getBoundingClientRect();
            pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
            pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
            raycaster.setFromCamera(pointer, camera);
            raycaster.params.Points = { threshold: 2 };
            const hits = raycaster.intersectObjects(cores, false);
            for (const h of hits) {
                const n = h.object.parent.userData.node;
                if (n && n.visible) return n;
            }
            return null;
        };

        renderer.domElement.addEventListener("pointermove", (ev) => {
            pointerInside = true;
            const n = pickAt(ev.clientX, ev.clientY);
            const id = n ? n.id : null;
            if (id !== hoverId) {
                hoverId = id;
                renderer.domElement.style.cursor = id ? "pointer" : "grab";
            }
        });
        renderer.domElement.addEventListener("pointerleave", () => {
            pointerInside = false; hoverId = null;
        });

        let downPos = null;
        renderer.domElement.addEventListener("pointerdown", (ev) => {
            downPos = { x: ev.clientX, y: ev.clientY };
        });
        renderer.domElement.addEventListener("pointerup", (ev) => {
            if (!downPos) return;
            const moved = Math.hypot(ev.clientX - downPos.x, ev.clientY - downPos.y);
            downPos = null;
            if (moved > 6) return; // drag, not a click
            const n = pickAt(ev.clientX, ev.clientY);
            if (n) selectNode(n.id, true);
            else clearSelection();
        });

        /* ---- Camera fly-to ------------------------------------------- */
        let tween = null;
        const flyTo = (target, distance) => {
            const from = camera.position.clone();
            const fromTarget = controls.target.clone();
            const dir = from.clone().sub(fromTarget).normalize();
            const toTarget = new THREE.Vector3(target.x, target.y, target.z);
            const toPos = toTarget.clone().add(dir.multiplyScalar(distance));
            tween = { from, fromTarget, toPos, toTarget, t: 0, dur: reduceMotion ? 1 : 0.9 };
        };

        const fitAll = () => {
            const box = new THREE.Box3();
            const v = new THREE.Vector3();
            let any = false;
            for (const n of nodes) {
                if (!n.visible) continue;
                any = true;
                box.expandByPoint(v.set(n.x, n.y, n.z));
            }
            if (!any) return;
            const center = box.getCenter(new THREE.Vector3());
            const radius = box.getSize(new THREE.Vector3()).length() / 2 || 60;
            flyTo(center, Math.max(70, radius * 1.7));
        };

        /* ---- Selection + highlight ----------------------------------- */
        function neighborIds(node) {
            const s = new Set([node.id]);
            node.neighbors.forEach((nb) => s.add(nb.node.id));
            return s;
        }

        function selectNode(id, fly) {
            selectedId = id;
            const n = nodeById.get(id);
            if (!n) return;
            controls.autoRotate = false;
            if (rotateBtn) rotateBtn.setAttribute("aria-pressed", "false");
            if (fly) flyTo(n, Math.max(26, nodeRadius(n) * 10));
            renderPanel(n);
            stage.classList.add("kw--has-selection");
        }
        function clearSelection() {
            selectedId = null;
            hidePanel();
            stage.classList.remove("kw--has-selection");
        }

        /* ---- Info panel ---------------------------------------------- */
        function renderPanel(n) {
            const t = TYPES[n.type] || { label: n.type, color: 0x8fa0b8 };
            const chip = (label, color) =>
                `<span class="kw-chip" style="--c:#${(color).toString(16).padStart(6, "0")}">${esc(label)}</span>`;
            const related = n.neighbors
                .slice()
                .sort((x, y) => (nodeRadius(y.node) - nodeRadius(x.node)))
                .map((nb) => {
                    const rt = TYPES[nb.node.type] || { color: 0x8fa0b8 };
                    const rl = relInfo(nb.rel).label;
                    return `<button class="kw-rel" data-kw-goto="${esc(nb.node.id)}">
                        <span class="kw-rel__dot" style="--c:#${rt.color.toString(16).padStart(6, "0")}"></span>
                        <span class="kw-rel__body">
                            <span class="kw-rel__name">${esc(nb.node.label)}</span>
                            <span class="kw-rel__rel">${esc(rl)} - ${esc((TYPES[nb.node.type] || {}).label || nb.node.type)}</span>
                        </span>
                    </button>`;
                }).join("");

            const metaRows = Object.entries(n.meta || {})
                .filter(([, v]) => v != null && v !== "")
                .map(([k, v]) => `<div class="kw-field"><dt>${esc(k)}</dt><dd>${esc(String(v))}</dd></div>`)
                .join("");

            const dateRow = (label, ms) =>
                ms ? `<div class="kw-field"><dt>${label}</dt><dd>${esc(fmtDate(ms))}</dd></div>` : "";

            panelEl.innerHTML = `
                <button class="kw-panel__close" data-kw-panel-close aria-label="Close">✕</button>
                <div class="kw-panel__head">
                    ${chip(t.label, t.color)}
                    <h2>${esc(n.label)}</h2>
                    <p class="kw-panel__source">${esc(n.source || t.label)}</p>
                </div>
                ${n.summary ? `<p class="kw-panel__summary">${esc(n.summary)}</p>` : ""}
                <dl class="kw-fields">
                    ${dateRow("Created", n.createdMs)}
                    ${dateRow("Last updated", n.updatedMs)}
                    ${metaRows}
                </dl>
                ${related ? `<div class="kw-panel__rel">
                    <span class="kw-panel__label">Related - ${n.neighbors.length}</span>
                    <div class="kw-rels u-stack-6">${related}</div>
                </div>` : `<p class="kw-panel__empty">No linked items yet.</p>`}
                <div class="kw-panel__actions">
                    ${n.href ? `<a class="kw-btn kw-btn--primary" href="${esc(n.href)}">Open source</a>` : ""}
                    <button class="kw-btn" data-kw-trace>Trace connections</button>
                    <button class="kw-btn" data-kw-export>Export</button>
                </div>`;
            panelEl.hidden = false;
            panelEl.scrollTop = 0;

            panelEl.querySelectorAll("[data-kw-goto]").forEach((b) =>
                b.addEventListener("click", () => selectNode(b.getAttribute("data-kw-goto"), true)));
            const closeB = panelEl.querySelector("[data-kw-panel-close]");
            if (closeB) closeB.addEventListener("click", clearSelection);
            const traceB = panelEl.querySelector("[data-kw-trace]");
            if (traceB) traceB.addEventListener("click", () => traceConnections(n));
            const expB = panelEl.querySelector("[data-kw-export]");
            if (expB) expB.addEventListener("click", () => exportNode(n));
        }
        function hidePanel() {
            if (panelEl) panelEl.hidden = true;
        }

        function traceConnections(n) {
            const ids = neighborIds(n);
            const box = new THREE.Box3();
            const v = new THREE.Vector3();
            ids.forEach((id) => {
                const m = nodeById.get(id);
                if (m) box.expandByPoint(v.set(m.x, m.y, m.z));
            });
            const center = box.getCenter(new THREE.Vector3());
            const radius = box.getSize(new THREE.Vector3()).length() / 2 || 30;
            flyTo(center, Math.max(30, radius * 2.1));
        }
        function exportNode(n) {
            const payload = {
                node: stripNode(n),
                related: n.neighbors.map((nb) => ({ rel: nb.rel, ...stripNode(nb.node) })),
                exportedAt: new Date().toISOString(),
            };
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = `knowledge-${slug(n.label)}.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        }

        /* ---- Filters / time / search visibility ---------------------- */
        function applyVisibility() {
            let shown = 0;
            for (const n of nodes) {
                const typeOk = !disabledTypes.has(n.type) || n.type === "you";
                const timeOk = n.createdMs == null || n.createdMs <= timeCut || n.type === "you";
                const searchOk = !searchTerm ||
                    n.type === "you" ||
                    n.label.toLowerCase().includes(searchTerm) ||
                    (n.summary || "").toLowerCase().includes(searchTerm);
                n.visible = typeOk && timeOk && searchOk;
                if (n.visible && n.type !== "you") shown++;
            }
            for (const n of nodes) {
                n.obj.visible = n.visible;
            }
            for (const e of edges) {
                e.visible = e.a.visible && e.b.visible;
            }
            // collapse hidden edges to zero-length (cheap)
            edges.forEach((e) => {
                const i = e.i;
                if (e.visible) {
                    positions[i * 6] = e.a.x; positions[i * 6 + 1] = e.a.y; positions[i * 6 + 2] = e.a.z;
                    positions[i * 6 + 3] = e.b.x; positions[i * 6 + 4] = e.b.y; positions[i * 6 + 5] = e.b.z;
                } else {
                    for (let k = 0; k < 6; k++) positions[i * 6 + k] = 0;
                }
            });
            edgeGeo.attributes.position.needsUpdate = true;
            if (hudCountEl) hudCountEl.textContent = String(shown);
        }

        filterBtns.forEach((btn) => {
            btn.addEventListener("click", () => {
                const type = btn.getAttribute("data-kw-filter");
                if (disabledTypes.has(type)) {
                    disabledTypes.delete(type);
                    btn.setAttribute("aria-pressed", "true");
                    btn.classList.remove("is-off");
                } else {
                    disabledTypes.add(type);
                    btn.setAttribute("aria-pressed", "false");
                    btn.classList.add("is-off");
                }
                applyVisibility();
            });
        });

        if (searchEl) {
            searchEl.addEventListener("input", () => {
                searchTerm = searchEl.value.trim().toLowerCase();
                applyVisibility();
            });
        }

        /* ---- Timeline ------------------------------------------------ */
        let playing = false;
        let playRAF = null;
        if (timeEl && tMin && tMax && tMax > tMin) {
            timeEl.min = "0";
            timeEl.max = "1000";
            timeEl.value = "1000";
            timeCut = tMax;
            const setFromSlider = () => {
                const frac = Number(timeEl.value) / 1000;
                timeCut = tMin + (tMax - tMin) * frac;
                if (timeLabelEl) {
                    timeLabelEl.textContent = frac >= 1 ? "Now" : fmtDate(timeCut);
                }
                applyVisibility();
            };
            timeEl.addEventListener("input", () => {
                stopPlay();
                setFromSlider();
            });
            setFromSlider();
            if (playBtn) {
                playBtn.addEventListener("click", () => {
                    if (playing) { stopPlay(); return; }
                    playing = true;
                    playBtn.setAttribute("aria-pressed", "true");
                    playBtn.classList.add("is-playing");
                    if (Number(timeEl.value) >= 1000) timeEl.value = "0";
                    const step = () => {
                        if (!playing) return;
                        let v = Number(timeEl.value) + 4;
                        if (v >= 1000) { v = 1000; }
                        timeEl.value = String(v);
                        setFromSlider();
                        if (v >= 1000) { stopPlay(); return; }
                        playRAF = requestAnimationFrame(step);
                    };
                    step();
                });
            }
        } else if (timeEl) {
            timeEl.disabled = true;
            if (timeLabelEl) timeLabelEl.textContent = "—";
        }
        function stopPlay() {
            playing = false;
            if (playRAF) cancelAnimationFrame(playRAF);
            if (playBtn) {
                playBtn.setAttribute("aria-pressed", "false");
                playBtn.classList.remove("is-playing");
            }
        }

        /* ---- View controls ------------------------------------------- */
        if (resetBtn) resetBtn.addEventListener("click", () => { clearSelection(); fitAll(); });
        if (rotateBtn) {
            rotateBtn.setAttribute("aria-pressed", String(controls.autoRotate));
            rotateBtn.addEventListener("click", () => {
                controls.autoRotate = !controls.autoRotate;
                rotateBtn.setAttribute("aria-pressed", String(controls.autoRotate));
            });
        }

        // Keyboard: Esc clears selection
        window.addEventListener("keydown", (ev) => {
            if (ev.key === "Escape") clearSelection();
        });

        /* ---- Labels overlay (project 3D -> 2D) ----------------------- */
        const labelPool = [];
        const ensureLabels = (count) => {
            while (labelPool.length < count) {
                const el = document.createElement("div");
                el.className = "kw-label";
                labelLayer.appendChild(el);
                labelPool.push(el);
            }
        };
        const projV = new THREE.Vector3();

        function updateLabels() {
            // Show labels for: selected + its neighbors, hovered, and the
            // biggest nodes; hide the rest to keep the galaxy legible.
            const showSet = new Set();
            if (selectedId) {
                const sel = nodeById.get(selectedId);
                if (sel) { showSet.add(sel.id); sel.neighbors.forEach((nb) => showSet.add(nb.node.id)); }
            }
            if (hoverId) showSet.add(hoverId);
            // always-on for prominent nodes when nothing selected
            if (!selectedId) {
                nodes.filter((n) => n.visible && (n.type === "you" || nodeRadius(n) >= 1.9))
                    .forEach((n) => showSet.add(n.id));
            }
            const toShow = nodes.filter((n) => n.visible && showSet.has(n.id));
            ensureLabels(toShow.length);
            const rect = renderer.domElement.getBoundingClientRect();
            let li = 0;
            for (const n of toShow) {
                projV.set(n.x, n.y, n.z).project(camera);
                const el = labelPool[li++];
                if (projV.z > 1) { el.style.display = "none"; continue; }
                const sx = (projV.x * 0.5 + 0.5) * rect.width;
                const sy = (-projV.y * 0.5 + 0.5) * rect.height;
                el.style.display = "block";
                el.style.transform = `translate(-50%, -50%) translate(${sx}px, ${sy}px)`;
                el.textContent = n.label.length > 26 ? n.label.slice(0, 25) + "…" : n.label;
                el.className = "kw-label" +
                    (n.id === selectedId ? " is-selected" : "") +
                    (n.id === hoverId ? " is-hover" : "") +
                    (n.type === "you" ? " is-you" : "");
                el.style.setProperty("--c", "#" + typeColor(n.type).toString(16).padStart(6, "0"));
            }
            for (; li < labelPool.length; li++) labelPool[li].style.display = "none";
        }

        /* ---- Resize -------------------------------------------------- */
        function sizeOfNow() { return sizeOf(); }
        const onResize = () => {
            const { w, h } = sizeOfNow();
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h, false);
        };
        const ro = new ResizeObserver(onResize);
        ro.observe(stage);
        onResize();

        /* ---- Render loop --------------------------------------------- */
        if (loadingEl) loadingEl.hidden = true;
        applyVisibility();
        // frame the whole galaxy on entry
        fitAll();

        let last = performance.now();
        function frame(now) {
            const dt = Math.min((now - last) / 1000, 0.05);
            last = now;

            // camera tween
            if (tween) {
                tween.t += dt / tween.dur;
                const k = tween.t >= 1 ? 1 : easeInOut(tween.t);
                camera.position.lerpVectors(tween.from, tween.toPos, k);
                controls.target.lerpVectors(tween.fromTarget, tween.toTarget, k);
                if (tween.t >= 1) tween = null;
            }

            // hover / selection emphasis on node scale + glow
            const selSet = selectedId ? neighborIds(nodeById.get(selectedId)) : null;
            for (const n of nodes) {
                if (!n.visible) continue;
                const emphasized = n.id === hoverId || n.id === selectedId;
                const dimmed = selSet && !selSet.has(n.id);
                const targetCore = n.baseCore * (emphasized ? 1.55 : 1);
                const targetGlowOp = dimmed ? 0.16 : (emphasized ? 1 : 0.9);
                n.core.scale.setScalar(lerp(n.core.scale.x, targetCore, 0.2));
                n.glow.material.opacity = lerp(n.glow.material.opacity, targetGlowOp, 0.2);
                const gs = n.baseGlow * (emphasized ? 1.4 : 1);
                n.glow.scale.set(
                    lerp(n.glow.scale.x, gs, 0.2),
                    lerp(n.glow.scale.y, gs, 0.2), 1
                );
                // subtle breathing so the galaxy feels alive
                if (!reduceMotion && !emphasized) {
                    const b = 1 + Math.sin(now * 0.001 + n.baseCore * 3) * 0.05;
                    n.core.material.emissiveIntensity = 1.1 * b + 0.4;
                }
            }
            edgeLines.material.opacity = selSet ? 0.5 : 0.32;

            controls.update();
            updateLabels();
            renderer.render(scene, camera);
            requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
    }

    /* ================= Helpers (module scope) ===================== */

    function sizeOf() {
        const r = stage.getBoundingClientRect();
        return { w: Math.max(320, r.width), h: Math.max(320, r.height) };
    }

    function nodeRadius(n) {
        if (n.type === "you") return 3.0;
        const base = 0.9 + Math.min(1.9, (n.size || 1) * 0.5);
        return base;
    }

    // Simple 3D force-directed layout (repulsion + springs + cluster gravity).
    function runForce(nodes, edges, clusterCenter, iterations) {
        const n = nodes.length;
        const REPULSE = 300;
        const SPRING = 0.02;
        const SPRING_LEN = 20;
        const CLUSTER_PULL = 0.015;
        const CENTER_PULL = 0.004;
        const MAX_STEP = 6;
        let alpha = 1;
        for (let it = 0; it < iterations; it++) {
            alpha *= 0.99;
            // repulsion (O(n^2), fine for typical graph sizes)
            for (let i = 0; i < n; i++) {
                const a = nodes[i];
                if (a.pinned) continue;
                for (let j = i + 1; j < n; j++) {
                    const b = nodes[j];
                    let dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
                    let d2 = dx * dx + dy * dy + dz * dz + 0.01;
                    const d = Math.sqrt(d2);
                    const f = (REPULSE / d2) * alpha;
                    const fx = (dx / d) * f, fy = (dy / d) * f, fz = (dz / d) * f;
                    a.vx += fx; a.vy += fy; a.vz += fz;
                    if (!b.pinned) { b.vx -= fx; b.vy -= fy; b.vz -= fz; }
                }
            }
            // springs
            for (const e of edges) {
                const a = e.a, b = e.b;
                let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
                const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 0.01;
                const f = (d - SPRING_LEN) * SPRING * alpha;
                const fx = (dx / d) * f, fy = (dy / d) * f, fz = (dz / d) * f;
                if (!a.pinned) { a.vx += fx; a.vy += fy; a.vz += fz; }
                if (!b.pinned) { b.vx -= fx; b.vy -= fy; b.vz -= fz; }
            }
            // cluster gravity + centering
            for (const a of nodes) {
                if (a.pinned) continue;
                const c = clusterCenter.get(a.cluster || a.type);
                if (c) {
                    a.vx += (c.x - a.x) * CLUSTER_PULL * alpha;
                    a.vy += (c.y - a.y) * CLUSTER_PULL * alpha;
                    a.vz += (c.z - a.z) * CLUSTER_PULL * alpha;
                }
                a.vx += (0 - a.x) * CENTER_PULL * alpha;
                a.vy += (0 - a.y) * CENTER_PULL * alpha;
                a.vz += (0 - a.z) * CENTER_PULL * alpha;
            }
            // integrate with damping + clamp
            for (const a of nodes) {
                if (a.pinned) { a.vx = a.vy = a.vz = 0; continue; }
                a.vx *= 0.82; a.vy *= 0.82; a.vz *= 0.82;
                a.x += clamp(a.vx, -MAX_STEP, MAX_STEP);
                a.y += clamp(a.vy, -MAX_STEP, MAX_STEP);
                a.z += clamp(a.vz, -MAX_STEP, MAX_STEP);
            }
        }
    }

    function makeStarfield(THREE) {
        const count = 900;
        const geo = new THREE.BufferGeometry();
        const pos = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            // shell of faint stars around the scene
            const r = 300 + Math.random() * 900;
            const th = Math.random() * Math.PI * 2;
            const ph = Math.acos(2 * Math.random() - 1);
            pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
            pos[i * 3 + 1] = r * Math.cos(ph);
            pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
        }
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        return new THREE.Points(geo, new THREE.PointsMaterial({
            color: 0x9fdcff,
            size: 1.6,
            transparent: true,
            opacity: 0.5,
            sizeAttenuation: false,
            depthWrite: false,
        }));
    }

    function stripNode(n) {
        return {
            id: n.id, type: n.type, label: n.label, source: n.source,
            summary: n.summary, createdAt: n.createdAt || null,
            updatedAt: n.updatedAt || null, href: n.href || null, meta: n.meta || {},
        };
    }

    function supportsWebGL() {
        try {
            const c = document.createElement("canvas");
            return !!(window.WebGLRenderingContext &&
                (c.getContext("webgl") || c.getContext("experimental-webgl")));
        } catch (e) { return false; }
    }

    function hashStr(s) {
        let h = 2166136261;
        s = String(s);
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return (h >>> 0);
    }
    function rand(seed) {
        // deterministic [0,1) from an integer seed
        let x = Math.sin(seed * 12.9898) * 43758.5453;
        return x - Math.floor(x);
    }
    function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
    function lerp(a, b, t) { return a + (b - a) * t; }
    function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

    function cssColorToHex(str, fallback) {
        if (!str) return fallback;
        str = str.trim();
        let m = str.match(/^#([0-9a-f]{6})$/i);
        if (m) return parseInt(m[1], 16);
        m = str.match(/^#([0-9a-f]{3})$/i);
        if (m) return parseInt(m[1].replace(/(.)/g, "$1$1"), 16);
        m = str.match(/rgba?\(([^)]+)\)/i);
        if (m) {
            const p = m[1].split(",").map((s) => parseFloat(s));
            return ((p[0] & 255) << 16) | ((p[1] & 255) << 8) | (p[2] & 255);
        }
        return fallback;
    }
    function hexToRgba(hex, a) {
        const m = hex.replace("#", "");
        const r = parseInt(m.slice(0, 2), 16);
        const g = parseInt(m.slice(2, 4), 16);
        const b = parseInt(m.slice(4, 6), 16);
        return `rgba(${r},${g},${b},${a})`;
    }
    function fmtDate(ms) {
        try {
            return new Date(ms).toLocaleDateString("en-US", {
                day: "numeric", month: "short", year: "numeric",
            });
        } catch (e) { return ""; }
    }
    function slug(s) {
        return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "node";
    }
    function esc(s) {
        return String(s)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
    }

    /* ================================================================== *
     * RADIAL TYPED-HUB GRAPH                                             *
     *                                                                    *
     * Plain SVG. Hub in the centre, one node per entity TYPE around it,  *
     * the type's real records on an outer arc when you open it. Solid    *
     * strokes are direct relations, dashed are related ones, so the two  *
     * never depend on colour. Every count is the length of a real array. *
     * ================================================================== */

    function startRadial() {
        const svgEl = stage.querySelector("[data-kw-graph]");
        const detailEl = stage.querySelector("[data-kw-detail]");
        const stateEl = stage.querySelector("[data-kw-state]");
        const countEl = stage.querySelector("[data-kw-count]");
        const searchEl = stage.querySelector("[data-kw-search]");
        const typeSelEl = stage.querySelector("[data-kw-type]");
        const filtersBtn = stage.querySelector("[data-kw-filters]");
        const filtersPop = stage.querySelector("[data-kw-filter-pop]");
        const filterCountEl = stage.querySelector("[data-kw-filter-count]");
        const relToggle = stage.querySelector("[data-kw-show-related]");
        const resetBtn = stage.querySelector("[data-kw-filter-reset]");
        const refreshBtn = stage.querySelector("[data-kw-refresh]");
        const fitBtn = stage.querySelector("[data-kw-fit]");
        const fallbackEl = stage.querySelector("[data-kw-fallback]");
        if (!svgEl || !detailEl) return;

        /* ---- model ---------------------------------------------------- */
        const all = DATA.nodes.filter((n) => n && typeof n.id === "string");
        const rootNode = all.find((n) => n.type === "you") || null;
        const entities = all.filter((n) => n.type !== "you");
        const hub = Object.assign(
            {
                id: rootNode ? rootNode.id : "hub",
                label: (rootNode && rootNode.label) || "Hub",
                handle: null,
                chip: "",
                avatarUrl: (rootNode && rootNode.avatarUrl) || null,
                since: null,
                sinceLabel: "",
                href: (rootNode && rootNode.href) || null,
                hrefLabel: "Open",
                summary: (rootNode && rootNode.summary) || "",
            },
            DATA.hub || {}
        );

        const byId = new Map(all.map((n) => [n.id, n]));
        const nbrs = new Map();
        const pushNbr = (id, rec) => {
            const list = nbrs.get(id) || [];
            list.push(rec);
            nbrs.set(id, list);
        };
        for (const e of DATA.edges || []) {
            const a = byId.get(e.source);
            const b = byId.get(e.target);
            if (!a || !b) continue;
            pushNbr(a.id, { node: b, rel: e.rel });
            pushNbr(b.id, { node: a, rel: e.rel });
        }
        const weightOf = (rel) => (DIRECT_RELS.has(rel) ? "direct" : "related");
        // How an entity hangs off the graph: solid when it has any structural
        // edge, dashed when everything it has is a soft association.
        const entityWeight = (n) =>
            (nbrs.get(n.id) || []).some((r) => weightOf(r.rel) === "direct")
                ? "direct"
                : "related";

        const stamp = (n) => {
            const t = Date.parse(n.updatedAt || n.createdAt || "");
            return Number.isFinite(t) ? t : 0;
        };
        const byType = new Map();
        for (const n of entities) {
            if (!byType.has(n.type)) byType.set(n.type, []);
            byType.get(n.type).push(n);
        }
        for (const list of byType.values()) {
            list.sort((a, b) => stamp(b) - stamp(a) || (b.size || 0) - (a.size || 0));
        }
        // Order: the registry order first, then anything the payload knows
        // about that the registry does not (so a new server-side type still
        // renders rather than vanishing).
        const presentTypes = TYPE_ORDER.filter((t) => (byType.get(t) || []).length)
            .concat(
                Array.from(byType.keys()).filter((t) => TYPE_ORDER.indexOf(t) === -1)
            );

        /* ---- state ---------------------------------------------------- */
        const hidden = new Set();
        let showRelated = true;
        let focusType = "";
        let query = "";
        let expanded = null;
        let selected = { kind: "hub", id: hub.id };
        let view = null;
        let baseView = null;

        const matches = (n) =>
            !query ||
            String(n.label || "").toLowerCase().includes(query) ||
            String(n.summary || "").toLowerCase().includes(query) ||
            typeLabel(n.type).toLowerCase().includes(query);

        const itemsOf = (t) => (byType.get(t) || []).filter(matches);
        const activeTypes = () =>
            presentTypes.filter(
                (t) =>
                    !hidden.has(t) &&
                    (!focusType || focusType === t) &&
                    itemsOf(t).length > 0
            );

        /* ---- geometry -------------------------------------------------- */
        const HUB_R = 44;
        const TYPE_R = 27;
        const ENT_R = 13;
        // Bounded on purpose: past this the arc stops being readable, so the
        // rest is stated as a "+N more" marker that links to the full list
        // rather than crushed into unreadable overlapping labels.
        const MAX_OPEN = 8;
        const MAX_PER_TYPE_IN_SEARCH = 4;

        function layout() {
            const types = activeTypes();
            const n = types.length;
            const R1 = n <= 4 ? 205 : n <= 6 ? 230 : 262;
            const R2 = R1 + 150;
            const slice = (Math.PI * 2) / Math.max(1, n);
            const placedTypes = types.map((key, i) => {
                const a = -Math.PI / 2 + i * slice;
                return {
                    key,
                    a,
                    x: Math.cos(a) * R1,
                    y: Math.sin(a) * R1,
                    items: itemsOf(key),
                    total: (byType.get(key) || []).length,
                };
            });

            const placedEnts = [];
            for (const tp of placedTypes) {
                let list = [];
                if (query) list = tp.items.slice(0, MAX_PER_TYPE_IN_SEARCH);
                else if (expanded === tp.key) list = tp.items.slice(0, MAX_OPEN);
                if (!list.length) continue;
                const overflow = tp.items.length - list.length;
                const slots = list.length + (overflow > 0 ? 1 : 0);
                // Only one group is ever open outside search, so it may take a
                // generous arc. In search every visible type fans out at once,
                // so each stays inside its own slice.
                const span = query
                    ? Math.min(slice * 0.9, Math.max(0, slots - 1) * 0.22)
                    : Math.min(1.55, Math.max(0, slots - 1) * 0.24);
                const start = tp.a - span / 2;
                const step = slots > 1 ? span / (slots - 1) : 0;
                // Alternating radius: neighbouring labels sit on two rings, so
                // they stop colliding without shrinking the type down.
                const ringAt = (k) => R2 + (k % 2 ? 48 : 0);
                list.forEach((node, k) => {
                    const a = start + k * step;
                    const r = ringAt(k);
                    placedEnts.push({
                        node,
                        parent: tp,
                        x: Math.cos(a) * r,
                        y: Math.sin(a) * r,
                    });
                });
                if (overflow > 0) {
                    const k = slots - 1;
                    const a = start + k * step;
                    const r = ringAt(k);
                    placedEnts.push({
                        more: overflow,
                        parent: tp,
                        x: Math.cos(a) * r,
                        y: Math.sin(a) * r,
                    });
                }
            }
            return { types: placedTypes, ents: placedEnts };
        }

        function boundsOf(model) {
            let minX = -HUB_R - 40;
            let maxX = HUB_R + 40;
            let minY = -HUB_R - 30;
            let maxY = HUB_R + 108; // hub label + chip sit below the disc
            const grow = (x, y, padX, padTop, padBottom) => {
                minX = Math.min(minX, x - padX);
                maxX = Math.max(maxX, x + padX);
                minY = Math.min(minY, y - padTop);
                maxY = Math.max(maxY, y + padBottom);
            };
            for (const t of model.types) grow(t.x, t.y, 78, TYPE_R + 14, TYPE_R + 62);
            for (const e of model.ents) grow(e.x, e.y, 72, ENT_R + 12, ENT_R + 30);
            const w = Math.max(maxX - minX, 700);
            const h = Math.max(maxY - minY, 460);
            const cx = (minX + maxX) / 2;
            const cy = (minY + maxY) / 2;
            return { x: cx - w / 2, y: cy - h / 2, w, h };
        }

        /* ---- svg painting ---------------------------------------------- */
        const trunc = (s, n) => {
            s = String(s == null ? "" : s);
            return s.length > n ? s.slice(0, n - 1) + "…" : s;
        };
        const tokenFor = (type) =>
            TYPE_ORDER.indexOf(type) === -1
                ? "var(--kw-c-fallback)"
                : "var(--kw-c-" + type + ")";
        const iconGroup = (type, size) => {
            const k = size / 24;
            return (
                '<g class="kw-n__icon" transform="translate(' +
                (-size / 2).toFixed(2) +
                "," +
                (-size / 2).toFixed(2) +
                ") scale(" +
                k.toFixed(4) +
                ')">' +
                typeIcon(type) +
                "</g>"
            );
        };
        // Stop a connector short of both discs so it never pokes through.
        const link = (x1, y1, r1, x2, y2, r2, weight, token) => {
            const dx = x2 - x1;
            const dy = y2 - y1;
            const d = Math.hypot(dx, dy) || 1;
            const ux = dx / d;
            const uy = dy / d;
            return (
                '<line class="kw-edge kw-edge--' +
                weight +
                '" style="--c:' +
                token +
                '" x1="' +
                (x1 + ux * r1).toFixed(2) +
                '" y1="' +
                (y1 + uy * r1).toFixed(2) +
                '" x2="' +
                (x2 - ux * r2).toFixed(2) +
                '" y2="' +
                (y2 - uy * r2).toFixed(2) +
                '" />'
            );
        };

        function paint() {
            const model = layout();
            const edges = [];
            const marks = [];

            // hub → type (always a direct, structural relation)
            for (const t of model.types) {
                edges.push(
                    link(0, 0, HUB_R, t.x, t.y, TYPE_R + 3, "direct", tokenFor(t.key))
                );
            }
            // type → record, weighted by that record's real strongest relation
            const shownEnts = new Map();
            const hiddenEnts = new Set();
            for (const e of model.ents) {
                // The overflow marker is an aggregate, not a relationship, so
                // it stays solid: dashed means "related" in the legend and must
                // not be borrowed for anything else.
                const w = e.node ? entityWeight(e.node) : "direct";
                // Hiding related links must also hide the records they attach,
                // or the disc stays on the canvas with nothing joining it to its
                // type and reads as a rendering bug. The mark loop honours this.
                if (w === "related" && !showRelated) {
                    hiddenEnts.add(e);
                    continue;
                }
                edges.push(
                    link(
                        e.parent.x,
                        e.parent.y,
                        TYPE_R + 3,
                        e.x,
                        e.y,
                        ENT_R + 3,
                        w,
                        tokenFor(e.parent.key)
                    )
                );
                if (e.node) shownEnts.set(e.node.id, e);
            }
            // real record ↔ record links, only when both ends are on screen
            if (shownEnts.size > 1) {
                const seen = new Set();
                for (const raw of DATA.edges || []) {
                    const a = shownEnts.get(raw.source);
                    const b = shownEnts.get(raw.target);
                    if (!a || !b) continue;
                    const w = weightOf(raw.rel);
                    if (w === "related" && !showRelated) continue;
                    const key = raw.source + "|" + raw.target;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    edges.push(
                        link(a.x, a.y, ENT_R + 2, b.x, b.y, ENT_R + 2, w, "var(--kw-c-fallback)")
                    );
                }
            }

            // The hub mark is only drawn when it actually anchors something.
            // A single dot floating on an empty canvas is exactly what made
            // this surface read as a bug; the empty state speaks instead, and
            // the hub's own identity stays fully readable in the detail panel.
            const initial = (String(hub.label || "?").trim()[0] || "?").toUpperCase();
            if (!entities.length) {
                svgEl.innerHTML = "";
                baseView = { x: -350, y: -230, w: 700, h: 460 };
                view = Object.assign({}, baseView);
                applyView();
                if (countEl) countEl.textContent = "0";
                if (stateEl) {
                    stateEl.hidden = false;
                    stateEl.setAttribute("data-kw-state-kind", "empty");
                }
                return;
            }
            const chip = trunc(hub.chip || "", 18);
            const chipW = chip ? Math.max(46, chip.length * 7.4 + 20) : 0;
            marks.push(
                '<g class="kw-n kw-n--hub' +
                    (selected.kind === "hub" ? " is-selected" : "") +
                    '" data-kw-node="hub" tabindex="0" role="button" aria-label="' +
                    esc(hub.label + (chip ? ", " + chip : "")) +
                    '">' +
                    '<circle class="kw-n__focus" r="' + (HUB_R + 12) + '"/>' +
                    '<circle class="kw-n__ring" r="' + (HUB_R + 7) + '"/>' +
                    '<circle class="kw-n__disc" r="' + HUB_R + '"/>' +
                    '<text class="kw-n__initial" y="13">' + esc(initial) + "</text>" +
                    '<text class="kw-n__label kw-n__label--hub" y="' + (HUB_R + 30) + '">' +
                    esc(trunc(hub.label, 26)) +
                    "</text>" +
                    (chip
                        ? '<g transform="translate(0,' + (HUB_R + 42) + ')">' +
                          '<rect class="kw-n__chipbg" x="' + (-chipW / 2).toFixed(1) +
                          '" y="0" width="' + chipW.toFixed(1) +
                          '" height="21" rx="10"/>' +
                          '<text class="kw-n__chip" y="15">' + esc(chip) + "</text></g>"
                        : "") +
                    "</g>"
            );

            // type marks
            for (const t of model.types) {
                const isOpen = expanded === t.key;
                const shown = t.items.length;
                const countText = query && shown !== t.total ? shown + "/" + t.total : String(t.total);
                marks.push(
                    '<g class="kw-n kw-n--type' +
                        (isOpen ? " is-open" : "") +
                        (selected.kind === "type" && selected.id === t.key ? " is-selected" : "") +
                        '" data-kw-node="type:' + esc(t.key) +
                        '" style="--c:' + tokenFor(t.key) +
                        '" transform="translate(' + t.x.toFixed(2) + "," + t.y.toFixed(2) +
                        ')" tabindex="0" role="button" aria-expanded="' + (isOpen ? "true" : "false") +
                        '" aria-label="' + esc(typeLabel(t.key) + ", " + countText + " items") + '">' +
                        '<circle class="kw-n__focus" r="' + (TYPE_R + 11) + '"/>' +
                        '<circle class="kw-n__halo" r="' + (TYPE_R + 5) + '"/>' +
                        '<circle class="kw-n__disc" r="' + TYPE_R + '"/>' +
                        iconGroup(t.key, 24) +
                        '<text class="kw-n__label" y="' + (TYPE_R + 20) + '">' +
                        esc(trunc(typeLabel(t.key), 18)) + "</text>" +
                        '<text class="kw-n__count" y="' + (TYPE_R + 38) + '">' +
                        esc(countText) + "</text>" +
                        "</g>"
                );
            }

            // record marks
            for (const e of model.ents) {
                // Its connector was suppressed by the "related" toggle; drawing
                // the disc anyway would leave it floating unattached.
                if (hiddenEnts.has(e)) continue;
                if (e.more) {
                    marks.push(
                        '<g class="kw-n kw-n--more" data-kw-node="more:' + esc(e.parent.key) +
                            '" style="--c:' + tokenFor(e.parent.key) +
                            '" transform="translate(' + e.x.toFixed(2) + "," + e.y.toFixed(2) +
                            ')" tabindex="0" role="button" aria-label="' +
                            esc(e.more + " more " + typeLabel(e.parent.key).toLowerCase()) + '">' +
                            '<circle class="kw-n__focus" r="' + (ENT_R + 9) + '"/>' +
                            '<circle class="kw-n__disc" r="' + ENT_R + '"/>' +
                            '<text class="kw-n__more" y="4">+' + e.more + "</text>" +
                            '<text class="kw-n__label" y="' + (ENT_R + 18) + '">more</text>' +
                            "</g>"
                    );
                    continue;
                }
                const n = e.node;
                marks.push(
                    '<g class="kw-n kw-n--entity' +
                        (selected.kind === "node" && selected.id === n.id ? " is-selected" : "") +
                        '" data-kw-node="node:' + esc(n.id) +
                        '" style="--c:' + tokenFor(n.type) +
                        '" transform="translate(' + e.x.toFixed(2) + "," + e.y.toFixed(2) +
                        ')" tabindex="0" role="button" aria-label="' +
                        esc(n.label + ", " + typeLabel(n.type)) + '">' +
                        '<circle class="kw-n__focus" r="' + (ENT_R + 9) + '"/>' +
                        '<circle class="kw-n__disc" r="' + ENT_R + '"/>' +
                        iconGroup(n.type, 14) +
                        '<text class="kw-n__label" y="' + (ENT_R + 18) + '">' +
                        esc(trunc(n.label, 17)) + "</text>" +
                        "</g>"
                );
            }

            svgEl.innerHTML =
                '<g class="kw-scene" data-kw-scene>' +
                '<g class="kw-edges">' + edges.join("") + "</g>" +
                '<g class="kw-marks">' + marks.join("") + "</g>" +
                "</g>";

            baseView = boundsOf(model);
            if (!view) view = Object.assign({}, baseView);
            applyView();

            const visible = activeTypes().reduce((sum, t) => sum + itemsOf(t).length, 0);
            if (countEl) countEl.textContent = String(visible);

            // Empty is a designed state, never a blank canvas with one dot.
            if (stateEl) {
                if (!entities.length) {
                    stateEl.hidden = false;
                    stateEl.setAttribute("data-kw-state-kind", "empty");
                } else if (!visible) {
                    stateEl.hidden = false;
                    stateEl.setAttribute("data-kw-state-kind", "nomatch");
                } else {
                    stateEl.hidden = true;
                }
            }
            stage.classList.toggle("kw--no-results", entities.length > 0 && !visible);
        }

        function applyView() {
            if (!view) return;
            svgEl.setAttribute(
                "viewBox",
                view.x.toFixed(2) + " " + view.y.toFixed(2) + " " +
                    view.w.toFixed(2) + " " + view.h.toFixed(2)
            );
        }

        /* ---- detail panel ---------------------------------------------- */
        const singular = (s) =>
            /s$/i.test(s) ? s.slice(0, -1).toLowerCase() : s.toLowerCase();
        const dateOf = (iso) => {
            const t = Date.parse(iso || "");
            return Number.isFinite(t) ? fmtDate(t) : "";
        };
        const avatarMark = (label, url, token) => {
            const initial = (String(label || "?").trim()[0] || "?").toUpperCase();
            return (
                '<span class="kw-avatar" style="--c:' + (token || "var(--kw-c-fallback)") + '">' +
                (url ? '<img alt="" data-kw-avatar src="' + esc(url) + '" />' : "") +
                '<span class="kw-avatar__initial">' + esc(initial) + "</span></span>"
            );
        };
        const tagMark = (type) =>
            '<span class="kw-tag" style="--c:' + tokenFor(type) + '">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
            'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            typeIcon(type) + "</svg>" + esc(typeLabel(type)) + "</span>";
        const statGrid = (rows) =>
            rows.length
                ? '<dl class="kw-stats">' +
                  rows
                      .map(
                          (r) =>
                              '<div class="kw-stat' + (r.muted ? " is-empty" : "") +
                              '" style="--c:' + (r.token || "var(--kw-c-fallback)") + '">' +
                              "<dt>" + esc(r.k) + "</dt><dd>" + esc(r.v) + "</dd></div>"
                      )
                      .join("") +
                  "</dl>"
                : "";
        const connList = (rows, emptyCopy) =>
            rows.length
                ? '<ul class="kw-conns">' +
                  rows
                      .map(
                          (r) =>
                              "<li>" +
                              (r.id
                                  ? '<button type="button" class="kw-conn" data-kw-goto="' + esc(r.id) + '">'
                                  : '<span class="kw-conn kw-conn--static">') +
                              '<span class="kw-conn__dot" style="--c:' + (r.token || "var(--kw-c-fallback)") + '"></span>' +
                              '<span class="kw-conn__body"><span class="kw-conn__name">' + esc(r.name) +
                              '</span><span class="kw-conn__role">' + esc(r.role) + "</span></span>" +
                              (r.id ? "</button>" : "</span>") +
                              "</li>"
                      )
                      .join("") +
                  "</ul>"
                : '<p class="kw-empty-line">' + esc(emptyCopy) + "</p>";
        const block = (label, body) =>
            '<section class="kw-detail__block u-stack-8"><h3 class="kw-detail__label">' +
            esc(label) + "</h3>" + body + "</section>";

        function paintDetail() {
            let html = "";
            if (selected.kind === "type") html = detailForType(selected.id);
            else if (selected.kind === "node") html = detailForNode(byId.get(selected.id));
            if (!html) {
                selected = { kind: "hub", id: hub.id };
                html = detailForHub();
            }
            detailEl.innerHTML = html;
            detailEl.scrollTop = 0;
            const img = detailEl.querySelector("[data-kw-avatar]");
            if (img) {
                img.addEventListener("error", () => {
                    img.remove();
                });
            }
        }

        /* A group-level "open" link is only honest when every record in the
           group points at the SAME page, i.e. the node href is a section page.
           Documents carry a per-document href, so scavenging the first one sent
           "Open documents" and "+N more" into one arbitrary document. When the
           hrefs disagree we return null and the caller opens the group in the
           map instead, which is always correct. */
        function groupHref(list) {
            const hrefs = list.map((n) => n.href).filter(Boolean);
            if (!hrefs.length || hrefs.length !== list.length) return null;
            for (let i = 1; i < hrefs.length; i++) {
                if (hrefs[i] !== hrefs[0]) return null;
            }
            return hrefs[0];
        }

        /* TYPE_DEFS is the union of every type BOTH graph modes know about, so
           iterating it here printed tiles for types this particular graph can
           never contain (an org graph showed a permanent "Organizations 0" and
           "Payments 0"). The server already renders one filter toggle per type
           it can actually produce, that list is the truth for this page. */
        function statTypes() {
            const toggles = stage.querySelectorAll("[data-kw-toggle]");
            const keys = [];
            for (const el of toggles) {
                const k = el.getAttribute("data-kw-toggle");
                if (k && keys.indexOf(k) === -1) keys.push(k);
            }
            if (keys.length) return keys;
            // No server list (world mode): fall back to types actually present.
            return TYPE_ORDER.filter((t) => (byType.get(t) || []).length);
        }

        function detailForHub() {
            const since = dateOf(hub.since);
            const counts = statTypes().map((t) => ({
                k: typeLabel(t),
                v: String((byType.get(t) || []).length),
                token: tokenFor(t),
                muted: (byType.get(t) || []).length === 0,
            }));
            const people = (byType.get("person") || []).slice(0, 5).map((p) => ({
                id: p.id,
                name: p.label,
                role: [p.meta && p.meta.Role, p.meta && p.meta.Title]
                    .filter(Boolean)
                    .join(" - ") || typeLabel("person"),
                token: tokenFor("person"),
            }));
            /* No record expresses "top", so nothing here may claim a ranking.
               People are listed as collaborators under their own heading; when
               there are none we show the most recently updated records under a
               SEPARATE honest heading, rather than passing documents and assets
               off as connections behind a "no collaborators yet" message. */
            const recent = people.length
                ? []
                : entities
                      .slice()
                      .sort((a, b) => stamp(b) - stamp(a))
                      .slice(0, 5)
                      .map((n) => ({
                          id: n.id,
                          name: n.label,
                          role: typeLabel(n.type),
                          token: tokenFor(n.type),
                      }));
            return (
                '<div class="kw-detail__head">' +
                avatarMark(hub.label, hub.avatarUrl, "var(--kw-c-hub)") +
                '<div class="kw-detail__id"><h2>' + esc(hub.label) + "</h2>" +
                (hub.handle ? '<p class="kw-detail__handle">' + esc(hub.handle) + "</p>" : "") +
                (since
                    ? '<p class="kw-detail__since">' +
                      esc(hub.sinceLabel || "Since") + " " + esc(since) + "</p>"
                    : "") +
                "</div>" +
                (hub.chip ? '<span class="kw-tag kw-tag--hub">' + esc(hub.chip) + "</span>" : "") +
                "</div>" +
                (hub.summary ? '<p class="kw-detail__summary">' + esc(hub.summary) + "</p>" : "") +
                block(
                    "Overview",
                    entities.length
                        ? statGrid(counts)
                        : '<p class="kw-empty-line">Nothing is mapped yet. Counts appear here as soon as there is real work to count.</p>'
                ) +
                block(
                    "Collaborators",
                    connList(
                        people,
                        "No collaborators yet. People appear here once they join."
                    )
                ) +
                (recent.length
                    ? block("Recently updated", connList(recent, ""))
                    : "") +
                (hub.href
                    ? '<div class="kw-detail__actions"><a class="kw-btn kw-btn--primary" href="' +
                      esc(hub.href) + '">' + esc(hub.hrefLabel || "Open") + "</a></div>"
                    : "")
            );
        }

        function detailForType(type) {
            const list = byType.get(type) || [];
            if (!list.length) return "";
            const shown = itemsOf(type);
            const times = list.map(stamp).filter(Boolean);
            const rows = [
                { k: "Total", v: String(list.length), token: tokenFor(type) },
                { k: "Matching filters", v: String(shown.length), token: tokenFor(type) },
            ];
            if (times.length) {
                rows.push({ k: "Newest", v: fmtDate(Math.max.apply(null, times)), token: tokenFor(type) });
                rows.push({ k: "Oldest", v: fmtDate(Math.min.apply(null, times)), token: tokenFor(type) });
            }
            const conns = shown.slice(0, 8).map((n) => ({
                id: n.id,
                name: n.label,
                role:
                    (n.meta && (n.meta.Status || n.meta.Role || n.meta.Title)) ||
                    n.source ||
                    typeLabel(n.type),
                token: tokenFor(n.type),
            }));
            const href = groupHref(list);
            return (
                '<div class="kw-detail__head">' +
                avatarMark(typeLabel(type), null, tokenFor(type)) +
                '<div class="kw-detail__id"><h2>' + esc(typeLabel(type)) + "</h2>" +
                '<p class="kw-detail__handle">' + esc(list.length + " in this organization") + "</p>" +
                "</div>" + tagMark(type) + "</div>" +
                block("Overview", statGrid(rows)) +
                block(
                    "In this group",
                    connList(conns, "Nothing matches the current filters.")
                ) +
                '<div class="kw-detail__actions">' +
                '<button type="button" class="kw-btn" data-kw-toggle-type="' + esc(type) + '">' +
                (expanded === type ? "Collapse group" : "Show on the map") + "</button>" +
                (href
                    ? '<a class="kw-btn kw-btn--primary" href="' + esc(href) + '">Open ' +
                      esc(typeLabel(type).toLowerCase()) + "</a>"
                    : "") +
                "</div>"
            );
        }

        function detailForNode(n) {
            if (!n) return "";
            const rows = [];
            const created = dateOf(n.createdAt);
            const updated = dateOf(n.updatedAt);
            for (const k of Object.keys(n.meta || {})) {
                const v = n.meta[k];
                if (v == null || v === "") continue;
                rows.push({ k, v: String(v), token: tokenFor(n.type) });
            }
            if (created) rows.push({ k: "Created", v: created, token: tokenFor(n.type) });
            if (updated && updated !== created) {
                rows.push({ k: "Updated", v: updated, token: tokenFor(n.type) });
            }
            const conns = (nbrs.get(n.id) || [])
                .filter((r) => r.node.type !== "you")
                .slice(0, 8)
                .map((r) => ({
                    id: r.node.id,
                    name: r.node.label,
                    role:
                        (REL_LABEL[r.rel] || "linked to") + " - " + typeLabel(r.node.type),
                    token: tokenFor(r.node.type),
                }));
            return (
                '<div class="kw-detail__head">' +
                avatarMark(n.label, n.avatarUrl, tokenFor(n.type)) +
                '<div class="kw-detail__id"><h2>' + esc(n.label) + "</h2>" +
                (n.source ? '<p class="kw-detail__handle">' + esc(n.source) + "</p>" : "") +
                (updated || created
                    ? '<p class="kw-detail__since">Last updated ' + esc(updated || created) + "</p>"
                    : "") +
                "</div>" + tagMark(n.type) + "</div>" +
                (n.summary ? '<p class="kw-detail__summary">' + esc(n.summary) + "</p>" : "") +
                block(
                    "Overview",
                    rows.length
                        ? statGrid(rows)
                        : '<p class="kw-empty-line">This record carries no extra fields yet.</p>'
                ) +
                block(
                    "Top connections",
                    connList(conns, "Nothing else links to this yet.")
                ) +
                (n.href
                    ? '<div class="kw-detail__actions"><a class="kw-btn kw-btn--primary" href="' +
                      esc(n.href) + '">Open ' + esc(singular(typeLabel(n.type))) + "</a></div>"
                    : "")
            );
        }

        /* ---- selection ------------------------------------------------- */
        function select(kind, id) {
            selected = { kind, id };
            paint();
            paintDetail();
        }
        // A repaint replaces every mark, so keyboard focus has to be put back
        // on the node the user was standing on. Matched by attribute VALUE, not
        // a selector: VinDB ids may contain spaces and quotes.
        function refocus(token) {
            const marks = svgEl.querySelectorAll("[data-kw-node]");
            for (let i = 0; i < marks.length; i++) {
                if (marks[i].getAttribute("data-kw-node") === token) {
                    if (typeof marks[i].focus === "function") marks[i].focus();
                    return;
                }
            }
        }
        function activate(token, keepFocus) {
            const restore = () => {
                if (keepFocus) refocus(token);
            };
            if (token === "hub") {
                expanded = null;
                select("hub", hub.id);
                restore();
                return;
            }
            if (token.indexOf("type:") === 0) {
                const key = token.slice(5);
                expanded = expanded === key ? null : key;
                view = null;
                select("type", key);
                restore();
                return;
            }
            if (token.indexOf("more:") === 0) {
                const key = token.slice(5);
                // "+N more" is a real overflow marker: it opens the group's own
                // page rather than pretending the map can hold everything.
                const list = byType.get(key) || [];
                const href = groupHref(list);
                if (href) window.location.href = href;
                else select("type", key);
                return;
            }
            if (token.indexOf("node:") === 0) {
                const id = token.slice(5);
                const node = byId.get(id);
                if (!node) return;
                if (expanded !== node.type && !query) {
                    expanded = node.type;
                    view = null;
                }
                select("node", id);
                restore();
            }
        }

        /* ---- interaction ----------------------------------------------- */
        let drag = null;
        svgEl.addEventListener("pointerdown", (ev) => {
            if (ev.button !== 0 || !view) return;
            // Pointer capture retargets every later event to the <svg>, so the
            // node under the press has to be remembered here, not read on up.
            const hit = ev.target && ev.target.closest
                ? ev.target.closest("[data-kw-node]")
                : null;
            drag = {
                x: ev.clientX,
                y: ev.clientY,
                moved: 0,
                vx: view.x,
                vy: view.y,
                token: hit ? hit.getAttribute("data-kw-node") : null,
            };
            if (svgEl.setPointerCapture) {
                try {
                    svgEl.setPointerCapture(ev.pointerId);
                } catch (e) {
                    /* capture is an optimisation, never a requirement */
                }
            }
        });
        svgEl.addEventListener("pointermove", (ev) => {
            if (!drag) return;
            const rect = svgEl.getBoundingClientRect();
            const scale = view.w / Math.max(1, rect.width);
            const dx = ev.clientX - drag.x;
            const dy = ev.clientY - drag.y;
            drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
            if (drag.moved < 4) return;
            stage.classList.add("kw--panning");
            view.x = drag.vx - dx * scale;
            view.y = drag.vy - dy * scale;
            applyView();
        });
        const endDrag = () => {
            if (!drag) return;
            const moved = drag.moved;
            const token = drag.token;
            drag = null;
            stage.classList.remove("kw--panning");
            if (moved >= 4 || !token) return;
            activate(token);
        };
        svgEl.addEventListener("pointerup", endDrag);
        svgEl.addEventListener("pointercancel", () => {
            drag = null;
            stage.classList.remove("kw--panning");
        });

        svgEl.addEventListener("keydown", (ev) => {
            const hit = ev.target && ev.target.closest
                ? ev.target.closest("[data-kw-node]")
                : null;
            if (!hit) return;
            if (ev.key === "Enter" || ev.key === " " || ev.key === "Spacebar") {
                ev.preventDefault();
                activate(hit.getAttribute("data-kw-node"), true);
            }
        });

        // Zoom is deliberately modifier-gated so the page never traps scroll.
        svgEl.addEventListener(
            "wheel",
            (ev) => {
                if (!ev.ctrlKey && !ev.metaKey) return;
                ev.preventDefault();
                zoomAt(ev.deltaY > 0 ? 1.12 : 0.89, ev.clientX, ev.clientY);
            },
            { passive: false }
        );
        function zoomAt(factor, clientX, clientY) {
            const rect = svgEl.getBoundingClientRect();
            const fx = rect.width ? (clientX - rect.left) / rect.width : 0.5;
            const fy = rect.height ? (clientY - rect.top) / rect.height : 0.5;
            const minW = baseView.w * 0.35;
            const maxW = baseView.w * 3;
            const w = Math.min(maxW, Math.max(minW, view.w * factor));
            const scale = w / view.w;
            const h = view.h * scale;
            view.x += (view.w - w) * fx;
            view.y += (view.h - h) * fy;
            view.w = w;
            view.h = h;
            applyView();
        }

        stage.addEventListener("click", (ev) => {
            const goto = ev.target.closest && ev.target.closest("[data-kw-goto]");
            if (goto) {
                activate("node:" + goto.getAttribute("data-kw-goto"));
                return;
            }
            const toggle = ev.target.closest && ev.target.closest("[data-kw-toggle-type]");
            if (toggle) {
                const key = toggle.getAttribute("data-kw-toggle-type");
                expanded = expanded === key ? null : key;
                view = null;
                select("type", key);
            }
        });

        /* ---- top bar --------------------------------------------------- */
        if (searchEl) {
            let t = null;
            searchEl.addEventListener("input", () => {
                clearTimeout(t);
                t = setTimeout(() => {
                    query = searchEl.value.trim().toLowerCase();
                    view = null;
                    paint();
                }, 120);
            });
        }
        if (typeSelEl) {
            typeSelEl.addEventListener("change", () => {
                focusType = typeSelEl.value || "";
                expanded = focusType || null;
                view = null;
                if (focusType) select("type", focusType);
                else select("hub", hub.id);
            });
        }
        if (relToggle) {
            relToggle.addEventListener("change", () => {
                showRelated = !!relToggle.checked;
                paint();
            });
        }
        const syncFilterCount = () => {
            if (!filterCountEl) return;
            const n = hidden.size + (showRelated ? 0 : 1);
            filterCountEl.textContent = String(n);
            filterCountEl.hidden = n === 0;
        };
        stage.querySelectorAll("[data-kw-toggle]").forEach((box) => {
            box.addEventListener("change", () => {
                const key = box.getAttribute("data-kw-toggle");
                if (box.checked) hidden.delete(key);
                else hidden.add(key);
                if (expanded && hidden.has(expanded)) expanded = null;
                view = null;
                syncFilterCount();
                paint();
            });
        });
        if (resetBtn) {
            resetBtn.addEventListener("click", () => {
                hidden.clear();
                showRelated = true;
                focusType = "";
                query = "";
                expanded = null;
                view = null;
                if (searchEl) searchEl.value = "";
                if (typeSelEl) typeSelEl.value = "";
                if (relToggle) relToggle.checked = true;
                stage.querySelectorAll("[data-kw-toggle]").forEach((b) => {
                    if (!b.disabled) b.checked = true;
                });
                syncFilterCount();
                select("hub", hub.id);
            });
        }
        if (filtersBtn && filtersPop) {
            const closePop = () => {
                filtersPop.hidden = true;
                filtersBtn.setAttribute("aria-expanded", "false");
            };
            filtersBtn.addEventListener("click", (ev) => {
                ev.stopPropagation();
                const open = filtersPop.hidden;
                filtersPop.hidden = !open;
                filtersBtn.setAttribute("aria-expanded", open ? "true" : "false");
            });
            document.addEventListener("click", (ev) => {
                if (filtersPop.hidden) return;
                if (filtersPop.contains(ev.target) || filtersBtn.contains(ev.target)) return;
                closePop();
            });
            document.addEventListener("keydown", (ev) => {
                if (ev.key !== "Escape") return;
                if (!filtersPop.hidden) {
                    closePop();
                    filtersBtn.focus();
                }
            });
        }
        if (fitBtn) {
            fitBtn.addEventListener("click", () => {
                view = null;
                paint();
            });
        }
        if (refreshBtn) {
            // There is no live feed behind this view; the honest "refresh" is
            // to rebuild the page from the server.
            refreshBtn.addEventListener("click", () => {
                refreshBtn.setAttribute("aria-busy", "true");
                refreshBtn.disabled = true;
                window.location.reload();
            });
        }
        document.addEventListener("keydown", (ev) => {
            if (ev.key !== "Escape") return;
            if (selected.kind === "hub") return;
            const active = document.activeElement;
            if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
            expanded = null;
            view = null;
            select("hub", hub.id);
        });

        /* ---- go -------------------------------------------------------- */
        if (fallbackEl) fallbackEl.hidden = true;
        stage.classList.add("kw--live");
        syncFilterCount();
        paint();
        paintDetail();

        let ro = null;
        if (typeof ResizeObserver === "function") {
            ro = new ResizeObserver(() => applyView());
            ro.observe(svgEl);
        }
    }

    /* A last-resort visible failure: the surface must never sit there as a
       blank card pretending to be a feature. */
    function showFatal(message) {
        try {
            const host = document.querySelector("[data-kw]");
            if (!host) return;
            const el = host.querySelector("[data-kw-state]");
            if (!el) return;
            el.setAttribute("data-kw-state-kind", "error");
            const copy = el.querySelector("[data-kw-state-copy]");
            if (copy) copy.textContent = message;
            el.hidden = false;
            host.classList.add("kw--errored");
        } catch (e) {
            /* nothing else we can do */
        }
    }
})();
