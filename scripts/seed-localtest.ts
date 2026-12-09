/**
 * Local testing seed data.
 *
 * Populates the LOCAL testing VinDB (data/localhost-vindb) with realistic fake
 * data so every testing-mode profile (creator / buyer / both / staff /
 * superuser) sees a populated marketplace, asset store, portfolios and deal
 * rooms instead of empty states.
 *
 * SAFETY: only ever touches the local-only VinDB store. It forces
 * VINDB_FORCE_LOCAL_ONLY=1 and refuses to run unless the storage dir is
 * .../localhost-vindb (pass --force to override). Run with the localhost
 * server STOPPED, write-behind is disabled so mutations flush before exit;
 * a running server would fight over the same shards.
 *
 * Usage (server stopped):
 *   node scripts/run-bun.mjs scripts/seed-localtest.ts       # reset + seed
 *   node scripts/run-bun.mjs scripts/seed-localtest.ts --reset   # wipe seed rows only
 *   bun scripts/seed-localtest.ts                            # (bun directly)
 *
 * Idempotent: every seeded row has a deterministic id, so re-running wipes the
 * previous seed set (by id) and recreates it, never duplicates, never touches
 * real rows or the superuser's accumulated data.
 */

import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
);
const storageDir =
    process.env.VINDB_STORAGE_DIR?.trim() ||
    path.join(rootDir, "data", "localhost-vindb");

const force = process.argv.includes("--force");
const resetOnly = process.argv.includes("--reset");

if (path.basename(storageDir) !== "localhost-vindb" && !force) {
    console.error(
        `Refusing to seed: VINDB_STORAGE_DIR (${storageDir}) is not a .../localhost-vindb store.\n` +
            "Pass --force only if you are certain this is a throwaway local database.",
    );
    process.exit(1);
}

// Must be set BEFORE importing the prisma client so the VinDB engine binds to
// the local store and flushes synchronously on exit.
process.env.NODE_ENV = "development";
process.env.VINDB_FORCE_LOCAL_ONLY = "1";
process.env.VINDB_STORAGE_DIR = storageDir;
process.env.VINDB_BACKUP_DIR = path.join(storageDir, "backups");
process.env.VINDB_WRITE_BEHIND = "0";
process.env.PRISMA_READ_CACHE_ENABLED = "0";

const { Prisma, generateId } = await import("../src/utils/prisma");

// ---------------------------------------------------------------------------
// Fixed identities (see src/services/AuthService/localTestProfiles.ts)
// ---------------------------------------------------------------------------
const PRIMARY_GUILD_ID = process.env.LOCAL_TEST_GUILD_ID?.trim() || "990000000000000100";
const SUPERUSER_ID = process.env.LOCAL_TEST_USER_ID?.trim() || "990000000000000000";
const PROFILE = {
    creator: "990000000000000001",
    buyer: "990000000000000002",
    both: "990000000000000003",
    staff: "990000000000000004",
} as const;

// Synthetic NPC users that own most of the demo content. Ids are far outside
// any real Discord range so they never collide with a real account.
type Npc = {
    id: string;
    name: string;
    headline: string;
    tagline: string;
    bio: string;
    focus: string[];
    tools: string[];
    premium?: boolean;
};

const NPCS: Npc[] = [
    {
        id: "990000000000010001",
        name: "Nova Render",
        headline: "3D artist & environment designer",
        tagline: "Stylised worlds that load fast.",
        bio: "Environment and prop artist with 4 years shipping Roblox experiences. Low-poly, hand-painted, and PBR pipelines.",
        focus: ["Environment Art", "Props", "Optimization"],
        tools: ["Blender", "Substance Painter", "Roblox Studio"],
        premium: true,
    },
    {
        id: "990000000000010002",
        name: "ByteForge",
        headline: "Systems scripter (Luau)",
        tagline: "Datastores, combat, economies.",
        bio: "Gameplay and backend scripter. Anti-exploit conscious, profiler-driven. Built 3 tycoons and a 30k-CCU sim.",
        focus: ["Scripting", "Backend", "Anti-Exploit"],
        tools: ["Luau", "Rojo", "ProfileService"],
    },
    {
        id: "990000000000010003",
        name: "Pixel & Poppy",
        headline: "UI/UX designer",
        tagline: "Clean HUDs, satisfying menus.",
        bio: "Interface designer focused on readable, juicy UI. Figma to Studio handoff with reusable component kits.",
        focus: ["UI Design", "UX", "Motion"],
        tools: ["Figma", "Photoshop", "Roblox Studio"],
        premium: true,
    },
    {
        id: "990000000000010004",
        name: "Cascade Studios",
        headline: "Full-service game studio",
        tagline: "Concept to launch, one team.",
        bio: "Boutique studio of 6. Design, art, code and live-ops for premium Roblox titles.",
        focus: ["Full Game", "Live Ops", "Production"],
        tools: ["Roblox Studio", "Blender", "Luau"],
    },
    {
        id: "990000000000010005",
        name: "Riff Animator",
        headline: "Character & combat animator",
        tagline: "Weighty, readable motion.",
        bio: "Animation specialist for characters, weapons and NPCs. R15 and custom rigs.",
        focus: ["Animation", "Rigging", "Combat"],
        tools: ["Blender", "Moon Animator", "Roblox Studio"],
    },
    {
        id: "990000000000010006",
        name: "Lumen VFX",
        headline: "VFX & shader artist",
        tagline: "Particles, beams, weather.",
        bio: "Real-time VFX for abilities, environments and weather systems. Performance-budget aware.",
        focus: ["VFX", "Shaders", "Lighting"],
        tools: ["Roblox Studio", "After Effects"],
        premium: true,
    },
    {
        id: "990000000000010007",
        name: "Meridian Build",
        headline: "Builder & map designer",
        tagline: "Blockout to beauty pass.",
        bio: "Level and map builder. Terrain, greybox, set dressing and streaming-friendly layouts.",
        focus: ["Building", "Level Design", "Terrain"],
        tools: ["Roblox Studio", "Archimedes"],
    },
    {
        id: "990000000000010008",
        name: "Echo Audio",
        headline: "Sound designer & composer",
        tagline: "Music and SFX that fit.",
        bio: "Adaptive music and sound design for games. Original scores and cleared SFX packs.",
        focus: ["Audio", "Music", "SFX"],
        tools: ["FL Studio", "Ableton"],
    },
];

