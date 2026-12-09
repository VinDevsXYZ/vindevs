/*
 * Growth Studio (WIP), premium interactive workspace.
 *
 * A WebGL executive desk renders behind a fully interactive interface that is
 * physically embedded into the desk surface via CSS3DRenderer. A single shared
 * perspective camera drives both layers; the cinematic fly-in starts in front
 * of the desk, arcs up, and settles EXACTLY overhead, so the workspace reads
 * as a premium top-down flat-lay: a walnut slab with a gold inlay, a stitched
 * leather desk mat, warm key light with soft prop shadows, and the studio
 * interface lying on the surface like a smart desk display.
 *
 * Everything degrades gracefully: if WebGL or the module pipeline is
 * unavailable we fall back to a flat, premium glass panel so the studio is
 * always usable.
 */

const THREE_VERSION = "0.165.0";
const THREE_BASE = `https://esm.sh/three@${THREE_VERSION}`;

const experience = document.querySelector("#growth-experience");

/* The profile panel sets `will-change: transform` which makes it a containing block,
 * trapping our `position: fixed` overlay inside the small panel box. Re-parent to
 * <body> so the immersive experience fills the viewport as intended. */
if (experience && experience.parentElement !== document.body) {
    document.body.appendChild(experience);
}

const canvas = document.querySelector("#growth-desk-canvas");
const css3dMount = document.querySelector("#growth-css3d");
const screenEl = document.querySelector("#growth-screen");
const workspace = document.querySelector("#growth-workspace");

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* Wire up the non-3D interface chrome immediately so the page is interactive even
 * before (or without) the 3D layer. */
function wireInterface(controls) {
    const { setFocus, retargetHome } = controls || {};

    const focusToggle = document.querySelector("#growth-focus-toggle");
    /* Icon button: the camera-state label lives in the VinTip tooltip +
     * aria-pressed, never textContent (that would wipe the inline SVG). */
    const setFocusToggleState = (deskMode) => {
        if (!focusToggle) return;
        const label = deskMode ? "Focus interface" : "Desk view";
        focusToggle.setAttribute("aria-pressed", deskMode ? "true" : "false");
        focusToggle.setAttribute("data-vd-tip", label);
        focusToggle.setAttribute("aria-label", label);
    };
    let desk = false;
    focusToggle?.addEventListener("click", () => {
        desk = !desk;
        experience?.classList.toggle("is-desk-view", desk);
        setFocusToggleState(desk);
        setFocus?.(desk);
    });

    /* Flip to a discrete notebook page per section. */
    const pages = [...document.querySelectorAll(".nb-page")];
    function showPage(id) {
        const target = pages.find((p) => p.dataset.page === id);
        if (!target || target.classList.contains("is-active")) return;
        playPageFlip();
        pages.forEach((p) => {
            p.classList.toggle("is-active", p === target);
            p.classList.remove("is-flip-in");
        });
        target.scrollTop = 0;
        void target.offsetWidth; // restart the settle animation
        target.classList.add("is-flip-in");
    }

    document.querySelectorAll("[data-growth-view]").forEach((button) => {
        button.addEventListener("click", () => {
            document
                .querySelectorAll("[data-growth-view]")
                .forEach((item) => item.classList.toggle("is-active", item === button));
            if (desk) {
                desk = false;
                experience?.classList.remove("is-desk-view");
                setFocusToggleState(false);
                setFocus?.(false);
            }
            showPage(button.dataset.growthView);
        });
    });

    document.querySelector("#growth-refresh")?.addEventListener("click", (event) => {
        const button = event.currentTarget;
        /* Icon button: swap the VinTip label while the pulse plays instead of
         * writing textContent over the SVG. */
        const setTip = (label) => {
            button.setAttribute("data-vd-tip", label);
            button.setAttribute("aria-label", label);
        };
        button.disabled = true;
        setTip("Strategy current");
        workspace?.classList.add("is-refreshing");
        setTimeout(() => {
            button.disabled = false;
            setTip("Refresh strategy");
            workspace?.classList.remove("is-refreshing");
        }, 1400);
    });
}

