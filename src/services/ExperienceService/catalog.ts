import Configuration from "@/Configuration";

export type DecorationPack = {
    id: string;
    label: string;
    description: string;
    price: number;
    accent: string;
    background: string;
    scopes: Array<"portfolio" | "marketplace">;
    requiresPremium?: boolean;
    collectionId?: string;
    rarity?: "common" | "rare" | "epic" | "legendary";
    /** Live-preview motion profile used to animate the card stage. */
    motion?: "drift" | "scan" | "pulse" | "orbit" | "prism";
    /** Special interactive preview renderer (overrides the generic motion stage). */
    preview?:
        | "terminal"
        | "arcade"
        | "galaxy"
        | "aurora"
        | "ember"
        | "fall"
        | "ocean"
        | "holo"
        | "grid"
        | "storm"
        | "synthwave";
    /**
     * Full "Design Pack" profile. When present, picking this pack does not just
     * paint a background overlay, it themes the whole page (fonts + palette),
     * unlocks a curated asset library, and can scaffold a complete starter layout.
     */
    design?: DesignPackProfile;
};

/** A reusable decorative asset the creator can drop onto the canvas. */
export type PortfolioAssetItem = {
    id: string;
    label: string;
    category: "shape" | "divider" | "badge" | "frame" | "decal";
    /** Default footprint on the canvas, in builder px. */
    w: number;
    h: number;
    /**
     * Inline SVG body (no outer <svg>). Uses `currentColor` so the accent tint
     * applies. Authored by us, resolved by id on both builder and published page,
     * so user-supplied SVG is never injected.
     */
    svg: string;
};

export type PortfolioScaffoldNode = {
    type: string;
    label?: string;
    content?: string;
    x: number;
    y: number;
    w: number;
    h: number;
    /** Asset library id when `type === "asset"`. */
    asset?: string;
    font?: string;
    color?: string;
};

export type DesignPackProfile = {
    /** Friendly one-liner shown in the Design tab. */
    headline: string;
    fonts: { heading: string; body: string };
    palette: {
        bg: string;
        surface: string;
        surfaceAlt: string;
        text: string;
        muted: string;
        accent: string;
        accent2: string;
        border: string;
    };
    /** Curated asset library ids surfaced in the Assets tab for this pack. */
    assetIds: string[];
    /** Ready-made starter layout inserted by "Insert starter layout". */
    scaffold: PortfolioScaffoldNode[];
};

export const HYPE_UNLOCK_COST = 75;
export const HYPE_MODE_NAME = "Theme Mode";
export const HYPE_WIFI_WARNING =
    "Theme Mode applies your decorations across every VinDevs surface, not just your portfolio.";

const serverPacks: DecorationPack[] = [];

if (Configuration.discordApp.servers.main) {
    serverPacks.push({
        id: "vindevs-noirline",
        label: "Noirline",
        description:
            "Ink-black panels with white tracer grids and sharp monochrome signal paths.",
        price: 32,
        accent: "#f5f5f5",
        background:
            "linear-gradient(160deg, rgba(8,8,10,0.98), rgba(4,4,6,0.98)), radial-gradient(120% 80% at 20% 10%, rgba(255,255,255,0.18), transparent 60%), repeating-linear-gradient(90deg, rgba(255,255,255,0.14) 0, rgba(255,255,255,0.14) 1px, transparent 1px, transparent 28px), repeating-linear-gradient(0deg, rgba(255,255,255,0.08) 0, rgba(255,255,255,0.08) 1px, transparent 1px, transparent 18px)",
        scopes: ["portfolio", "marketplace"],
        collectionId: "vindevs",
        rarity: "epic",
        motion: "scan",
        preview: "grid",
    });
    serverPacks.push({
        id: "vindevs-inverse",
        label: "Ivory Inverse",
        description:
            "Porcelain glow with black ink gridwork and inverted contrast stripes.",
        price: 32,
        accent: "#111111",
        background:
            "linear-gradient(160deg, rgb(244,244,246), rgb(222,222,228)), radial-gradient(120% 80% at 20% 10%, rgba(0,0,0,0.18), transparent 60%), repeating-linear-gradient(90deg, rgba(0,0,0,0.16) 0, rgba(0,0,0,0.16) 1px, transparent 1px, transparent 24px), repeating-linear-gradient(0deg, rgba(0,0,0,0.1) 0, rgba(0,0,0,0.1) 1px, transparent 1px, transparent 16px)",
        scopes: ["portfolio", "marketplace"],
        collectionId: "vindevs",
        rarity: "epic",
        motion: "drift",
        preview: "grid",
    });
}