const avatar = (seed: string) =>
    `https://api.dicebear.com/9.x/bottts-neutral/png?seed=${encodeURIComponent(seed)}&size=128`;
const cover = (seed: string, w = 640, h = 360) =>
    `https://picsum.photos/seed/${encodeURIComponent(seed)}/${w}/${h}`;

// Named test-profile users get a nice identity too, so switching profiles shows
// a real-looking account instead of "Unknown User".
const PROFILE_USERS: Array<{
    id: string;
    name: string;
    headline: string;
    tagline: string;
    bio: string;
    focus: string[];
    tools: string[];
}> = [
    {
        id: PROFILE.creator,
        name: "Ava Maker",
        headline: "Independent creator",
        tagline: "Assets, portfolios and posts.",
        bio: "Testing-mode creator account. Sells assets and posts hiring listings.",
        focus: ["Assets", "Portfolio"],
        tools: ["Roblox Studio", "Blender"],
    },
    {
        id: PROFILE.both,
        name: "Riven Cross",
        headline: "Creator & buyer",
        tagline: "Both sides of the marketplace.",
        bio: "Testing-mode account that both sells and buys.",
        focus: ["Assets", "Hiring"],
        tools: ["Figma", "Luau"],
    },
    {
        id: PROFILE.buyer,
        name: "Tess Buyer",
        headline: "Studio owner, hiring",
        tagline: "Looking for talent and assets.",
        bio: "Testing-mode buyer account. Browses, bookmarks and purchases.",
        focus: ["Hiring"],
        tools: [],
    },
    {
        id: PROFILE.staff,
        name: "Sam Staff",
        headline: "VinDevs staff",
        tagline: "Moderation & review.",
        bio: "Testing-mode staff account.",
        focus: ["Staff"],
        tools: [],
    },
];

const now = Date.now();
const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000);
const daysAgo = (d: number) => new Date(now - d * 24 * 60 * 60 * 1000);
const pick = <T,>(arr: T[], i: number) => arr[i % arr.length];

// ---------------------------------------------------------------------------
// Data definitions (deterministic ids => idempotent)
// ---------------------------------------------------------------------------

