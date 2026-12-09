/** Document Worlds type registry, the 20 kinds of thinking a document can
 *  be. Keys are the canonical DOC_TYPE_KEYS from the design contract
 *  (docs/document-worlds-design.md); seed blocks live client-side in
 *  public/ux/doc-world.js keyed by the same ids. */

export type DocWorldTypeDef = {
    key: string;
    label: string;
    tagline: string;
    defaultView: "doc" | "canvas" | "outline" | "board";
    atmosphere: string;
    icon: string;
};

const stroke =
    'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';
const svg = (paths: string) =>
    `<svg viewBox="0 0 24 24" ${stroke} aria-hidden="true">${paths}</svg>`;

export const DOC_WORLD_TYPES: DocWorldTypeDef[] = [
    {
        key: "brainstorm",
        label: "Brainstorm",
        tagline: "Think in every direction",
        defaultView: "canvas",
        atmosphere: "minimal",
        icon: svg('<circle cx="12" cy="12" r="2.4"/><path d="M12 4v3M12 17v3M4 12h3M17 12h3M6.5 6.5l2 2M15.5 15.5l2 2M17.5 6.5l-2 2M8.5 15.5l-2 2"/>'),
    },
    {
        key: "meeting",
        label: "Meeting",
        tagline: "Decisions that stick",
        defaultView: "doc",
        atmosphere: "office",
        icon: svg('<circle cx="8" cy="9" r="2.4"/><circle cx="16" cy="9" r="2.4"/><path d="M3.5 19a4.5 4.5 0 0 1 9 0M11.5 19a4.5 4.5 0 0 1 9 0"/>'),
    },
    {
        key: "research",
        label: "Research",
        tagline: "Collect, compare, conclude",
        defaultView: "doc",
        atmosphere: "library",
        icon: svg('<circle cx="11" cy="11" r="5.5"/><path d="m15.5 15.5 4 4"/><path d="M9 11h4M11 9v4"/>'),
    },
    {
        key: "story",
        label: "Story",
        tagline: "Long-form, beautifully",
        defaultView: "doc",
        atmosphere: "coffee",
        icon: svg('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5Z"/><path d="M4 5.5V20.5"/><path d="M9 8h7M9 12h5"/>'),
    },
    {
        key: "project-plan",
        label: "Project plan",
        tagline: "Now, next, later",
        defaultView: "board",
        atmosphere: "command",
        icon: svg('<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/>'),
    },
    {
        key: "game-design",
        label: "Game design",
        tagline: "Pillars, loops, worlds",
        defaultView: "canvas",
        atmosphere: "night-city",
        icon: svg('<path d="M6 9h12a4 4 0 0 1 4 4v2a3 3 0 0 1-5.5 1.6L15 15h-6l-1.5 1.6A3 3 0 0 1 2 15v-2a4 4 0 0 1 4-4Z"/><path d="M8 11v3M6.5 12.5h3"/><path d="M16.5 11.5h.01M18.5 13.5h.01"/>'),
    },
    {
        key: "script",
        label: "Script",
        tagline: "Scenes and dialogue",
        defaultView: "doc",
        atmosphere: "coffee",
        icon: svg('<path d="M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M9 8h6M9 11.5h4M9 15h6"/>'),
    },
    {
        key: "study-notes",
        label: "Study notes",
        tagline: "Learn it in layers",
        defaultView: "outline",
        atmosphere: "library",
        icon: svg('<path d="M12 4 3 8l9 4 9-4-9-4Z"/><path d="M6 10v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5"/>'),
    },
    {
        key: "wiki",
        label: "Company wiki",
        tagline: "One source of truth",
        defaultView: "doc",
        atmosphere: "minimal",
        icon: svg('<path d="M12 5c-2-1.5-4.5-2-8-2v16c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2V3c-3.5 0-6 .5-8 2Z"/><path d="M12 5v16"/>'),
    },
    {
        key: "journal",
        label: "Journal",
        tagline: "Today, in your words",
        defaultView: "doc",
        atmosphere: "forest",
        icon: svg('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v18"/><path d="M12.5 8h3.5M12.5 12h3.5"/>'),
    },
    {
        key: "ai-conversation",
        label: "AI conversation",
        tagline: "Think out loud with Astral",
        defaultView: "doc",
        atmosphere: "cyber-lab",
        icon: svg('<path d="M21 11.5a7.5 7.5 0 0 1-10.9 6.7L5 19.5l1.3-4A7.5 7.5 0 1 1 21 11.5Z"/><path d="M9.5 11.5h.01M13.5 11.5h.01"/><path d="M13.5 4.2 14 3l.5 1.2L15.7 4.7l-1.2.5L14 6.4l-.5-1.2-1.2-.5Z"/>'),
    },
    {
        key: "knowledge-base",
        label: "Knowledge base",
        tagline: "Answers that stay",
        defaultView: "outline",
        atmosphere: "minimal",
        icon: svg('<circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="7" r="2.2"/><circle cx="12" cy="17" r="2.2"/><path d="M7.6 7.4 10.6 15M16.6 8.7 13.4 15.6M8 6.4h8"/>'),
    },
    {
        key: "mind-map",
        label: "Mind map",
        tagline: "Ideas, connected",
        defaultView: "canvas",
        atmosphere: "cyber-lab",
        icon: svg('<circle cx="12" cy="12" r="2.6"/><circle cx="5" cy="5" r="1.8"/><circle cx="19" cy="5" r="1.8"/><circle cx="5" cy="19" r="1.8"/><circle cx="19" cy="19" r="1.8"/><path d="M10.2 10.2 6.3 6.3M13.8 10.2l3.9-3.9M10.2 13.8l-3.9 3.9M13.8 13.8l3.9 3.9"/>'),
    },
    {
        key: "whiteboard",
        label: "Whiteboard",
        tagline: "Open space to sketch",
        defaultView: "canvas",
        atmosphere: "minimal",
        icon: svg('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v3M8 20h8"/><path d="M7 12c2-3 4 1 6-2s4 .5 4 .5"/>'),
    },
    {
        key: "tech-doc",
        label: "Technical doc",
        tagline: "Precise and runnable",
        defaultView: "doc",
        atmosphere: "command",
        icon: svg('<path d="m8 9-3 3 3 3M16 9l3 3-3 3"/><path d="m13 6-2 12"/>'),
    },
    {
        key: "listing",
        label: "Marketplace listing",
        tagline: "Sell the work",
        defaultView: "doc",
        atmosphere: "office",
        icon: svg('<path d="M4 8h16l-1 4H5L4 8Z"/><path d="M4 8 3 5H1"/><path d="M6 12v7h12v-7"/>'),
    },
    {
        key: "portfolio",
        label: "Portfolio",
        tagline: "Show your best",
        defaultView: "doc",
        atmosphere: "night-city",
        icon: svg('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/><path d="M3 13h18"/>'),
    },
    {
        key: "contract",
        label: "Contract",
        tagline: "Terms in plain sight",
        defaultView: "doc",
        atmosphere: "paper",
        icon: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9 14c1-1 2 1 3 0s2 1 3 0"/>'),
    },
    {
        key: "proposal",
        label: "Proposal",
        tagline: "Make the case",
        defaultView: "doc",
        atmosphere: "paper",
        icon: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9 13l2 2 4-4"/>'),
    },
    {
        key: "changelog",
        label: "Changelog",
        tagline: "What changed, when",
        defaultView: "doc",
        atmosphere: "minimal",
        icon: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    },
];

export const DOC_WORLD_TYPE_MAP = new Map(
    DOC_WORLD_TYPES.map((t) => [t.key, t])
);

/** Display metadata for a stored docType key (legacy/unknown → "Note"). */
export const docTypeLabel = (key: string | null | undefined) =>
    (key && DOC_WORLD_TYPE_MAP.get(key)?.label) || "Note";