export const DECORATION_CATALOG: DecorationPack[] = [
    {
        id: "cmd-terminal",
        label: "CMD Terminal",
        description:
            "A live phosphor terminal that boots and types itself across your page.",
        price: 24,
        accent: "#7dffb6",
        background:
            "radial-gradient(120% 90% at 20% 10%, rgba(125,255,182,0.22), transparent 60%), repeating-linear-gradient(0deg, rgba(125,255,182,0.08) 0, rgba(125,255,182,0.08) 1px, transparent 1px, transparent 7px), linear-gradient(180deg, rgba(6,10,8,0.98), rgba(4,7,6,0.98))",
        scopes: ["portfolio", "marketplace"],
        collectionId: "standard",
        rarity: "rare",
        motion: "scan",
        preview: "terminal",
    },
    {
        id: "simplistic-style",
        label: "Fall's Coming",
        description:
            "Crisp autumn air and hand-pixeled leaves drifting down across your page.",
        price: 18,
        accent: "#e8893a",
        background:
            "radial-gradient(110% 80% at 18% 0%, rgba(255,196,120,0.30), transparent 60%), radial-gradient(120% 90% at 88% 14%, rgba(214,108,52,0.28), transparent 62%), radial-gradient(120% 100% at 50% 120%, rgba(120,38,28,0.40), transparent 60%), linear-gradient(165deg, rgba(46,22,14,0.96), rgba(28,14,10,0.97))",
        scopes: ["portfolio", "marketplace"],
        collectionId: "standard",
        rarity: "common",
        motion: "drift",
        preview: "fall",
    },
    {
        id: "micro-grid",
        label: "Aurora",
        description:
            "Slow-drifting aurora ribbons in teal, violet, and rose light.",
        price: 22,
        accent: "#7df0c8",
        background:
            "radial-gradient(120% 90% at 15% 0%, rgba(125,240,200,0.34), transparent 55%), radial-gradient(120% 90% at 85% 8%, rgba(157,123,255,0.32), transparent 58%), radial-gradient(100% 80% at 50% 100%, rgba(255,150,200,0.22), transparent 60%), conic-gradient(from 200deg at 50% 40%, rgba(125,240,200,0.1), rgba(157,123,255,0.12), rgba(106,215,255,0.1), rgba(125,240,200,0.1)), linear-gradient(160deg, rgba(6,10,14,0.96), rgba(8,8,16,0.96))",
        scopes: ["portfolio", "marketplace"],
        collectionId: "standard",
        rarity: "rare",
        motion: "orbit",
        preview: "aurora",
    },
    {
        id: "galaxy-drift",
        label: "Galaxy",
        description:
            "Deep-space bloom with stardust clusters and nebula swells.",
        price: 28,
        accent: "#b595ff",
        background:
            "radial-gradient(120% 90% at 18% 12%, rgba(181,149,255,0.3), transparent 62%), radial-gradient(120% 90% at 82% 18%, rgba(120,210,255,0.24), transparent 65%), radial-gradient(2px 2px at 20% 30%, rgba(255,255,255,0.7), transparent 60%), radial-gradient(1.5px 1.5px at 60% 70%, rgba(255,255,255,0.6), transparent 60%), radial-gradient(1.5px 1.5px at 75% 40%, rgba(255,255,255,0.5), transparent 60%), linear-gradient(160deg, rgba(6,8,14,0.98), rgba(4,6,12,0.98))",
        scopes: ["portfolio", "marketplace"],
        collectionId: "standard",
        rarity: "epic",
        motion: "orbit",
        preview: "galaxy",
    },
    {
        id: "blueprint-lab",
        label: "Ember",
        description:
            "Living firelight, flames lick up from a molten core with rising sparks.",
        price: 26,
        accent: "#ff9d5c",
        background:
            "radial-gradient(120% 100% at 50% 120%, rgba(255,170,60,0.55), transparent 52%), radial-gradient(90% 80% at 22% 116%, rgba(255,96,40,0.42), transparent 55%), radial-gradient(90% 80% at 80% 118%, rgba(214,40,30,0.40), transparent 55%), radial-gradient(60% 50% at 50% 60%, rgba(255,214,140,0.16), transparent 60%), linear-gradient(165deg, rgba(24,9,6,0.98), rgba(12,5,5,0.99))",
        scopes: ["portfolio", "marketplace"],
        collectionId: "standard",
        rarity: "rare",
        motion: "pulse",
        preview: "ember",
    },
    {
        id: "deep-ocean",
        label: "Deep Ocean",
        description:
            "Sink beneath the surface, drifting caustics, sunlit godrays, and bubbles rising through the deep.",
        price: 30,
        accent: "#39d7e6",
        background:
            "radial-gradient(120% 80% at 50% -10%, rgba(120,224,255,0.34), transparent 55%), radial-gradient(120% 100% at 50% 120%, rgba(4,18,40,0.85), transparent 60%), linear-gradient(180deg, rgba(10,52,84,0.96) 0%, rgba(6,30,58,0.97) 45%, rgba(3,12,28,0.99) 100%)",
        scopes: ["portfolio", "marketplace"],
        collectionId: "standard",
        rarity: "epic",
        motion: "drift",
        preview: "ocean",
    },
    {
        id: "stormfront",
        label: "Stormfront",
        description:
            "A brooding thunderstorm, rolling cloud decks, driving rain, and lightning that lights up your whole page.",
        price: 30,
        accent: "#9fd4ff",
        background:
            "radial-gradient(130% 90% at 50% -20%, rgba(88,110,148,0.4), transparent 60%), radial-gradient(100% 70% at 20% 10%, rgba(60,76,108,0.32), transparent 62%), linear-gradient(178deg, rgba(13,17,28,0.98), rgba(7,9,16,0.99))",
        scopes: ["portfolio", "marketplace"],
        collectionId: "standard",
        rarity: "epic",
        motion: "scan",
        preview: "storm",
    },
    {
        id: "retrowave",
        label: "Retrowave",
        description:
            "Neon horizon, banded chrome sun, and an endless grid racing into the dark.",
        price: 32,
        accent: "#ff70cf",
        background:
            "radial-gradient(120% 70% at 50% 46%, rgba(255,112,207,0.26), transparent 55%), linear-gradient(180deg, rgba(30,7,40,0.97) 0%, rgba(16,4,26,0.98) 46%, rgba(10,3,20,0.99) 100%)",
        scopes: ["portfolio", "marketplace"],
        collectionId: "standard",
        rarity: "epic",
        motion: "pulse",
        preview: "synthwave",
    },
    ...serverPacks,
    {
        id: "holographic",
        label: "Holographic",
        description:
            "Prismatic sheens, iridescent panels, and glass-like refractions.",
        price: 0,
        accent: "#8ff6ff",
        background:
            "conic-gradient(from 140deg at 30% 20%, rgba(143,246,255,0.22), rgba(186,148,255,0.2), rgba(255,195,232,0.22), rgba(143,246,255,0.22)), linear-gradient(135deg, rgba(255,255,255,0.08), rgba(143,246,255,0.18)), radial-gradient(80% 60% at 80% 20%, rgba(186,148,255,0.2), transparent 70%)",
        scopes: ["portfolio", "marketplace"],
        requiresPremium: true,
        collectionId: "premium",
        rarity: "legendary",
        motion: "prism",
        preview: "holo",
    },
    {
        id: "arcade-glow",
        label: "Arcade",
        description:
            "A playable-looking retro arcade scene with CRT glow and neon chroma.",
        price: 0,
        accent: "#ff8de8",
        background:
            "radial-gradient(120% 90% at 20% 12%, rgba(255,141,232,0.26), transparent 60%), radial-gradient(120% 80% at 82% 18%, rgba(116,214,255,0.2), transparent 62%), linear-gradient(160deg, rgba(12,8,18,0.98), rgba(10,6,16,0.98))",
        scopes: ["portfolio", "marketplace"],
        requiresPremium: true,
        collectionId: "premium",
        rarity: "epic",
        motion: "pulse",
        preview: "arcade",
    },
];