const MARKET_POSTS = [
    { role: "Scripter", title: "Hiring: Luau scripter for tycoon systems", cat: "Programming", usd: "250", audience: "c2c", author: NPCS[3].id, desc: "Need a datastore-safe tycoon economy, dropper system and rebirth loop. Ongoing work for the right dev." },
    { role: "Modeler", title: "Low-poly weapon pack, 12 models", cat: "3D Modeling", usd: "180", audience: "c2c", author: NPCS[0].id, desc: "Stylised low-poly melee + ranged weapon set, textured, under 2k tris each. References provided." },
    { role: "UI Designer", title: "UI/UX pass for a cafe roleplay game", cat: "Design", usd: "150", audience: "c2c", author: NPCS[2].id, desc: "Main menu, shop and order HUD. Figma mockups then Studio implementation." },
    { role: "Animator", title: "Combat animations for R15 sword set", cat: "Animation", usd: "120", audience: "c2c", author: NPCS[4].id, desc: "Idle, 3-hit combo, block and dash. Weighty and readable." },
    { role: "Builder", title: "Medieval town map, blockout + beauty", cat: "Building", usd: "300", audience: "c2c", author: NPCS[6].id, desc: "Streaming-friendly medieval hub, ~200x200 studs, set dressed." },
    { role: "VFX Artist", title: "Ability VFX for a magic combat game", cat: "VFX", usd: "200", audience: "c2c", author: NPCS[5].id, desc: "8 elemental abilities: cast, projectile, impact. Performance-budgeted." },
    { role: "Scripter", title: "Anti-exploit + remote hardening review", cat: "Programming", usd: "175", audience: "c2c", author: NPCS[1].id, desc: "Audit remotes, add sanity checks and rate limits. One-off engagement." },
    { role: "Sound Designer", title: "Adaptive music loop + SFX pack", cat: "Audio", usd: "140", audience: "c2c", author: NPCS[7].id, desc: "2-layer adaptive track and 20 UI/gameplay SFX, cleared for commercial use." },
    { role: "Modeler", title: "Stylised food props for a restaurant sim", cat: "3D Modeling", usd: "90", audience: "c2c", author: PROFILE.creator, desc: "~25 hand-painted food and kitchen props. Sharable atlas." },
    { role: "Designer", title: "Game design doc + progression review", cat: "Design", usd: "110", audience: "c2c", author: PROFILE.both, desc: "Review our GDD and tune the progression curve + monetisation." },
    { role: "Builder", title: "Neon city racing map", cat: "Building", usd: "260", audience: "c2c", author: NPCS[6].id, desc: "Loopable night-city circuit with shortcuts and streamed props." },
    { role: "Scripter", title: "Matchmaking + party system", cat: "Programming", usd: "220", audience: "c2c", author: NPCS[1].id, desc: "Cross-server party, reserved servers and rejoin handling." },
].map((p, i) => ({
    ...p,
    post_id: `990100000000${String(100 + i).padStart(6, "0")}`,
    createdAt: hoursAgo(i * 7 + 2),
}));

const ASSETS = [
    { title: "Stylised Low-Poly Nature Pack", cat: "3D Models", type: "Model Pack", usd: 14.99, cmp: 24.99, seller: NPCS[0].id, tags: ["low-poly", "nature", "stylised"], desc: "120+ optimised trees, rocks, plants and terrain props. Hand-painted textures, shared atlas, drag-and-drop." },
    { title: "Combat Framework (Luau)", cat: "Scripts", type: "Framework", usd: 29.0, seller: NPCS[1].id, tags: ["combat", "framework", "anti-exploit"], desc: "Server-authoritative melee + ranged combat with hitreg, ragdoll and exploit checks. Documented API." },
    { title: "Clean HUD Kit", cat: "UI", type: "UI Kit", usd: 9.99, cmp: 15.0, seller: NPCS[2].id, tags: ["ui", "hud", "figma"], desc: "Modular HUD, shop and settings screens. Figma source + Studio-ready GUI." },
    { title: "R15 Movement Animation Set", cat: "Animations", type: "Animation Pack", usd: 12.5, seller: NPCS[4].id, tags: ["animation", "r15", "movement"], desc: "Run, walk, jump, climb, idle and emotes. Retargets to custom rigs." },
    { title: "Elemental VFX Volume 1", cat: "VFX", type: "VFX Pack", usd: 19.99, seller: NPCS[5].id, tags: ["vfx", "particles", "magic"], desc: "40 ability effects across fire, ice, lightning and nature. Budget-friendly emitters." },
    { title: "Modular Medieval Building Kit", cat: "3D Models", type: "Build Kit", usd: 17.0, cmp: 22.0, seller: NPCS[6].id, tags: ["build", "medieval", "modular"], desc: "Snap-together walls, roofs, doors and props to build entire towns." },
    { title: "Adaptive Music Starter", cat: "Audio", type: "Audio Pack", usd: 8.0, seller: NPCS[7].id, tags: ["music", "adaptive", "sfx"], desc: "2 adaptive tracks with stems + 30 UI/gameplay SFX. Commercial licence." },
    { title: "Datastore Save System", cat: "Scripts", type: "Module", usd: 6.5, seller: PROFILE.creator, tags: ["datastore", "save", "module"], desc: "Session-locked, retry-safe player data with autosave and migration hooks." },
    { title: "Cafe Interior Prop Pack", cat: "3D Models", type: "Model Pack", usd: 11.0, seller: PROFILE.both, tags: ["props", "cafe", "stylised"], desc: "Hand-painted furniture, food and decor for roleplay cafes." },
    { title: "Weather & Sky System", cat: "Scripts", type: "System", usd: 13.5, seller: NPCS[3].id, tags: ["weather", "lighting", "system"], desc: "Day/night, rain, fog and storms with smooth transitions and events." },
].map((a, i) => ({
    ...a,
    id: `seed-asset-${String(i + 1).padStart(3, "0")}`,
    createdAt: daysAgo(i + 1),
}));

