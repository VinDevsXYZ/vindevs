/**
 * Automod shared contracts.
 *
 * Every detector, the scorer, the action executor and the staff surfaces speak
 * these types. Nothing here imports discord.js or Prisma so it can be used from
 * the web tier (test bench, dashboard) as well as the gateway hot path.
 */

import type { StaffDepartmentKey } from "@/services/StaffService/definitions";

export const AUTOMOD_STAFF_DEPARTMENTS: StaffDepartmentKey[] = [
    "moderation",
    "administration",
];

/** What a message can be flagged as. Ordered roughly by escalation weight. */
export const AUTOMOD_CATEGORIES = [
    "profanity",
    "harassment",
    "hate",
    "threat",
    "sexual",
    "sexual_minor",
    "self_harm",
    "scam",
    "phishing",
    "spam",
    "raid",
    "advertising",
    "impersonation",
    "nsfw_media",
] as const;

export type AutomodCategory = (typeof AUTOMOD_CATEGORIES)[number];

export const AUTOMOD_CATEGORY_LABELS: Record<AutomodCategory, string> = {
    profanity: "Profanity",
    harassment: "Harassment",
    hate: "Hate speech",
    threat: "Threats",
    sexual: "Sexual content",
    sexual_minor: "Child safety",
    self_harm: "Self-harm",
    scam: "Scam / fraud",
    phishing: "Phishing",
    spam: "Spam",
    raid: "Raid",
    advertising: "Advertising",
    impersonation: "Impersonation",
    nsfw_media: "NSFW media",
};

/**
 * Categories that ignore per-guild configuration entirely.
 *
 * `self_harm` must never punish, someone in crisis gets staff attention and
 * resources, never a timeout. `sexual_minor` always removes and always
 * escalates, and never stores message content.
 */
export const NEVER_PUNISH_CATEGORIES: readonly AutomodCategory[] = [
    "self_harm",
];
export const ALWAYS_REMOVE_CATEGORIES: readonly AutomodCategory[] = [
    "sexual_minor",
];
/** Categories whose content is never persisted, quoted, or mirrored. */
export const NO_CONTENT_CATEGORIES: readonly AutomodCategory[] = [
    "sexual_minor",
];

/** The action ladder, ascending. `none` means "nothing happened". */
export const AUTOMOD_ACTIONS = [
    "none",
    "log",
    "flag",
    "delete",
    "warn",
    "timeout",
    "escalate",
] as const;

export type AutomodAction = (typeof AUTOMOD_ACTIONS)[number];

/** Ladder rung index, used for "take the highest action across categories". */
export const actionRank = (action: AutomodAction): number =>
    AUTOMOD_ACTIONS.indexOf(action);

export const maxAction = (a: AutomodAction, b: AutomodAction): AutomodAction =>
    actionRank(a) >= actionRank(b) ? a : b;

/**
 * How aggressively a lexicon term tolerates obfuscation.
 *
 * `strict` is the default and the safe one: Unicode word boundaries, no
 * separator tolerance. `loose` allows separators between letters (f.u.c.k).
 * `aggressive` additionally allows interior junk and should be reserved for
 * curated high-severity terms, it is the single biggest false-positive lever
 * in the system.
 */
export type EvasionLevel = "strict" | "loose" | "aggressive";

export type LexiconTerm = {
    term: string;
    category: AutomodCategory;
    /** 1-5 severity; multiplied into the emitted score. */
    rating: number;
    evasion?: EvasionLevel;
    /** Signal family, repeats within one family are dampened. */
    family?: string;
    /** Requires the message to address someone (mention/reply/second person). */
    requiresTarget?: boolean;
    notes?: string;
};

/** A single piece of evidence produced by one detector. */
export type DetectorSignal = {
    /** Detector module name, e.g. "text", "links", "scam". */
    detector: string;
    category: AutomodCategory;
    /** Signal family for dampening + staff-facing grouping. */
    family: string;
    /** Raw contribution, 0-100 before confidence weighting. */
    score: number;
    /** 0-1. */
    confidence: number;
    /** Short, staff-facing description. Never echoed to the offender. */
    evidence: string;
    /** Offsets into the ORIGINAL message content, for highlighting. */
    spans?: Array<[number, number]>;
    /** Term/domain that matched. Withheld from user-facing surfaces. */
    match?: string;
};

export type CategoryScore = {
    category: AutomodCategory;
    score: number;
    /** Number of distinct signal families that contributed. */
    families: number;
    confidence: number;
    signals: DetectorSignal[];
};