/* ------------------------------------------------------------------ *
 *  Design Pack asset library
 *  Authored, id-addressable decorative assets. Resolved on both the
 *  builder and the published page, so raw user SVG is never injected.
 * ------------------------------------------------------------------ */
export const PORTFOLIO_ASSET_LIBRARY: PortfolioAssetItem[] = [
    {
        id: "shape-blob",
        label: "Blob",
        category: "shape",
        w: 220,
        h: 220,
        svg: '<path fill="currentColor" d="M44 8c12 0 26 4 33 15s5 27-2 39-22 19-36 18S12 78 7 65 4 35 13 24 32 8 44 8Z"/>',
    },
    {
        id: "shape-ring",
        label: "Ring",
        category: "shape",
        w: 200,
        h: 200,
        svg: '<circle cx="50" cy="50" r="38" fill="none" stroke="currentColor" stroke-width="6"/><circle cx="50" cy="50" r="22" fill="none" stroke="currentColor" stroke-width="3" opacity="0.5"/>',
    },
    {
        id: "shape-starburst",
        label: "Starburst",
        category: "shape",
        w: 200,
        h: 200,
        svg: '<path fill="currentColor" d="M50 4 60 36 92 24 70 50 92 76 60 64 50 96 40 64 8 76 30 50 8 24 40 36Z"/>',
    },
    {
        id: "shape-grid",
        label: "Dot Grid",
        category: "shape",
        w: 240,
        h: 160,
        svg:
            '<g fill="currentColor">' +
            [0, 1, 2, 3, 4]
                .map((row) =>
                    [0, 1, 2, 3, 4, 5, 6]
                        .map(
                            (col) =>
                                `<circle cx="${8 + col * 14}" cy="${8 + row * 14}" r="2.6"/>`,
                        )
                        .join(""),
                )
                .join("") +
            "</g>",
    },
    {
        id: "shape-wave",
        label: "Wave",
        category: "shape",
        w: 300,
        h: 90,
        svg: '<path fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" d="M4 45c16-30 36-30 52 0s36 30 52 0 36-30 52 0 36 30 52 0"/>',
    },
    {
        id: "shape-triangle",
        label: "Prism",
        category: "shape",
        w: 200,
        h: 200,
        svg: '<path fill="currentColor" d="M50 8 92 86H8Z" opacity="0.92"/><path fill="none" stroke="currentColor" stroke-width="3" d="M50 8 50 86M50 8 8 86M50 8 92 86" opacity="0.4"/>',
    },
    {
        id: "divider-line",
        label: "Hairline",
        category: "divider",
        w: 320,
        h: 24,
        svg: '<line x1="2" y1="50" x2="98" y2="50" stroke="currentColor" stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke"/>',
    },
    {
        id: "divider-zigzag",
        label: "Zigzag",
        category: "divider",
        w: 320,
        h: 36,
        svg: '<path fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" d="M4 36 18 8 32 36 46 8 60 36 74 8 88 36"/>',
    },
    {
        id: "divider-dashed",
        label: "Dashed",
        category: "divider",
        w: 320,
        h: 24,
        svg: '<line x1="2" y1="50" x2="98" y2="50" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-dasharray="2 8" vector-effect="non-scaling-stroke"/>',
    },
    {
        id: "badge-sparkle",
        label: "Sparkle",
        category: "badge",
        w: 120,
        h: 120,
        svg: '<path fill="currentColor" d="M50 6c4 24 16 36 40 44-24 8-36 20-40 44-4-24-16-36-40-44 24-8 36-20 40-44Z"/>',
    },
    {
        id: "badge-bolt",
        label: "Bolt",
        category: "badge",
        w: 110,
        h: 130,
        svg: '<path fill="currentColor" d="M56 6 20 58h24l-12 40 44-58H52Z"/>',
    },
    {
        id: "badge-verified",
        label: "Verified",
        category: "badge",
        w: 120,
        h: 120,
        svg: '<path fill="currentColor" d="M50 6 62 16l16-2 4 16 14 9-7 15 7 15-14 9-4 16-16-2-12 10-12-10-16 2-4-16-14-9 7-15-7-15 14-9 4-16 16 2Z"/><path fill="none" stroke="#0b0d11" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" d="M36 52l10 10 20-22"/>',
    },
    {
        id: "badge-crown",
        label: "Crown",
        category: "badge",
        w: 140,
        h: 110,
        svg: '<path fill="currentColor" d="M12 84 8 30l24 18L50 16l18 32 24-18-4 54Z"/><rect x="12" y="84" width="80" height="10" rx="3" fill="currentColor"/>',
    },
    {
        id: "frame-bracket",
        label: "Brackets",
        category: "frame",
        w: 260,
        h: 200,
        svg: '<path fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" d="M28 12H12v16M88 12h16v16M28 88H12V72M88 88h16V72"/>',
    },
    {
        id: "frame-window",
        label: "Window",
        category: "frame",
        w: 260,
        h: 200,
        svg: '<rect x="8" y="10" width="84" height="80" rx="8" fill="none" stroke="currentColor" stroke-width="5"/><line x1="8" y1="26" x2="92" y2="26" stroke="currentColor" stroke-width="4"/><circle cx="16" cy="18" r="2.4" fill="currentColor"/><circle cx="24" cy="18" r="2.4" fill="currentColor"/>',
    },
    {
        id: "decal-leaf",
        label: "Leaf",
        category: "decal",
        w: 130,
        h: 150,
        svg: '<path fill="currentColor" d="M50 8C24 24 14 52 22 84c30 6 56-12 60-46-14 6-28 8-40 4 8-14 8-24 8-34Z"/><path fill="none" stroke="#0b0d11" stroke-width="3" opacity="0.45" d="M30 78C40 56 56 42 76 36"/>',
    },
    {
        id: "decal-planet",
        label: "Planet",
        category: "decal",
        w: 160,
        h: 130,
        svg: '<circle cx="46" cy="50" r="28" fill="currentColor"/><ellipse cx="50" cy="52" rx="46" ry="13" fill="none" stroke="currentColor" stroke-width="4" opacity="0.7" transform="rotate(-18 50 52)"/>',
    },
    {
        id: "decal-flame",
        label: "Flame",
        category: "decal",
        w: 120,
        h: 150,
        svg: '<path fill="currentColor" d="M50 6c4 20-14 26-14 46a14 14 0 0 0 28 0c0-8-4-12-4-12 14 6 18 18 18 28a34 34 0 0 1-68 0C34 44 46 30 50 6Z"/>',
    },
    {
        id: "decal-bubble",
        label: "Bubbles",
        category: "decal",
        w: 130,
        h: 150,
        svg: '<g fill="none" stroke="currentColor" stroke-width="4"><circle cx="40" cy="64" r="22"/><circle cx="70" cy="34" r="13"/><circle cx="24" cy="26" r="8"/></g>',
    },
    {
        id: "decal-signal",
        label: "Signal",
        category: "decal",
        w: 130,
        h: 110,
        svg: '<g fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"><path d="M50 78a4 4 0 0 1 0-8 4 4 0 0 1 0 8Z" fill="currentColor" stroke="none"/><path d="M34 60a22 22 0 0 1 32 0"/><path d="M22 46a40 40 0 0 1 56 0"/></g>',
    },
];