const PORTFOLIOS = [
    { owner: NPCS[0].id, title: "Nova Render, Environment Art", slug: "nova-render", npc: NPCS[0] },
    { owner: NPCS[1].id, title: "ByteForge, Systems Scripting", slug: "byteforge", npc: NPCS[1] },
    { owner: NPCS[2].id, title: "Pixel & Poppy, UI/UX", slug: "pixel-and-poppy", npc: NPCS[2] },
    { owner: NPCS[4].id, title: "Riff, Animation Reel", slug: "riff-animator", npc: NPCS[4] },
    { owner: NPCS[5].id, title: "Lumen, Real-time VFX", slug: "lumen-vfx", npc: NPCS[5] },
    { owner: NPCS[6].id, title: "Meridian, Builds & Maps", slug: "meridian-build", npc: NPCS[6] },
    { owner: PROFILE.creator, title: "Ava Maker, Creator Portfolio", slug: "ava-maker", npc: null as Npc | null },
    { owner: PROFILE.both, title: "Riven Cross, Design & Dev", slug: "riven-cross", npc: null as Npc | null },
].map((p, i) => ({
    ...p,
    id: `seed-portfolio-${String(i + 1).padStart(3, "0")}`,
    createdAt: daysAgo(i * 2 + 3),
}));

// Deal rooms. requester === client (the buyer), developer = the seller/dev.
const CASES = [
    {
        id: "seed-case-001",
        client: PROFILE.buyer,
        developer: NPCS[1].id,
        status: "IN_REVIEW",
        method: "Asset Balance",
        usd: 250,
        title: "Tycoon economy system",
        messages: [
            { role: "CLIENT", author: PROFILE.buyer, text: "Hey! Ready to kick off the tycoon economy work. Scope is droppers, rebirths and a datastore-safe save." },
            { role: "DEVELOPER", author: NPCS[1].id, text: "Sounds good. I'll set up the core loop first, then hook up saving. First milestone by Friday." },
            { role: "CLIENT", author: PROFILE.buyer, text: "Perfect. Funding the first milestone now." },
            { role: "DEVELOPER", author: NPCS[1].id, text: "Core economy is in, pushing a test place link for review shortly." },
        ],
        milestones: [
            { title: "Core economy loop", usd: 120, status: "RELEASED" },
            { title: "Save system + rebirths", usd: 130, status: "SUBMITTED" },
        ],
    },
    {
        id: "seed-case-002",
        client: PROFILE.both,
        developer: NPCS[0].id,
        status: "COMPLETED",
        method: "Asset Balance",
        usd: 180,
        title: "Low-poly weapon pack",
        messages: [
            { role: "CLIENT", author: PROFILE.both, text: "Looking for the 12-piece low-poly weapon set we discussed." },
            { role: "DEVELOPER", author: NPCS[0].id, text: "On it. Sharing a blockout of all 12 today for silhouette sign-off." },
            { role: "CLIENT", author: PROFILE.both, text: "Silhouettes look great, go ahead and texture." },
            { role: "DEVELOPER", author: NPCS[0].id, text: "Final pack delivered with textures + a shared atlas. Thanks!" },
            { role: "CLIENT", author: PROFILE.both, text: "Delivered and imported cleanly. Releasing final payment, great work!" },
        ],
        milestones: [
            { title: "Blockout + silhouettes", usd: 60, status: "RELEASED" },
            { title: "Final textured pack", usd: 120, status: "RELEASED" },
        ],
    },
    {
        id: "seed-case-003",
        client: PROFILE.buyer,
        developer: NPCS[2].id,
        status: "PENDING_MIDDLEMAN",
        method: "PayPal",
        usd: 150,
        title: "Cafe game UI pass",
        messages: [
            { role: "CLIENT", author: PROFILE.buyer, text: "Opened a room for the cafe UI pass, menu, shop and order HUD." },
            { role: "DEVELOPER", author: NPCS[2].id, text: "Great, I'll drop Figma mockups before we lock scope and milestones." },
        ],
        milestones: [
            { title: "Figma mockups", usd: 60, status: "PENDING" },
            { title: "Studio implementation", usd: 90, status: "PENDING" },
        ],
    },
    {
        id: "seed-case-004",
        client: PROFILE.both,
        developer: NPCS[5].id,
        status: "IN_REVIEW",
        method: "Asset Balance",
        usd: 200,
        title: "Ability VFX (8 abilities)",
        messages: [
            { role: "CLIENT", author: PROFILE.both, text: "8 elemental abilities: cast, projectile and impact for each." },
            { role: "DEVELOPER", author: NPCS[5].id, text: "Locked the emitter budget. First two elements (fire/ice) up for review." },
            { role: "CLIENT", author: PROFILE.both, text: "Fire looks incredible. Approving milestone one." },
        ],
        milestones: [
            { title: "Fire + Ice", usd: 100, status: "RELEASED" },
            { title: "Lightning + Nature", usd: 100, status: "PENDING" },
        ],
    },
    {
        id: "seed-case-005",
        client: PROFILE.buyer,
        developer: NPCS[6].id,
        status: "COMPLETED",
        method: "Asset Balance",
        usd: 300,
        title: "Medieval town map",
        messages: [
            { role: "CLIENT", author: PROFILE.buyer, text: "Medieval hub, streaming-friendly, ~200x200 studs." },
            { role: "DEVELOPER", author: NPCS[6].id, text: "Greybox layout ready for a walkthrough." },
            { role: "CLIENT", author: PROFILE.buyer, text: "Layout approved, take it to beauty pass." },
            { role: "DEVELOPER", author: NPCS[6].id, text: "Beauty pass done and set dressed. Delivered!" },
            { role: "CLIENT", author: PROFILE.buyer, text: "Looks amazing in-engine. Closing out, thank you!" },
        ],
        milestones: [
            { title: "Greybox layout", usd: 120, status: "RELEASED" },
            { title: "Beauty pass + dressing", usd: 180, status: "RELEASED" },
        ],
    },
];