/* Reveal the interface. Used by the 3D path (once the camera arrives) and the flat
 * fallback. Also lifts the black pre-roll if it hasn't lifted already. */
function arrive() {
    experience?.classList.add("is-arrived");
    experience?.classList.add("is-desk-ready");
}

/* Plays a page-turn: a hinged sheet that rotates up and over. Triggered on view
 * changes so switching sections reads like turning a page on the desk. */
let flipBusy = false;
function playPageFlip() {
    if (reduceMotion || !screenEl) return;
    if (flipBusy) return;
    flipBusy = true;
    const flip = document.createElement("div");
    flip.className = "growth-page-flip";
    screenEl.appendChild(flip);
    void flip.offsetWidth; // start from rotateX(0)
    flip.classList.add("is-flipping");
    const done = () => {
        flip.remove();
        flipBusy = false;
    };
    flip.addEventListener("animationend", done, { once: true });
    setTimeout(done, 1100); // safety net
}

/* Flat, no-3D experience: a premium glass panel. Keeps the studio fully usable when
 * WebGL or the model pipeline can't run. */
function runFlatFallback() {
    experience?.classList.add("is-flat");
    if (canvas) canvas.style.display = "none";
    wireInterface(null);
    requestAnimationFrame(() => requestAnimationFrame(arrive));
}

/* Animate a number from 0 -> target with easing. Honors prefix/suffix/decimals. */
function animateCount(el, target, { prefix = "", suffix = "", decimals = 0, duration = 1000 } = {}) {
    const format = (value) =>
        prefix +
        value.toLocaleString(undefined, {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
        }) +
        suffix;
    if (reduceMotion) {
        el.textContent = format(target);
        return;
    }
    const start = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);
    const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        el.textContent = format(target * ease(t));
        if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}

/* The Remotion-style promo reel. Auto-advances scenes, drives the story-progress
 * bars, and runs the per-scene counters. Only present for non-premium users. */
function wirePromoReel() {
    const reel = document.querySelector("[data-premium-reel]");
    if (!reel) return;

    const scenes = [...reel.querySelectorAll(".promo-scene")];
    const bars = [...reel.querySelectorAll(".growth-promo__bars i")];
    const priceEl = reel.querySelector("[data-price-to]");
    const SCENE_MS = 4200;

    if (priceEl) {
        animateCount(priceEl, parseFloat(priceEl.dataset.priceTo || "0"), {
            decimals: 2,
            duration: 1100,
        });
    }

    const runSceneCounters = (scene) => {
        scene.querySelectorAll("[data-count]").forEach((el) => {
            const raw = el.dataset.count || "0";
            animateCount(el, parseFloat(raw), {
                prefix: el.dataset.prefix || "",
                suffix: el.dataset.suffix || "",
                decimals: raw.includes(".") ? 1 : 0,
                duration: 900,
            });
        });
    };

    /* Reduced motion: scenes are shown stacked by CSS, just fill every counter. */
    if (reduceMotion || scenes.length === 0) {
        scenes.forEach(runSceneCounters);
        return;
    }

    let index = 0;
    let timer = 0;

    const show = (next) => {
        scenes.forEach((scene, i) => scene.classList.toggle("is-active", i === next));
        bars.forEach((bar, i) => {
            bar.classList.remove("is-active", "is-done");
            if (i < next) bar.classList.add("is-done");
        });
        const active = bars[next];
        if (active) {
            active.style.setProperty("--promo-dur", `${SCENE_MS}ms`);
            // Restart the fill animation from 0.
            void active.offsetWidth;
            active.classList.add("is-active");
        }
        runSceneCounters(scenes[next]);
        index = next;
    };

    const advance = () => show((index + 1) % scenes.length);

    const play = () => {
        clearInterval(timer);
        timer = setInterval(advance, SCENE_MS);
    };
    const pause = () => clearInterval(timer);

    reel.addEventListener("pointerenter", pause);
    reel.addEventListener("pointerleave", play);
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) pause();
        else play();
    });

    show(0);
    play();
}

function supportsWebGL() {
    try {
        const test = document.createElement("canvas");
        return Boolean(
            window.WebGLRenderingContext &&
                (test.getContext("webgl2") || test.getContext("webgl"))
        );
    } catch {
        return false;
    }
}