export const resolvePortfolioAsset = (id: string | null | undefined) =>
    id
        ? (PORTFOLIO_ASSET_LIBRARY.find((asset) => asset.id === id) ?? null)
        : null;

const baseAssetIds = [
    "divider-line",
    "shape-ring",
    "shape-grid",
    "badge-sparkle",
];

/* ------------------------------------------------------------------ *
 *  Design Pack profiles, keyed by pack id, merged onto the catalog
 *  below so we never have to edit every pack literal by hand.
 * ------------------------------------------------------------------ */
const FONT_MONO = '"JetBrains Mono","SFMono-Regular",ui-monospace,monospace';
const FONT_SORA = '"Sora","Manrope",system-ui,sans-serif';
const FONT_MANROPE = '"Manrope","Segoe UI",system-ui,sans-serif';
const FONT_INTER = '"Inter",system-ui,sans-serif';
const FONT_SERIF = 'Georgia,"Times New Roman",serif';

const buildScaffold = (opts: {
    heroDecal: string;
    accentDecal: string;
    headline: string;
    intro: string;
}): PortfolioScaffoldNode[] => [
    {
        type: "menu",
        label: "Navigation",
        content: "Home\nWork\nAbout\nContact",
        x: 120,
        y: 40,
        w: 720,
        h: 74,
    },
    {
        type: "hero",
        label: "Hero",
        content: opts.headline,
        x: 120,
        y: 150,
        w: 720,
        h: 220,
    },
    {
        type: "asset",
        label: opts.heroDecal,
        asset: opts.heroDecal,
        x: 880,
        y: 120,
        w: 260,
        h: 260,
    },
    {
        type: "text",
        label: "About",
        content: opts.intro,
        x: 120,
        y: 400,
        w: 460,
        h: 180,
    },
    {
        type: "stats",
        label: "Proof",
        content: "48 projects\n4.9 avg rating\n3 day turnaround",
        x: 620,
        y: 400,
        w: 420,
        h: 180,
    },
    {
        type: "asset",
        label: "Divider",
        asset: "divider-line",
        x: 120,
        y: 612,
        w: 920,
        h: 28,
    },
    {
        type: "gallery",
        label: "Selected Work",
        content: "Featured media collection",
        x: 120,
        y: 670,
        w: 620,
        h: 300,
    },
    {
        type: "asset",
        label: opts.accentDecal,
        asset: opts.accentDecal,
        x: 800,
        y: 690,
        w: 220,
        h: 220,
    },
    {
        type: "quote",
        label: "Client Quote",
        content:
            "Clean communication and production-ready delivery, every time.",
        x: 120,
        y: 1010,
        w: 520,
        h: 180,
    },
    {
        type: "contact",
        label: "Work with me",
        content: "Tell clients how to reach you and what to send first.",
        x: 680,
        y: 1010,
        w: 440,
        h: 180,
    },
];