// ---------------------------------------------------------------------------
// Reset (delete previously-seeded rows by their known ids)
// ---------------------------------------------------------------------------

const syntheticUserIds = [
    ...NPCS.map((n) => n.id),
    PROFILE.creator,
    PROFILE.buyer,
    PROFILE.both,
    PROFILE.staff,
];
const postIds = MARKET_POSTS.map((p) => p.post_id);
const assetIds = ASSETS.map((a) => a.id);
const portfolioIds = PORTFOLIOS.map((p) => p.id);
const caseIds = CASES.map((c) => c.id);

const del = async (label: string, fn: () => Promise<unknown>) => {
    try {
        await fn();
    } catch (error) {
        console.warn(`  (skip ${label}: ${(error as Error).message})`);
    }
};

async function reset() {
    console.log("Resetting previous seed rows…");
    // Children first.
    await del("marketplacePostReview", () =>
        Prisma.marketplacePostReview.deleteMany({ where: { postId: { in: postIds } } }),
    );
    await del("marketplaceBookmark", () =>
        Prisma.marketplaceBookmark.deleteMany({ where: { postId: { in: postIds } } }),
    );
    await del("marketplaceHistoryEntry", () =>
        Prisma.marketplaceHistoryEntry.deleteMany({ where: { postId: { in: postIds } } }),
    );
    await del("marketplacePost", () =>
        Prisma.marketplacePost.deleteMany({ where: { post_id: { in: postIds } } }),
    );

    await del("assetBuyerReview", () =>
        Prisma.assetBuyerReview.deleteMany({ where: { listingId: { in: assetIds } } }),
    );
    await del("assetPurchase", () =>
        Prisma.assetPurchase.deleteMany({ where: { listingId: { in: assetIds } } }),
    );
    await del("assetMedia", () =>
        Prisma.assetMedia.deleteMany({ where: { listingId: { in: assetIds } } }),
    );
    await del("assetFile", () =>
        Prisma.assetFile.deleteMany({ where: { listingId: { in: assetIds } } }),
    );
    await del("assetListing", () =>
        Prisma.assetListing.deleteMany({ where: { id: { in: assetIds } } }),
    );

    await del("portfolioMedia", () =>
        Prisma.portfolioMedia.deleteMany({ where: { portfolioId: { in: portfolioIds } } }),
    );
    await del("portfolioLink", () =>
        Prisma.portfolioLink.deleteMany({ where: { portfolioId: { in: portfolioIds } } }),
    );
    await del("portfolioBookmark", () =>
        Prisma.portfolioBookmark.deleteMany({ where: { portfolioId: { in: portfolioIds } } }),
    );
    await del("moonRatingReview", () =>
        Prisma.moonRatingReview.deleteMany({ where: { caseId: { in: caseIds } } }),
    );
    await del("portfolio", () =>
        Prisma.portfolio.deleteMany({ where: { id: { in: portfolioIds } } }),
    );

    await del("middlemanMilestone", () =>
        Prisma.middlemanMilestone.deleteMany({ where: { caseId: { in: caseIds } } }),
    );
    await del("middlemanMessage", () =>
        Prisma.middlemanMessage.deleteMany({ where: { caseId: { in: caseIds } } }),
    );
    await del("dealAgreementVersion", () =>
        Prisma.dealAgreementVersion.deleteMany({ where: { caseId: { in: caseIds } } }),
    );
    await del("dealDeliverable", () =>
        Prisma.dealDeliverable.deleteMany({ where: { caseId: { in: caseIds } } }),
    );
    await del("dealActivity", () =>
        Prisma.dealActivity.deleteMany({ where: { caseId: { in: caseIds } } }),
    );
    await del("middlemanCaseRating", () =>
        Prisma.middlemanCaseRating.deleteMany({ where: { caseId: { in: caseIds } } }),
    );
    await del("middlemanCase", () =>
        Prisma.middlemanCase.deleteMany({ where: { id: { in: caseIds } } }),
    );

    await del("userIdentitySnapshot", () =>
        Prisma.userIdentitySnapshot.deleteMany({ where: { userId: { in: syntheticUserIds } } }),
    );
    console.log("Reset complete.");
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------

async function ensureUser(
    id: string,
    display: {
        name?: string;
        headline?: string;
        about?: string;
        premium?: boolean;
        vinTokens?: number;
        usd?: number;
    },
    { clobber }: { clobber: boolean },
) {
    const createData: Record<string, unknown> = {
        discordId: id,
        profileAvatarUrl: display.name ? avatar(display.name) : null,
        profileHeadline: display.headline ?? null,
        profileAboutText: display.about ?? null,
        premiumAccess: display.premium ?? false,
        premiumTier: display.premium ? "premium" : "free",
        vinTokensBalance: display.vinTokens ?? 0,
        assetBalanceUsd: display.usd ?? 0,
    };
    await Prisma.userProfile.upsert({
        where: { discordId: id },
        // Never clobber a real account (superuser), only refresh synthetic ones.
        update: clobber ? createData : {},
        create: createData,
    });
}

async function seedUsers() {
    console.log("Seeding users + identity snapshots…");
    // Superuser: ensure exists, never overwrite real data.
    await ensureUser(SUPERUSER_ID, { name: "Local Tester" }, { clobber: false });

    for (const u of PROFILE_USERS) {
        await ensureUser(
            u.id,
            {
                name: u.name,
                headline: u.headline,
                about: u.bio,
                vinTokens: 500,
                usd: u.id === PROFILE.buyer ? 250 : 75,
            },
            { clobber: true },
        );
    }
    for (const n of NPCS) {
        await ensureUser(
            n.id,
            {
                name: n.name,
                headline: n.headline,
                about: n.bio,
                premium: n.premium,
                vinTokens: 800,
                usd: 120,
            },
            { clobber: true },
        );
    }

    // Identity snapshots drive marketplace author/seller display names + avatars
    // when the Discord client isn't ready (which it isn't in local test).
    const named: Array<{ id: string; name: string }> = [
        { id: SUPERUSER_ID, name: "Local Tester" },
        ...PROFILE_USERS.map((u) => ({ id: u.id, name: u.name })),
        ...NPCS.map((n) => ({ id: n.id, name: n.name })),
    ];
    // Wipe existing snapshots for synthetic ids so we don't stack duplicates.
    await del("userIdentitySnapshot", () =>
        Prisma.userIdentitySnapshot.deleteMany({ where: { userId: { in: syntheticUserIds } } }),
    );
    for (const person of named) {
        // Superuser is real: only add a snapshot if it has none.
        if (person.id === SUPERUSER_ID) {
            const existing = await Prisma.userIdentitySnapshot.count({
                where: { userId: person.id },
            });
            if (existing > 0) continue;
        }
        await Prisma.userIdentitySnapshot.create({
            data: {
                userId: person.id,
                username: person.name,
                avatarUrl: avatar(person.name),
                capturedAt: new Date(),
            },
        });
    }
}

async function seedGuild() {
    console.log("Seeding primary guild…");
    await Prisma.guild.upsert({
        where: { id: PRIMARY_GUILD_ID },
        update: {},
        create: {
            id: PRIMARY_GUILD_ID,
            name: "VinDevs (Local Test)",
            slug: "vindevs-local-test",
            ownerId: SUPERUSER_ID,
            isMainServer: true,
        },
    });
}

async function seedMarketplace() {
    console.log(`Seeding ${MARKET_POSTS.length} marketplace posts…`);
    for (const p of MARKET_POSTS) {
        await Prisma.marketplacePost.upsert({
            where: { post_id: p.post_id },
            update: {},
            create: {
                post_id: p.post_id,
                post_status: "Approved",
                post_title: p.title,
                post_description: p.desc,
                post_thumbnail: cover(`post-${p.post_id}`),
                post_category: p.cat,
                post_role: p.role,
                post_audience: p.audience,
                payment_method: "USD",
                payment_usd: p.usd,
                author_id: p.author,
                origin: "Web",
                guildId: PRIMARY_GUILD_ID,
                sourceGuildId: PRIMARY_GUILD_ID,
                viewCount: 40 + ((p.post_id.charCodeAt(15) * 7) % 400),
                saveCount: 2 + (p.post_id.charCodeAt(16) % 18),
                responseCount: p.post_id.charCodeAt(17) % 9,
                lastActivityAt: p.createdAt,
                reviewedAt: p.createdAt,
                createdAt: p.createdAt,
            },
        });
    }

    // A few community reviews on the older posts (buyer + an NPC as authors).
    const reviewers = [PROFILE.buyer, NPCS[3].id, NPCS[7].id];
    const bodies = [
        "Fast to respond and delivered exactly to spec. Would hire again.",
        "Great communication throughout, clean handoff.",
        "Solid work and fair pricing. Recommended.",
    ];
    for (let i = 6; i < MARKET_POSTS.length; i++) {
        const post = MARKET_POSTS[i];
        const authorId = pick(reviewers, i);
        if (authorId === post.author) continue;
        await Prisma.marketplacePostReview.upsert({
            where: { postId_authorId: { postId: post.post_id, authorId } },
            update: {},
            create: {
                postId: post.post_id,
                authorId,
                score: 4 + (i % 2),
                body: pick(bodies, i),
                status: "PUBLISHED",
                createdAt: hoursAgo(i * 3),
            },
        });
    }

    // Buyer bookmarks + view history so their saved/recent lists aren't empty.
    for (const idx of [0, 2, 4]) {
        const post = MARKET_POSTS[idx];
        await del("bookmark", () =>
            Prisma.marketplaceBookmark.create({
                data: { userId: PROFILE.buyer, postId: post.post_id, createdAt: hoursAgo(idx + 1) },
            }),
        );
        await del("history", () =>
            Prisma.marketplaceHistoryEntry.create({
                data: {
                    userId: PROFILE.buyer,
                    postId: post.post_id,
                    action: "viewed",
                    createdAt: hoursAgo(idx + 1),
                },
            }),
        );
    }
}

async function seedAssets() {
    console.log(`Seeding ${ASSETS.length} asset listings…`);
    for (const a of ASSETS) {
        await Prisma.assetListing.upsert({
            where: { id: a.id },
            update: {},
            create: {
                id: a.id,
                sellerId: a.seller,
                title: a.title,
                description: a.desc,
                shortDescription: a.desc.slice(0, 90),
                status: "APPROVED",
                origin: "Website",
                priceUsd: a.usd,
                compareAtUsd: (a as { cmp?: number }).cmp ?? null,
                category: a.cat,
                assetType: a.type,
                tags: a.tags,
                thumbnailUrl: cover(`asset-${a.id}`, 600, 400),
                requiredApprovals: 1,
                approvedAt: a.createdAt,
                createdAt: a.createdAt,
                media: {
                    create: [
                        { url: cover(`asset-${a.id}-1`, 800, 500), caption: "Preview", order: 0 },
                        { url: cover(`asset-${a.id}-2`, 800, 500), caption: "In-engine", order: 1 },
                    ],
                },
                files: {
                    create: [
                        {
                            fileName: `${a.id}.rbxm`,
                            originalName: `${a.title.replace(/\s+/g, "-").toLowerCase()}.rbxm`,
                            size: 1_200_000 + (a.id.charCodeAt(11) % 50) * 10_000,
                            mimeType: "application/octet-stream",
                            storagePath: `seed/assets/${a.id}.rbxm`,
                            fileType: "rbxm",
                        },
                    ],
                },
            },
        });
    }

    // Purchases for the buyer + both profiles (enables buyer reviews and
    // populates their "purchased" lists).
    const purchaseSpecs = [
        { asset: ASSETS[0], buyer: PROFILE.buyer, review: "Huge time-saver, textures are gorgeous.", score: 5 },
        { asset: ASSETS[2], buyer: PROFILE.buyer, review: "Clean and easy to reskin.", score: 5 },
        { asset: ASSETS[4], buyer: PROFILE.both, review: "Great effects, well optimised.", score: 4 },
        { asset: ASSETS[1], buyer: PROFILE.both, review: "Well documented framework.", score: 5 },
        { asset: ASSETS[3], buyer: PROFILE.buyer, review: null as string | null, score: 0 },
    ];
    let pIdx = 0;
    for (const spec of purchaseSpecs) {
        const purchaseId = `seed-purchase-${String(++pIdx).padStart(3, "0")}`;
        await del("assetPurchase", () =>
            Prisma.assetPurchase.create({
                data: {
                    id: purchaseId,
                    listingId: spec.asset.id,
                    buyerId: spec.buyer,
                    sellerId: spec.asset.seller,
                    status: "RELEASED",
                    amountUsd: spec.asset.usd,
                    platformFeePercent: 10,
                    platformFeeUsd: Math.round(spec.asset.usd * 10) / 100,
                    createdAt: daysAgo(pIdx),
                    payoutReleasedAt: daysAgo(pIdx),
                },
            }),
        );
        if (spec.review) {
            await del("assetBuyerReview", () =>
                Prisma.assetBuyerReview.create({
                    data: {
                        listingId: spec.asset.id,
                        purchaseId,
                        buyerId: spec.buyer,
                        sellerId: spec.asset.seller,
                        score: spec.score,
                        body: spec.review as string,
                        status: "PUBLISHED",
                        createdAt: daysAgo(pIdx),
                    },
                }),
            );
        }
    }
}

async function seedPortfolios() {
    console.log(`Seeding ${PORTFOLIOS.length} portfolios…`);
    for (const p of PORTFOLIOS) {
        const src = p.npc;
        const focus = src?.focus ?? ["Assets", "Design"];
        const tools = src?.tools ?? ["Roblox Studio", "Blender"];
        const tagline = src?.tagline ?? "Testing-mode portfolio.";
        const bio = src?.bio ?? "Portfolio seeded for local testing.";
        await Prisma.portfolio.upsert({
            where: { id: p.id },
            update: {},
            create: {
                id: p.id,
                discordId: p.owner,
                title: p.title,
                bio,
                slug: p.slug,
                shareCode: `seedshare${p.slug.replace(/[^a-z0-9]/g, "")}`,
                isPublic: true,
                status: "Approved",
                tagline,
                focusAreas: focus,
                primaryTools: tools,
                availability: "Open to work",
                thumbnailUrl: cover(`pf-${p.slug}`, 800, 450),
                tosAcceptedAt: p.createdAt,
                publishedAt: p.createdAt,
                createdAt: p.createdAt,
                media: {
                    create: [
                        { mediaType: "IMAGE", url: cover(`pf-${p.slug}-1`, 900, 560), caption: "Featured work", order: 0 },
                        { mediaType: "IMAGE", url: cover(`pf-${p.slug}-2`, 900, 560), caption: "Recent project", order: 1 },
                        { mediaType: "IMAGE", url: cover(`pf-${p.slug}-3`, 900, 560), caption: "Detail", order: 2 },
                    ],
                },
                links: {
                    create: [
                        { label: "Twitter / X", url: `https://x.com/${p.slug}`, order: 0 },
                        { label: "Discord", url: "https://discord.gg/vindevs", order: 1 },
                    ],
                },
            },
        });
    }

    // Buyer bookmarks a couple of portfolios.
    for (const idx of [0, 2]) {
        await del("portfolioBookmark", () =>
            Prisma.portfolioBookmark.create({
                data: { portfolioId: PORTFOLIOS[idx].id, userId: PROFILE.buyer, createdAt: hoursAgo(idx + 5) },
            }),
        );
    }
}

async function seedCases() {
    console.log(`Seeding ${CASES.length} deal rooms…`);
    for (const c of CASES) {
        await Prisma.middlemanCase.upsert({
            where: { id: c.id },
            update: {},
            create: {
                id: c.id,
                guildId: PRIMARY_GUILD_ID,
                requesterId: c.client,
                clientId: c.client,
                developerId: c.developer,
                status: c.status,
                paymentMethod: c.method,
                paymentStatus: c.status === "COMPLETED" ? "RELEASED" : "PENDING",
                paymentAmountUsd: c.usd,
                createdAt: daysAgo(CASES.indexOf(c) + 2),
            },
        });

        let mi = 0;
        for (const m of c.messages) {
            await del("middlemanMessage", () =>
                Prisma.middlemanMessage.create({
                    data: {
                        id: `${c.id}-msg-${String(++mi).padStart(2, "0")}`,
                        caseId: c.id,
                        authorId: m.author,
                        authorRole: m.role,
                        content: m.text,
                        createdAt: daysAgo(CASES.indexOf(c) + 2 - mi * 0.1),
                    },
                }),
            );
        }

        let ms = 0;
        for (const milestone of c.milestones) {
            ms++;
            await del("middlemanMilestone", () =>
                Prisma.middlemanMilestone.create({
                    data: {
                        id: `${c.id}-ms-${String(ms).padStart(2, "0")}`,
                        caseId: c.id,
                        orderIndex: ms - 1,
                        title: milestone.title,
                        amountUsd: milestone.usd,
                        status: milestone.status,
                        isFinalDelivery: ms === c.milestones.length,
                        fundedAt: milestone.status !== "PENDING" ? daysAgo(CASES.indexOf(c) + 1) : null,
                        releasedAt: milestone.status === "RELEASED" ? daysAgo(CASES.indexOf(c)) : null,
                    },
                }),
            );
        }

        // Completed cases get a mutual rating + an approved moon review of the dev.
        if (c.status === "COMPLETED") {
            await del("middlemanCaseRating", () =>
                Prisma.middlemanCaseRating.create({
                    data: {
                        caseId: c.id,
                        raterId: c.client,
                        targetId: c.developer,
                        score: 5,
                        feedback: "Excellent to work with, clear updates and clean delivery.",
                    },
                }),
            );
            await del("moonRatingReview", () =>
                Prisma.moonRatingReview.create({
                    data: {
                        caseId: c.id,
                        raterId: c.client,
                        targetId: c.developer,
                        score: 5,
                        feedback: "Delivered ahead of schedule and communicated well throughout.",
                        status: "APPROVED",
                        reviewedAt: daysAgo(CASES.indexOf(c)),
                    },
                }),
            );
        }
    }
}

// ---------------------------------------------------------------------------

async function main() {
    console.log(`VinDB store: ${storageDir}`);
    await reset();
    if (resetOnly) {
        console.log("Reset-only mode: done.");
        return;
    }
    await seedUsers();
    await seedGuild();
    await seedMarketplace();
    await seedAssets();
    await seedPortfolios();
    await seedCases();

    console.log("\n✅ Seed complete.");
    console.log(
        `   ${NPCS.length + PROFILE_USERS.length} demo users, ${MARKET_POSTS.length} posts, ` +
            `${ASSETS.length} assets, ${PORTFOLIOS.length} portfolios, ${CASES.length} deal rooms.`,
    );
    console.log("   Start the local server and browse /marketplace, /marketplace/assets, /portfolios, /cases.");
}

await main();
// VINDB_WRITE_BEHIND=0 makes writes synchronous, but give any final flush a beat.
await new Promise((r) => setTimeout(r, 250));
process.exit(0);