export type AutomodVerdict = {
    /** Highest-scoring category, or null when nothing tripped. */
    category: AutomodCategory | null;
    score: number;
    confidence: number;
    /** What the ladder says should happen. */
    action: AutomodAction;
    /** What would happen if the guild were enforcing (equals `action` when it is). */
    plannedAction: AutomodAction;
    shadow: boolean;
    categories: CategoryScore[];
    signals: DetectorSignal[];
    /** Milliseconds spent in the synchronous layers. */
    latencyMs: number;
    /** Set when a layer bailed out (immunity, config off, dedupe...). */
    skipped?: AutomodSkipReason;
};

export type AutomodSkipReason =
    | "bot"
    | "dm"
    | "unmanaged_guild"
    | "disabled"
    | "superuser"
    | "exempt_role"
    | "exempt_channel"
    | "duplicate"
    | "empty";

/** Author context the detectors need; assembled once per message. */
export type AuthorContext = {
    userId: string;
    /** Milliseconds since the Discord account was created. */
    accountAgeMs: number;
    /** Milliseconds since joining this guild, or null when unknown. */
    guildTenureMs: number | null;
    roleIds: string[];
    /** True when the author appears in the imported scamlog ledger. */
    priorFlagged: boolean;
    /** Non-dismissed automod decisions in the last 30 days. */
    priorDecisions: number;
    /** Staff/mod, enforcement is suppressed, logging is not. */
    isStaff: boolean;
};

/** The message shape detectors consume. Deliberately not a discord.js Message
 *  so the test bench can synthesise one. */
export type AutomodMessageInput = {
    messageId: string;
    guildId: string;
    channelId: string;
    /** Channel + parent + grandparent ids, for 3-level exemption matching. */
    channelChain: string[];
    channelNsfw: boolean;
    content: string;
    authorId: string;
    author: AuthorContext;
    mentionedUserIds: string[];
    mentionsEveryone: boolean;
    isReply: boolean;
    attachments: AutomodAttachment[];
    embeds: AutomodEmbed[];
    jumpUrl: string | null;
    /** Set on edits so the engine can re-scan without re-acting. */
    isEdit?: boolean;
};

export type AutomodAttachment = {
    id: string;
    url: string;
    proxyUrl?: string | null;
    name: string | null;
    contentType: string | null;
    size: number;
    width: number | null;
    height: number | null;
    spoiler: boolean;
};

export type AutomodEmbed = {
    title: string | null;
    description: string | null;
    url: string | null;
    providerName: string | null;
    authorName: string | null;
    footerText: string | null;
};

export type AutomodMode = "off" | "shadow" | "enforce";

export type CategoryThresholds = Partial<
    Record<Exclude<AutomodAction, "none">, number>
>;

export type CategorySettings = {
    enabled: boolean;
    thresholds: CategoryThresholds;
    /** Timeout durations in ms, indexed by prior-offence count. */
    timeoutLadderMs: number[];
};

export type LinkPolicy = {
    /** `off` = links always allowed, `newcomers` = gate low-trust authors,
     *  `all` = gate everyone without an allow role. */
    mode: "off" | "newcomers" | "all";
    allowRoleIds: string[];
    minAccountAgeDays: number;
    minGuildTenureHours: number;
    allowInvites: "off" | "partners" | "all";
};

export type GuildAutomodConfig = {
    version: 1;
    mode: AutomodMode;
    /** ISO timestamp; enforcement stays shadowed until this passes. */
    enforceAfter: string | null;
    /** Empty means "all categories" once mode is `enforce`. */
    enforceCategories: AutomodCategory[];
    categories: Record<AutomodCategory, CategorySettings>;
    exemptRoleIds: string[];
    exemptChannelIds: string[];
    /** Deal rooms / marketplace, commerce vocabulary is dampened here. */
    commerceChannelIds: string[];
    /** Scam-report channels, quoting a scam to report it is dampened. */
    reportChannelIds: string[];
    linkPolicy: LinkPolicy;
    ai: {
        textEnabled: boolean;
        visionEnabled: boolean;
        hourlyTextBudget: number;
        hourlyVisionBudget: number;
    };
    notify: {
        dmUser: boolean;
        reviewChannelId: string | null;
        quoteContentInDm: boolean;
    };
    limits: {
        maxActionsPer5Min: number;
        maxActionsPerAuthorPer10Min: number;
    };
    extraTerms: LexiconTerm[];
    allowTerms: string[];
    updatedAt: string | null;
    updatedBy: string | null;
};

export type AutomodDomainVerdict = "allow" | "watch" | "block";

export type NormalizedText = {
    /** Folded, lowercased, whitespace-collapsed text. */
    text: string;
    /** `offsets[i]` is the index in the original string that produced
     *  `text[i]`. Length always matches `text.length`. */
    offsets: Int32Array;
    /** True when the middle of a very long message was elided. */
    truncated: boolean;
};