const DESIGN_PROFILES: Record<string, DesignPackProfile> = {
    "cmd-terminal": {
        headline:
            "Phosphor terminal, mono type, scanline calm, hacker-green accents.",
        fonts: { heading: FONT_MONO, body: FONT_MONO },
        palette: {
            bg: "#06100b",
            surface: "rgba(12, 26, 19, 0.92)",
            surfaceAlt: "rgba(18, 38, 28, 0.9)",
            text: "rgba(214, 255, 232, 0.92)",
            muted: "rgba(125, 255, 182, 0.55)",
            accent: "#7dffb6",
            accent2: "#3df0a0",
            border: "rgba(125, 255, 182, 0.28)",
        },
        assetIds: [
            ...baseAssetIds,
            "shape-grid",
            "badge-bolt",
            "frame-window",
            "decal-signal",
        ],
        scaffold: buildScaffold({
            heroDecal: "decal-signal",
            accentDecal: "shape-grid",
            headline: "I ship reliable systems. Fast.",
            intro: "Backend, tooling, automation. I turn messy briefs into clean, shipped builds.",
        }),
    },
    "simplistic-style": {
        headline:
            "Autumn editorial, warm serif headers, drifting leaves, cozy contrast.",
        fonts: { heading: FONT_SERIF, body: FONT_INTER },
        palette: {
            bg: "#241410",
            surface: "rgba(46, 26, 18, 0.92)",
            surfaceAlt: "rgba(62, 34, 22, 0.9)",
            text: "rgba(255, 238, 224, 0.94)",
            muted: "rgba(232, 137, 58, 0.62)",
            accent: "#e8893a",
            accent2: "#d66c34",
            border: "rgba(232, 137, 58, 0.3)",
        },
        assetIds: [
            ...baseAssetIds,
            "decal-leaf",
            "shape-blob",
            "divider-zigzag",
            "badge-crown",
        ],
        scaffold: buildScaffold({
            heroDecal: "decal-leaf",
            accentDecal: "shape-blob",
            headline: "Craft with a warm, human finish.",
            intro: "Design and storytelling for brands that want to feel real, not templated.",
        }),
    },
    "micro-grid": {
        headline:
            "Aurora glass, soft gradients, ribboned light, airy modern type.",
        fonts: { heading: FONT_SORA, body: FONT_MANROPE },
        palette: {
            bg: "#070d12",
            surface: "rgba(16, 26, 34, 0.9)",
            surfaceAlt: "rgba(22, 34, 44, 0.88)",
            text: "rgba(236, 248, 255, 0.95)",
            muted: "rgba(125, 240, 200, 0.6)",
            accent: "#7df0c8",
            accent2: "#9d7bff",
            border: "rgba(125, 240, 200, 0.26)",
        },
        assetIds: [
            ...baseAssetIds,
            "shape-wave",
            "decal-bubble",
            "shape-blob",
            "badge-sparkle",
        ],
        scaffold: buildScaffold({
            heroDecal: "shape-wave",
            accentDecal: "decal-bubble",
            headline: "Interfaces that feel like light.",
            intro: "Product design and motion for teams who care about the last 10%.",
        }),
    },
    "galaxy-drift": {
        headline:
            "Deep space, nebula violets, stardust, confident display type.",
        fonts: { heading: FONT_SORA, body: FONT_MANROPE },
        palette: {
            bg: "#070710",
            surface: "rgba(18, 16, 32, 0.9)",
            surfaceAlt: "rgba(26, 22, 44, 0.88)",
            text: "rgba(243, 238, 255, 0.95)",
            muted: "rgba(181, 149, 255, 0.6)",
            accent: "#b595ff",
            accent2: "#78d2ff",
            border: "rgba(181, 149, 255, 0.28)",
        },
        assetIds: [
            ...baseAssetIds,
            "decal-planet",
            "shape-starburst",
            "shape-ring",
            "badge-sparkle",
        ],
        scaffold: buildScaffold({
            heroDecal: "decal-planet",
            accentDecal: "shape-starburst",
            headline: "Big ideas, rendered in detail.",
            intro: "3D, worldbuilding, and visual systems with range and polish.",
        }),
    },
    "blueprint-lab": {
        headline:
            "Living ember, molten oranges, rising sparks, bold confident type.",
        fonts: { heading: FONT_SORA, body: FONT_INTER },
        palette: {
            bg: "#180906",
            surface: "rgba(40, 16, 10, 0.92)",
            surfaceAlt: "rgba(56, 22, 14, 0.9)",
            text: "rgba(255, 234, 220, 0.95)",
            muted: "rgba(255, 157, 92, 0.62)",
            accent: "#ff9d5c",
            accent2: "#ff6028",
            border: "rgba(255, 157, 92, 0.3)",
        },
        assetIds: [
            ...baseAssetIds,
            "decal-flame",
            "shape-triangle",
            "badge-bolt",
            "divider-zigzag",
        ],
        scaffold: buildScaffold({
            heroDecal: "decal-flame",
            accentDecal: "shape-triangle",
            headline: "Work that runs hot.",
            intro: "High-energy creative and dev for launches that need to land loud.",
        }),
    },
    "deep-ocean": {
        headline:
            "Beneath the surface, caustic blues, drifting calm, clean sans.",
        fonts: { heading: FONT_SORA, body: FONT_MANROPE },
        palette: {
            bg: "#03121c",
            surface: "rgba(8, 34, 52, 0.9)",
            surfaceAlt: "rgba(12, 46, 70, 0.88)",
            text: "rgba(224, 246, 255, 0.95)",
            muted: "rgba(57, 215, 230, 0.6)",
            accent: "#39d7e6",
            accent2: "#2a7fff",
            border: "rgba(57, 215, 230, 0.28)",
        },
        assetIds: [
            ...baseAssetIds,
            "decal-bubble",
            "shape-wave",
            "shape-ring",
            "frame-window",
        ],
        scaffold: buildScaffold({
            heroDecal: "decal-bubble",
            accentDecal: "shape-wave",
            headline: "Calm, deep, considered work.",
            intro: "Research-led design and engineering with a quiet, premium finish.",
        }),
    },
    stormfront: {
        headline:
            "Thunderstorm, slate skies, lightning accents, decisive type.",
        fonts: { heading: FONT_SORA, body: FONT_INTER },
        palette: {
            bg: "#0a0e18",
            surface: "rgba(16, 22, 36, 0.92)",
            surfaceAlt: "rgba(24, 32, 50, 0.9)",
            text: "rgba(233, 240, 252, 0.95)",
            muted: "rgba(159, 212, 255, 0.6)",
            accent: "#9fd4ff",
            accent2: "#5a7fb8",
            border: "rgba(159, 212, 255, 0.28)",
        },
        assetIds: [
            ...baseAssetIds,
            "badge-bolt",
            "shape-wave",
            "frame-bracket",
            "divider-dashed",
        ],
        scaffold: buildScaffold({
            heroDecal: "badge-bolt",
            accentDecal: "shape-wave",
            headline: "Work that strikes fast.",
            intro: "High-pressure delivery with calm execution, built to ship in any weather.",
        }),
    },
    retrowave: {
        headline:
            "Retrowave, neon magenta, chrome sun, arcade-night energy.",
        fonts: { heading: FONT_MONO, body: FONT_MANROPE },
        palette: {
            bg: "#120420",
            surface: "rgba(30, 10, 46, 0.92)",
            surfaceAlt: "rgba(42, 14, 62, 0.9)",
            text: "rgba(255, 240, 252, 0.96)",
            muted: "rgba(255, 112, 207, 0.62)",
            accent: "#ff70cf",
            accent2: "#57f0ff",
            border: "rgba(255, 112, 207, 0.32)",
        },
        assetIds: [
            ...baseAssetIds,
            "shape-triangle",
            "shape-starburst",
            "badge-bolt",
            "frame-bracket",
        ],
        scaffold: buildScaffold({
            heroDecal: "shape-triangle",
            accentDecal: "shape-starburst",
            headline: "Louder ideas, cleaner execution.",
            intro: "Bold visual work with retro heart and modern discipline.",
        }),
    },
    holographic: {
        headline:
            "Iridescent glass, prism sheens, refraction, premium futurist type.",
        fonts: { heading: FONT_SORA, body: FONT_MANROPE },
        palette: {
            bg: "#0a0a12",
            surface: "rgba(22, 24, 38, 0.9)",
            surfaceAlt: "rgba(30, 32, 50, 0.88)",
            text: "rgba(240, 244, 255, 0.96)",
            muted: "rgba(143, 246, 255, 0.62)",
            accent: "#8ff6ff",
            accent2: "#ba94ff",
            border: "rgba(143, 246, 255, 0.3)",
        },
        assetIds: [
            ...baseAssetIds,
            "shape-starburst",
            "frame-bracket",
            "badge-verified",
            "shape-triangle",
        ],
        scaffold: buildScaffold({
            heroDecal: "shape-starburst",
            accentDecal: "frame-bracket",
            headline: "Future-grade craft.",
            intro: "Premium product and brand work with a refined, iridescent edge.",
        }),
    },
    "arcade-glow": {
        headline: "Retro arcade, CRT neon, pixel energy, loud playful type.",
        fonts: { heading: FONT_MONO, body: FONT_MANROPE },
        palette: {
            bg: "#0c0810",
            surface: "rgba(24, 14, 32, 0.92)",
            surfaceAlt: "rgba(34, 18, 46, 0.9)",
            text: "rgba(255, 238, 252, 0.96)",
            muted: "rgba(255, 141, 232, 0.62)",
            accent: "#ff8de8",
            accent2: "#74d6ff",
            border: "rgba(255, 141, 232, 0.32)",
        },
        assetIds: [
            ...baseAssetIds,
            "badge-bolt",
            "shape-starburst",
            "shape-triangle",
            "badge-crown",
        ],
        scaffold: buildScaffold({
            heroDecal: "badge-bolt",
            accentDecal: "shape-starburst",
            headline: "Press start on something fun.",
            intro: "Playful game-adjacent design, art, and dev with maximum personality.",
        }),
    },
};

for (const pack of DECORATION_CATALOG) {
    const profile = DESIGN_PROFILES[pack.id];
    if (profile) pack.design = profile;
}
