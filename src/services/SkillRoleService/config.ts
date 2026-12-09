export type SkillRoleDefinition = {
    key: string;
    label: string;
    description: string;
    guildId: string;
    roleId: string;
};

type RoleBlueprint = {
    key: string;
    label: string;
    description: string;
};

const ROLE_BLUEPRINTS: RoleBlueprint[] = [
    {
        key: "scripter",
        label: "Scripter",
        description: "Gameplay programming, Luau/C#/C++ systems, and backend automation for game projects.",
    },
    {
        key: "builder",
        label: "Builder",
        description: "Environment art, level design, and modular world-building across game engines.",
    },
    {
        key: "modeler",
        label: "3D Modeler",
        description: "High-fidelity 3D meshes, props, rigs, and characters optimised for real-time game pipelines.",
    },
    {
        key: "designer",
        label: "UI/UX Designer",
        description: "Interface mockups, design systems, and in-experience UI workflows.",
    },
    {
        key: "vfx",
        label: "VFX Artist",
        description: "Particles, shaders, lighting, and combat effects tailored for real-time games.",
    },
    {
        key: "animator",
        label: "Animator",
        description: "Character, prop, and cutscene animation for interactive game productions.",
    },
    {
        key: "graphics",
        label: "Graphic Designer",
        description: "Marketing assets, thumbnails, and brand collateral across the VinDevs network.",
    },
    {
        key: "artist",
        label: "2D Artist",
        description: "Concept art, illustration, and production-ready sprites.",
    },
    {
        key: "clothing",
        label: "Clothing Designer",
        description: "Avatar wearables, catalog garments, and layered texture work.",
    },
    {
        key: "sound",
        label: "Sound Designer",
        description: "SFX design, mixing, and adaptive audio for interactive game experiences.",
    },
    {
        key: "voice",
        label: "Voice Actor",
        description: "In-experience dialogue, trailers, and character VO direction.",
    },
    {
        key: "programmer",
        label: "Systems Programmer",
        description: "Tooling, automation, and service integration beyond gameplay scripting.",
    },
    {
        key: "business",
        label: "Business / Production",
        description: "Project leadership, production management, and client success.",
    },
    {
        key: "qa",
        label: "QA Tester",
        description: "Quality assurance, playtesting, and regression verification pipelines.",
    },
    {
        key: "community",
        label: "Community Manager",
        description: "Player communications, support workflows, and live ops engagement.",
    },
    {
        key: "marketing",
        label: "Marketing Strategist",
        description: "Campaign planning, paid media, and growth strategy across channels.",
    },
    {
        key: "creator",
        label: "Content Creator",
        description: "Social-first video, influencer activations, and launch content support.",
    },
    {
        key: "writer",
        label: "Narrative Writer",
        description: "Story development, quest design, and in-experience dialogue systems.",
    },
];

export const SKILL_ROLES: SkillRoleDefinition[] = ROLE_BLUEPRINTS.map((blueprint) => ({
    ...blueprint,
    guildId: "",
    roleId: "",
}));

export const SKILL_ROLE_KEYS = ROLE_BLUEPRINTS.map((blueprint) => blueprint.key);

/**
 * Discipline families group the 18 skill roles into a small, consistent set of
 * visual identities (one accent colour + one icon each). This is the single
 * source of truth used by the unified skill-role badge across the site.
 */
export type SkillRoleFamilyKey =
    | "engineering"
    | "art"
    | "design"
    | "audio"
    | "words"
    | "growth";

export type SkillRoleFamilyMeta = {
    key: SkillRoleFamilyKey;
    label: string;
    /** Accent colour (hex). Drives the badge tint everywhere it renders. */
    accent: string;
    /** Streamline icon key used for the badge glyph. */
    icon: string;
};

export const SKILL_ROLE_FAMILIES: Record<SkillRoleFamilyKey, SkillRoleFamilyMeta> = {
    engineering: { key: "engineering", label: "Engineering", accent: "#6ea8ff", icon: "skills" },
    art: { key: "art", label: "Art & 3D", accent: "#b59cff", icon: "category" },
    design: { key: "design", label: "Design", accent: "#5fe3c5", icon: "portfolios" },
    audio: { key: "audio", label: "Audio", accent: "#ff8db3", icon: "promotions" },
    words: { key: "words", label: "Writing", accent: "#9aa6ff", icon: "announcements" },
    growth: { key: "growth", label: "Growth", accent: "#f3c061", icon: "partners" },
};

const ROLE_FAMILY_BY_KEY: Record<string, SkillRoleFamilyKey> = {
    scripter: "engineering",
    programmer: "engineering",
    qa: "engineering",
    modeler: "art",
    vfx: "art",
    animator: "art",
    artist: "art",
    clothing: "art",
    designer: "design",
    graphics: "design",
    builder: "design",
    sound: "audio",
    voice: "audio",
    writer: "words",
    business: "growth",
    community: "growth",
    marketing: "growth",
    creator: "growth",
};

export const getSkillRoleFamilyKey = (key: string): SkillRoleFamilyKey =>
    ROLE_FAMILY_BY_KEY[key] ?? "engineering";

export const getSkillRoleFamily = (key: string): SkillRoleFamilyMeta =>
    SKILL_ROLE_FAMILIES[getSkillRoleFamilyKey(key)];

export const SKILL_REVIEWER_ROLES: Record<string, string[]> = {};