async function run() {
    if (!experience || !canvas || !css3dMount || !screenEl) return;

    // Non-premium users get the full-screen trailer (driven by wirePromoReel),
    // not the 3D desk, skip all WebGL work.
    if (experience.classList.contains("is-trailer")) return;

    /* The embedded display is a fixed-size surface; below tablet width it can't sit
     * convincingly in 3D, so we serve the flat premium panel instead. */
    if (!supportsWebGL() || innerWidth < 900 || matchMedia("(pointer: coarse)").matches) {
        runFlatFallback();
        return;
    }

    let THREE;
    let OrbitControls;
    let CSS3DRenderer;
    let CSS3DObject;
    try {
        const [core, controlsMod, css3dMod] = await Promise.all([
            import(THREE_BASE),
            import(`${THREE_BASE}/examples/jsm/controls/OrbitControls`),
            import(`${THREE_BASE}/examples/jsm/renderers/CSS3DRenderer`),
        ]);
        THREE = core;
        OrbitControls = controlsMod.OrbitControls;
        CSS3DRenderer = css3dMod.CSS3DRenderer;
        CSS3DObject = css3dMod.CSS3DObject;
    } catch (error) {
        console.warn("[growth-studio] 3D pipeline unavailable, using flat panel.", error);
        runFlatFallback();
        return;
    }

    const GOLD = 0xe8b64c;
    const DESK_TOP_Y = -0.05; // the desk surface everything rests on sits here
    const FLOOR_Y = -5.4;

    /* ---- Scene + shared camera -------------------------------------------- */
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a0806); // warm near-black studio void
    scene.fog = new THREE.FogExp2(0x0a0806, 0.016);

    const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 200);

    /* ---- WebGL renderer (desk + environment) ------------------------------ */
    const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: devicePixelRatio < 2,
        alpha: true,
        powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    renderer.setSize(innerWidth, innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.14;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    /* ---- CSS3D renderer (the embedded, interactive interface) ------------- */
    const css3d = new CSS3DRenderer();
    css3d.setSize(innerWidth, innerHeight);
    css3dMount.appendChild(css3d.domElement);

    /* ---- Lighting: warm editorial flat-lay -------------------------------- */
    const hemi = new THREE.HemisphereLight(0xf7ecd9, 0x1c130c, 0.95);
    scene.add(hemi);

    // Warm key from the upper-left. This is what draws the long, soft prop
    // shadows across the desk that sell the photographed flat-lay look.
    const key = new THREE.DirectionalLight(0xffe2b8, 2.4);
    key.position.set(-7, 12, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0003;
    key.shadow.camera.left = -11;
    key.shadow.camera.right = 11;
    key.shadow.camera.top = 9;
    key.shadow.camera.bottom = -9;
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 30;
    scene.add(key);

    // Cool fill from the opposite corner keeps shadows from going dead black.
    const fill = new THREE.DirectionalLight(0xbcc8dc, 0.45);
    fill.position.set(8, 9, -5);
    scene.add(fill);

    // Gold pool right above the display so the centrepiece glows warm. Kept high
    // and soft so it reads as ambience, not a visible lamp hotspot on the slab.
    const pool = new THREE.PointLight(GOLD, 5.5, 14, 2);
    pool.position.set(0, 3.4, 0);
    scene.add(pool);

    /* ---- Procedural material textures -------------------------------------- */
    const roundRectPath = (ctx, x, y, w, h, r) => {
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
        else ctx.rect(x, y, w, h);
    };

    /* Espresso walnut: long wandering grain, centre-lit vignette, and an inset
     * gold hairline inlay that frames the whole top-down composition. */
    function makeWoodTexture() {
        const c = document.createElement("canvas");
        c.width = 2048;
        c.height = 1024;
        const ctx = c.getContext("2d");
        const base = ctx.createLinearGradient(0, 0, 0, 1024);
        base.addColorStop(0, "#241711");
        base.addColorStop(0.5, "#2b1c13");
        base.addColorStop(1, "#221510");
        ctx.fillStyle = base;
        ctx.fillRect(0, 0, 2048, 1024);
        for (let i = 0; i < 230; i += 1) {
            const y0 = Math.random() * 1024;
            const amp = 4 + Math.random() * 14;
            const period = 300 + Math.random() * 500;
            const light = Math.random() > 0.5;
            ctx.strokeStyle = light
                ? `rgba(112, 76, 46, ${0.04 + Math.random() * 0.09})`
                : `rgba(12, 7, 4, ${0.05 + Math.random() * 0.1})`;
            ctx.lineWidth = 0.8 + Math.random() * 2.6;
            ctx.beginPath();
            for (let x = 0; x <= 2048; x += 32) {
                const y = y0 + Math.sin((x / period) * Math.PI * 2 + i) * amp;
                if (x === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
        const vin = ctx.createRadialGradient(1024, 512, 320, 1024, 512, 1180);
        vin.addColorStop(0, "rgba(0,0,0,0)");
        vin.addColorStop(1, "rgba(0,0,0,.32)");
        ctx.fillStyle = vin;
        ctx.fillRect(0, 0, 2048, 1024);
        ctx.strokeStyle = "rgba(212, 164, 84, .38)";
        ctx.lineWidth = 3;
        roundRectPath(ctx, 46, 46, 2048 - 92, 1024 - 92, 42);
        ctx.stroke();
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        return tex;
    }

    /* Near-black leather desk mat with speckled grain, an embossed inner line,
     * and a gold saddle stitch running the border. Transparent corners so the
     * rounded mat sits directly on the wood. */
    function makeLeatherTexture() {
        const c = document.createElement("canvas");
        c.width = 1024;
        c.height = 692;
        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, 1024, 692);
        ctx.save();
        roundRectPath(ctx, 6, 6, 1012, 680, 58);
        ctx.clip();
        ctx.fillStyle = "#171210";
        ctx.fillRect(0, 0, 1024, 692);
        for (let i = 0; i < 5200; i += 1) {
            const x = Math.random() * 1024;
            const y = Math.random() * 692;
            ctx.fillStyle = Math.random() > 0.5 ? "rgba(255, 235, 200, .028)" : "rgba(0, 0, 0, .05)";
            ctx.fillRect(x, y, 1.4, 1.4);
        }
        ctx.lineWidth = 2;
        ctx.strokeStyle = "rgba(0, 0, 0, .5)";
        roundRectPath(ctx, 34, 34, 956, 624, 44);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255, 255, 255, .035)";
        roundRectPath(ctx, 36, 36, 952, 620, 44);
        ctx.stroke();
        ctx.setLineDash([13, 10]);
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = "rgba(206, 160, 92, .6)";
        roundRectPath(ctx, 22, 22, 980, 648, 50);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        return tex;
    }

    /* ---- The desk: executive walnut slab ----------------------------------- */
    const desk = new THREE.Group();
    scene.add(desk);

    const wood = new THREE.MeshPhysicalMaterial({
        map: makeWoodTexture(),
        roughness: 0.42,
        metalness: 0.05,
        clearcoat: 0.45,
        clearcoatRoughness: 0.3,
    });
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(16, 0.5, 9.5), wood);
    deskTop.position.y = DESK_TOP_Y - 0.25;
    deskTop.castShadow = true;
    deskTop.receiveShadow = true;
    desk.add(deskTop);

    // Slab legs, only really seen during the fly-in.
    const legMat = new THREE.MeshStandardMaterial({ color: 0x120d09, roughness: 0.6, metalness: 0.25 });
    for (const x of [-6.6, 6.6]) {
        const legMesh = new THREE.Mesh(new THREE.BoxGeometry(0.6, 4.85, 7.6), legMat);
        legMesh.position.set(x, (FLOOR_Y + DESK_TOP_Y - 0.5) / 2, 0);
        legMesh.castShadow = true;
        desk.add(legMesh);
    }

    const floor = new THREE.Mesh(
        new THREE.CircleGeometry(60, 64),
        new THREE.MeshStandardMaterial({ color: 0x070605, roughness: 0.95, metalness: 0 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;
    floor.receiveShadow = true;
    scene.add(floor);

    /* Stitched leather mat under the display. */
    const mat = new THREE.Mesh(
        new THREE.PlaneGeometry(8.9, 6.0),
        new THREE.MeshStandardMaterial({
            map: makeLeatherTexture(),
            transparent: true,
            roughness: 0.85,
            metalness: 0,
        })
    );
    mat.rotation.x = -Math.PI / 2;
    mat.position.set(0, DESK_TOP_Y + 0.006, 0);
    mat.receiveShadow = true;
    scene.add(mat);

    /* ---- Desk props (the flat-lay set dressing) ----------------------------- */
    const props = new THREE.Group();
    scene.add(props);

    const addShadow = (mesh) => {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    };

    const ceramic = new THREE.MeshPhysicalMaterial({
        color: 0xece7de,
        roughness: 0.28,
        clearcoat: 0.7,
        clearcoatRoughness: 0.25,
    });
    const brass = new THREE.MeshStandardMaterial({ color: 0xc9a25f, metalness: 0.85, roughness: 0.28 });

    // Espresso, lower right.
    const coffee = new THREE.Group();
    coffee.position.set(5.2, 0, 2.0);
    const saucer = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.56, 0.06, 40), ceramic));
    saucer.position.y = DESK_TOP_Y + 0.03;
    const cup = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.34, 0.4, 40), ceramic));
    cup.position.y = DESK_TOP_Y + 0.26;
    const drink = new THREE.Mesh(
        new THREE.CylinderGeometry(0.35, 0.35, 0.02, 32),
        new THREE.MeshStandardMaterial({ color: 0x8a5a34, roughness: 0.4 })
    );
    drink.position.y = DESK_TOP_Y + 0.41;
    const handle = addShadow(new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.045, 12, 28), ceramic));
    handle.rotation.x = Math.PI / 2;
    handle.position.set(0.5, DESK_TOP_Y + 0.28, 0);
    coffee.add(saucer, cup, drink, handle);
    props.add(coffee);

    // Brass pen, mid right, angled toward the display.
    const pen = new THREE.Group();
    pen.position.set(4.75, DESK_TOP_Y + 0.045, -0.5);
    pen.rotation.y = -1.05;
    const penBody = addShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 1.4, 20), brass));
    penBody.rotation.z = Math.PI / 2;
    const penTip = addShadow(
        new THREE.Mesh(
            new THREE.ConeGeometry(0.034, 0.17, 20),
            new THREE.MeshStandardMaterial({ color: 0x2a2118, metalness: 0.6, roughness: 0.4 })
        )
    );
    penTip.rotation.z = -Math.PI / 2;
    penTip.position.x = 0.78;
    pen.add(penBody, penTip);
    props.add(pen);

    // Potted plant, upper left.
    const plant = new THREE.Group();
    plant.position.set(-5.35, 0, -2.3);
    const pot = addShadow(
        new THREE.Mesh(
            new THREE.CylinderGeometry(0.5, 0.4, 0.56, 36),
            new THREE.MeshStandardMaterial({ color: 0x201a15, roughness: 0.9 })
        )
    );
    pot.position.y = DESK_TOP_Y + 0.28;
    const soil = new THREE.Mesh(
        new THREE.CylinderGeometry(0.44, 0.44, 0.02, 32),
        new THREE.MeshStandardMaterial({ color: 0x14100b, roughness: 1 })
    );
    soil.position.y = DESK_TOP_Y + 0.54;
    plant.add(pot, soil);
    const leafGreens = [0x3c5a38, 0x4c7042, 0x2f4a2e];
    for (let i = 0; i < 9; i += 1) {
        const a = (i / 9) * Math.PI * 2;
        const leaf = addShadow(
            new THREE.Mesh(
                new THREE.SphereGeometry(0.35, 12, 8),
                new THREE.MeshStandardMaterial({ color: leafGreens[i % 3], roughness: 0.72 })
            )
        );
        leaf.scale.set(1, 0.22, 0.42);
        leaf.position.set(Math.cos(a) * 0.32, DESK_TOP_Y + 0.66 + (i % 3) * 0.05, Math.sin(a) * 0.32);
        leaf.rotation.y = -a;
        leaf.rotation.z = 0.28 + (i % 4) * 0.07;
        plant.add(leaf);
    }
    props.add(plant);

    // Phone, face down dark glass, lower left.
    const phone = addShadow(
        new THREE.Mesh(
            new THREE.BoxGeometry(0.78, 0.08, 1.62),
            new THREE.MeshPhysicalMaterial({
                color: 0x0c0e12,
                roughness: 0.25,
                metalness: 0.3,
                clearcoat: 1,
                clearcoatRoughness: 0.15,
            })
        )
    );
    phone.position.set(-5.15, DESK_TOP_Y + 0.045, 1.75);
    phone.rotation.y = 0.22;
    props.add(phone);

    // Two linen-bound books, upper right, with a brass title line.
    const books = new THREE.Group();
    books.position.set(5.55, 0, -2.7);
    books.rotation.y = -0.12;
    const bookOne = addShadow(
        new THREE.Mesh(
            new THREE.BoxGeometry(2.15, 0.17, 1.52),
            new THREE.MeshStandardMaterial({ color: 0x20302a, roughness: 0.65 })
        )
    );
    bookOne.position.y = DESK_TOP_Y + 0.085;
    const bookTwo = addShadow(
        new THREE.Mesh(
            new THREE.BoxGeometry(1.9, 0.15, 1.34),
            new THREE.MeshStandardMaterial({ color: 0x191510, roughness: 0.6 })
        )
    );
    bookTwo.position.y = DESK_TOP_Y + 0.245;
    bookTwo.rotation.y = 0.18;
    const title = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.006, 0.02), brass);
    title.position.set(0, DESK_TOP_Y + 0.325, -0.28);
    title.rotation.y = 0.18;
    books.add(bookOne, bookTwo, title);
    props.add(books);

    // Ivory note card, lower left near the mat.
    const card = new THREE.Mesh(
        new THREE.PlaneGeometry(1.5, 1.02),
        new THREE.MeshStandardMaterial({ color: 0xe9e1cf, roughness: 0.9 })
    );
    card.rotation.x = -Math.PI / 2;
    card.rotation.z = 0.1;
    card.position.set(-4.95, DESK_TOP_Y + 0.007, 3.0);
    card.receiveShadow = true;
    scene.add(card);

    /* ---- The interface: a smart display lying flat on the mat -------------- */
    /* The DOM is sized in pixels by CSS; we scale it into world units and lay it
     * flat (face up) on the leather mat. */
    const screenWidthPx = screenEl.offsetWidth || 1240;
    const SCREEN_WORLD_WIDTH = 7.5;
    const cssScale = SCREEN_WORLD_WIDTH / screenWidthPx;

    const NOTEBOOK = new THREE.Vector3(0, DESK_TOP_Y + 0.055, 0);
    const NOTEBOOK_TILT = -Math.PI / 2; // perfectly flat, face up

    const screenObject = new CSS3DObject(screenEl);
    screenObject.scale.setScalar(cssScale);
    screenObject.position.copy(NOTEBOOK);
    screenObject.rotation.x = NOTEBOOK_TILT;
    scene.add(screenObject);

    /* A thin dark-glass slab under the DOM display gives it physical thickness
     * (its edge peeks out beyond the DOM) and casts the grounding shadow. */
    const screenHeightPx = screenEl.offsetHeight || 832;
    const slab = addShadow(
        new THREE.Mesh(
            new THREE.BoxGeometry(screenWidthPx * cssScale + 0.34, 0.1, screenHeightPx * cssScale + 0.34),
            new THREE.MeshPhysicalMaterial({
                color: 0x0d0b09,
                roughness: 0.32,
                metalness: 0.2,
                clearcoat: 0.7,
                clearcoatRoughness: 0.2,
            })
        )
    );
    slab.position.set(NOTEBOOK.x, NOTEBOOK.y - 0.052, NOTEBOOK.z);
    scene.add(slab);

    /* ---- Camera choreography + examine controls --------------------------- */
    const SCREEN_FOCUS = NOTEBOOK.clone();
    const DESK_FOCUS = new THREE.Vector3(0, DESK_TOP_Y, 0);

    // Intro: face the desk from the front, then arc up and over, settling
    // EXACTLY overhead looking straight down at the display (tiny z offset so
    // the look-at never degenerates).
    const flyCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 2.3, 12.6),  // front, eye-level, far
        new THREE.Vector3(0, 4.6, 9.0),
        new THREE.Vector3(0, 7.0, 5.2),
        new THREE.Vector3(0, 8.9, 1.9),
        new THREE.Vector3(0, 9.3, 0.02),  // directly above, looking straight down
    ]);
    const HOME_POS = new THREE.Vector3(0, 9.3, 0.02);
    const DESK_POS = new THREE.Vector3(0, 15.6, 0.02); // higher overhead, whole desk flat-lay

    const clock = new THREE.Clock();

    /* OrbitControls let the user pick up & examine the workspace by dragging empty
     * space (the display DOM itself stays interactive). There is NO idle or mouse
     * drift, so nothing moves unless the user drags, no nausea. */
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.enablePan = false;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.8;
    controls.minDistance = 3.6;
    controls.maxDistance = 20;
    controls.minPolarAngle = 0; // straight down is home
    controls.maxPolarAngle = Math.PI / 2 - 0.28; // stay well above the desk surface
    controls.target.copy(SCREEN_FOCUS);
    controls.enabled = false; // disabled during the intro

    const currentLook = new THREE.Vector3().copy(SCREEN_FOCUS);
    let focusTween = null;

    function applyFocus(isDesk) {
        controls.enabled = false;
        focusTween = {
            fromPos: camera.position.clone(),
            toPos: (isDesk ? DESK_POS : HOME_POS).clone(),
            fromLook: controls.target.clone(),
            toLook: (isDesk ? DESK_FOCUS : SCREEN_FOCUS).clone(),
            t0: clock.getElapsedTime(),
            dur: 1.1,
        };
    }

    wireInterface({
        setFocus: applyFocus,
        retargetHome: () => applyFocus(false),
    });

    addEventListener(
        "resize",
        () => {
            camera.aspect = innerWidth / innerHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(innerWidth, innerHeight);
            css3d.setSize(innerWidth, innerHeight);
        },
        { passive: true }
    );

    /* ---- Render loop ------------------------------------------------------ */
    const introDuration = reduceMotion ? 0.001 : 3.6;
    const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    let frame = 0;
    let phase = "intro";
    let introT0 = null;

    camera.position.copy(flyCurve.getPoint(0));
    camera.lookAt(SCREEN_FOCUS);

    function tick() {
        frame = requestAnimationFrame(tick);
        const elapsed = clock.getElapsedTime();

        if (phase === "intro") {
            if (introT0 === null) introT0 = elapsed;
            const t = Math.min(1, (elapsed - introT0) / introDuration);
            camera.position.copy(flyCurve.getPoint(easeInOut(t)));
            currentLook.lerp(SCREEN_FOCUS, 0.14);
            camera.lookAt(currentLook);
            if (t >= 1) {
                phase = "live";
                arrive();
                controls.target.copy(SCREEN_FOCUS);
                controls.enabled = true;
                controls.update();
            }
        } else if (focusTween) {
            const tt = Math.min(1, (elapsed - focusTween.t0) / focusTween.dur);
            const e = easeInOut(tt);
            camera.position.lerpVectors(focusTween.fromPos, focusTween.toPos, e);
            currentLook.lerpVectors(focusTween.fromLook, focusTween.toLook, e);
            camera.lookAt(currentLook);
            if (tt >= 1) {
                controls.target.copy(focusTween.toLook);
                controls.enabled = true;
                controls.update();
                focusTween = null;
            }
        } else {
            controls.update();
        }

        renderer.render(scene, camera);
        css3d.render(scene, camera);
    }

    /* Lift the black pre-roll right away, the desk is ready synchronously. */
    experience?.classList.add("is-desk-ready");

    document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
            cancelAnimationFrame(frame);
        } else {
            clock.getDelta();
            tick();
        }
    });

    tick();
}

wirePromoReel();
run();
