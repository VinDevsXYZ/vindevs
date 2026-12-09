/**
 * Community Events (CE), the rulebook.
 *
 * Everything in this file is a direct transcription of the CE Flow Guidebook.
 * It is the single source of truth: routes, pages and the request queue all
 * read the matrix below rather than re-deciding who may do what, so a rule
 * change is one edit here instead of a hunt through the surface code.
 */

// --------------------------------------------------------------------------
// Tiers
// --------------------------------------------------------------------------

/**
 * The guidebook works in three tiers. They map onto the existing staff ranks
 * inside the community_representatives department:
 *
 *   staff       CI (Intern / trial) and CS (base)
 *   senior      CS+ (senior)
 *   management  CM+ (management, team leader, department leader)
 */
export type CeTier = "staff" | "senior" | "management";

export const CE_TIER_ORDER: CeTier[] = ["staff", "senior", "management"];

export const CE_TIER_LABELS: Record<CeTier, string> = {
    staff: "CE Staff (CI / CS)",
    senior: "CE Senior (CS+)",
    management: "CE Management (CM+)",
};

export const CE_TIER_SHORT_LABELS: Record<CeTier, string> = {
    staff: "CS / CI",
    senior: "CS+",
    management: "CM+",
};

export const tierAtLeast = (tier: CeTier, minimum: CeTier) =>
    CE_TIER_ORDER.indexOf(tier) >= CE_TIER_ORDER.indexOf(minimum);

// --------------------------------------------------------------------------
// Permission matrix
// --------------------------------------------------------------------------

export type CeCapability =
    | "submit_event_request"
    | "create_event_draft"
    | "change_hosts"
    | "edit_event"
    | "publish_event"
    | "act_on_request_queue"
    | "archive_event"
    | "moderate_submissions"
    | "launch_giveaway";

/**
 * "request" and "review" are not softer versions of "no", they are the two
 * halves of the queue. "request" means the action is available but lands in the
 * management queue instead of taking effect; "review" means the tier may
 * annotate and endorse someone else's request but cannot be the one to decide.
 */
export type CeCapabilityLevel = "yes" | "request" | "review" | "no";

export const CE_CAPABILITY_LABELS: Record<CeCapability, string> = {
    submit_event_request: "Submit event request",
    create_event_draft: "Create full event draft",
    change_hosts: "Add/change host or co-host",
    edit_event: "Edit event (as host/co-host)",
    publish_event: "Publish / schedule event",
    act_on_request_queue: "Review and act on request queue",
    archive_event: "Archive / close event",
    moderate_submissions: "Moderate submissions",
    launch_giveaway: "Approve and launch giveaway",
};

export const CE_PERMISSION_MATRIX: Record<
    CeCapability,
    Record<CeTier, CeCapabilityLevel>
> = {
    submit_event_request: { staff: "yes", senior: "yes", management: "yes" },
    create_event_draft: { staff: "no", senior: "yes", management: "yes" },
    change_hosts: { staff: "request", senior: "yes", management: "yes" },
    edit_event: { staff: "yes", senior: "yes", management: "yes" },
    publish_event: { staff: "no", senior: "request", management: "yes" },
    act_on_request_queue: { staff: "no", senior: "review", management: "yes" },
    archive_event: { staff: "no", senior: "yes", management: "yes" },
    moderate_submissions: { staff: "yes", senior: "yes", management: "yes" },
    launch_giveaway: { staff: "no", senior: "review", management: "yes" },
};

/** Display order for the matrix, matching the guidebook table. */
export const CE_CAPABILITY_ORDER: CeCapability[] = [
    "submit_event_request",
    "create_event_draft",
    "change_hosts",
    "edit_event",
    "publish_event",
    "act_on_request_queue",
    "archive_event",
    "moderate_submissions",
    "launch_giveaway",
];

export const capabilityLevel = (
    capability: CeCapability,
    tier: CeTier,
): CeCapabilityLevel => CE_PERMISSION_MATRIX[capability][tier];

// --------------------------------------------------------------------------
// Event lifecycle
// --------------------------------------------------------------------------

export type CeState =
    | "DRAFT"
    | "SCHEDULED"
    | "LIVE"
    | "SUBMISSIONS_OPEN"
    | "SUBMISSIONS_CLOSED"
    | "VOTING"
    | "ENDED"
    | "ARCHIVED"
    | "CANCELLED";

export const CE_STATE_LABELS: Record<CeState, string> = {
    DRAFT: "Draft",
    SCHEDULED: "Scheduled",
    LIVE: "Live",
    SUBMISSIONS_OPEN: "Submissions open",
    SUBMISSIONS_CLOSED: "Submissions closed",
    VOTING: "Voting",
    ENDED: "Ended",
    ARCHIVED: "Archived",
    CANCELLED: "Cancelled",
};

/**
 * Legal transitions. Submission events pass through the two extra submission
 * states between LIVE and VOTING; community events go LIVE → ENDED. Both can be
 * cancelled from anywhere before ENDED, and nothing leaves ARCHIVED.
 */
export const CE_STATE_TRANSITIONS: Record<CeState, CeState[]> = {
    DRAFT: ["SCHEDULED", "LIVE", "CANCELLED"],
    SCHEDULED: ["LIVE", "DRAFT", "CANCELLED"],
    LIVE: ["SUBMISSIONS_OPEN", "VOTING", "ENDED", "CANCELLED"],
    SUBMISSIONS_OPEN: ["SUBMISSIONS_CLOSED", "ENDED", "CANCELLED"],
    SUBMISSIONS_CLOSED: ["VOTING", "ENDED", "CANCELLED"],
    VOTING: ["ENDED", "CANCELLED"],
    ENDED: ["ARCHIVED"],
    ARCHIVED: [],
    CANCELLED: ["ARCHIVED"],
};

export const canTransition = (from: CeState, to: CeState) =>
    CE_STATE_TRANSITIONS[from]?.includes(to) ?? false;

/** States where the event is visible to members outside the staff area. */
export const CE_PUBLIC_STATES: CeState[] = [
    "SCHEDULED",
    "LIVE",
    "SUBMISSIONS_OPEN",
    "SUBMISSIONS_CLOSED",
    "VOTING",
    "ENDED",
    "ARCHIVED",
];

export const CE_ACTIVE_STATES: CeState[] = [
    "SCHEDULED",
    "LIVE",
    "SUBMISSIONS_OPEN",
    "SUBMISSIONS_CLOSED",
    "VOTING",
];

// --------------------------------------------------------------------------
// Timed triggers
// --------------------------------------------------------------------------

export type CeTriggerKind =
    | "PUBLISH"
    | "PRE_REGISTRATION_OPEN"
    | "START"
    | "SUBMISSIONS_OPEN"
    | "SUBMISSIONS_CLOSE"
    | "VOTING_OPEN"
    | "WINNERS_ANNOUNCED"
    | "ARCHIVE";

export type CeNotifyAudience =
    | "NONE"
    | "PRE_REGISTERED"
    | "PARTICIPANTS"
    | "ENTRANTS"
    | "ALL";

export type CeTriggerDefinition = {
    kind: CeTriggerKind;
    label: string;
    /** State the event moves to when this fires; null leaves state untouched. */
    stateTo: CeState | null;
    notify: CeNotifyAudience;
    announces: boolean;
    /** Only meaningful for submission-based events. */
    submissionOnly: boolean;
    /** Which event field carries this trigger's time. */
    timeField:
        | "publishAt"
        | "startAt"
        | "submissionsOpenAt"
        | "submissionsCloseAt"
        | "votingOpenAt"
        | "votingCloseAt"
        | "endAt";
    hint: string;
};

/**
 * The guidebook's trigger table, in fire order. Each row can change state,
 * notify a website audience and push a Discord announcement, the three are
 * independent, which is why "publish" is silent and "pre-registration opens"
 * announces without moving state.
 */
export const CE_TRIGGER_DEFINITIONS: CeTriggerDefinition[] = [
    {
        kind: "PUBLISH",
        label: "Event page goes live",
        stateTo: "SCHEDULED",
        notify: "NONE",
        announces: false,
        submissionOnly: false,
        timeField: "publishAt",
        hint: "The page becomes readable. Nothing is announced yet.",
    },
    {
        kind: "PRE_REGISTRATION_OPEN",
        label: "Pre-registration opens",
        stateTo: null,
        notify: "NONE",
        announces: true,
        submissionOnly: false,
        timeField: "publishAt",
        hint: "Ping in the events channel so members can register interest.",
    },
    {
        kind: "START",
        label: "Event starts",
        stateTo: "LIVE",
        notify: "PRE_REGISTERED",
        announces: true,
        submissionOnly: false,
        timeField: "startAt",
        hint: "Everyone who pre-registered is notified; the full announcement fires.",
    },
    {
        kind: "SUBMISSIONS_OPEN",
        label: "Submissions open",
        stateTo: "SUBMISSIONS_OPEN",
        notify: "PARTICIPANTS",
        announces: true,
        submissionOnly: true,
        timeField: "submissionsOpenAt",
        hint: "The submission form opens on the event page.",
    },
    {
        kind: "SUBMISSIONS_CLOSE",
        label: "Submissions close",
        stateTo: "SUBMISSIONS_CLOSED",
        notify: "PARTICIPANTS",
        announces: true,
        submissionOnly: true,
        timeField: "submissionsCloseAt",
        hint: "No further entries are accepted.",
    },
    {
        kind: "VOTING_OPEN",
        label: "Voting opens",
        stateTo: "VOTING",
        notify: "PARTICIPANTS",
        announces: true,
        submissionOnly: true,
        timeField: "votingOpenAt",
        hint: "Staff and premium voting starts; the public round follows.",
    },
    {
        kind: "WINNERS_ANNOUNCED",
        label: "Winners announced",
        stateTo: "ENDED",
        notify: "ENTRANTS",
        announces: true,
        submissionOnly: false,
        timeField: "endAt",
        hint: "Results are revealed and prizes are released to winners.",
    },
    {
        kind: "ARCHIVE",
        label: "Event archived",
        stateTo: "ARCHIVED",
        notify: "NONE",
        announces: false,
        submissionOnly: false,
        timeField: "endAt",
        hint: "The page stays public as a permanent record.",
    },
];

export const triggerDefinition = (kind: CeTriggerKind) =>
    CE_TRIGGER_DEFINITIONS.find((entry) => entry.kind === kind) ?? null;

// --------------------------------------------------------------------------
// Monthly cycle
// --------------------------------------------------------------------------

export type CePhaseKey = "planning" | "practice" | "demo" | "live";

export type CePhaseDefinition = {
    key: CePhaseKey;
    number: 1 | 2 | 3 | 4;
    label: string;
    dayFrom: number;
    /** null means "to the end of the month". */
    dayTo: number | null;
    summary: string;
};

/** VinDevs runs one to two events a month on a fixed four-phase cycle. */
export const CE_PHASES: CePhaseDefinition[] = [
    {
        key: "planning",
        number: 1,
        label: "Planning",
        dayFrom: 1,
        dayTo: 6,
        summary:
            "Base staff plan the concept and propose the budget. A Senior is assigned as host, base staff as co-hosts, and a script writer joins to shape the presentation.",
    },
    {
        key: "practice",
        number: 2,
        label: "Practice",
        dayFrom: 7,
        dayTo: 13,
        summary:
            "The event is rehearsed in the test server: script, coordination, and responses to disciplinary situations. Management decides how edge cases are handled.",
    },
    {
        key: "demo",
        number: 3,
        label: "Staff demo",
        dayFrom: 14,
        dayTo: 20,
        summary:
            "The event is announced publicly. On day 14 the whole staff team runs a mini-demo and submits ratings; improvements land daily through day 20.",
    },
    {
        key: "live",
        number: 4,
        label: "Live event",
        dayFrom: 21,
        dayTo: null,
        summary:
            "The event runs publicly. Submissions, tournaments and participation stay open until the final day of the month.",
    },
];

export const phaseForDay = (day: number): CePhaseDefinition =>
    CE_PHASES.find(
        (phase) => day >= phase.dayFrom && (phase.dayTo === null || day <= phase.dayTo),
    ) ?? CE_PHASES[CE_PHASES.length - 1];

/** Events per month the budget supports. Two is allowed but discouraged. */
export const CE_MONTHLY_EVENT_TARGET = 1;
export const CE_MONTHLY_EVENT_LIMIT = 2;

/** The recording window handed to the Media Team for the YouTube upload. */
export const CE_RECORDING_UPLOAD_WINDOW = { fromDay: 4, toDay: 6 } as const;

// --------------------------------------------------------------------------
// Roles
// --------------------------------------------------------------------------

/** Host is Senior-only; co-hosts are Intern or above. Fixed once underway. */
export const CE_HOST_MINIMUM_TIER: CeTier = "senior";
export const CE_COHOST_MINIMUM_TIER: CeTier = "staff";

// --------------------------------------------------------------------------
// Prizes
// --------------------------------------------------------------------------

export type CePrizeKind =
    | "VINYLS"
    | "VINTOKENS"
    | "ROBUX_GIFTCARD"
    | "GIFT_CARD"
    | "NITRO"
    | "PHYSICAL"
    | "OTHER";

export type CeAwardChannel = "BALANCE_CREDIT" | "INBOX_CODE" | "MANUAL";

export type CePrizeDefinition = {
    kind: CePrizeKind;
    label: string;
    channel: CeAwardChannel;
    /** True when the prize is a code escrowed on the site before launch. */
    escrowed: boolean;
    /** True when the amount field is a whole-number currency quantity. */
    countable: boolean;
    note: string;
};

/**
 * How each prize type actually reaches a winner. Vinyls and VinTokens land
 * instantly on confirmation, that is the whole point of routing prizes
 * through the site, since the old failure mode was a staff member forgetting to
 * hand something over.
 */
export const CE_PRIZE_DEFINITIONS: CePrizeDefinition[] = [
    {
        kind: "VINYLS",
        label: "Vinyls",
        channel: "BALANCE_CREDIT",
        escrowed: false,
        countable: true,
        note: "Credited to the winner's balance the moment the result is confirmed.",
    },
    {
        kind: "VINTOKENS",
        label: "VinTokens",
        channel: "BALANCE_CREDIT",
        escrowed: false,
        countable: true,
        note: "Credited to the winner's balance the moment the result is confirmed.",
    },
    {
        kind: "ROBUX_GIFTCARD",
        label: "Robux gift card",
        channel: "INBOX_CODE",
        escrowed: true,
        countable: false,
        note: "Robux is delivered as a gift card code, never as a direct transfer. The code is escrowed and released to the winner's inbox.",
    },
    {
        kind: "GIFT_CARD",
        label: "Gift card",
        channel: "INBOX_CODE",
        escrowed: true,
        countable: false,
        note: "Escrowed at submission and released to the winner's inbox.",
    },
    {
        kind: "NITRO",
        label: "Discord Nitro",
        channel: "INBOX_CODE",
        escrowed: true,
        countable: false,
        note: "Escrowed at submission and released to the winner's inbox.",
    },
    {
        kind: "PHYSICAL",
        label: "Physical item",
        channel: "MANUAL",
        escrowed: false,
        countable: false,
        note: "The winner receives delivery instructions and a staff task stays open until it is confirmed.",
    },
    {
        kind: "OTHER",
        label: "Other",
        channel: "MANUAL",
        escrowed: false,
        countable: false,
        note: "Tracked as an open task until a staff member confirms delivery.",
    },
];

export const prizeDefinition = (kind: CePrizeKind): CePrizeDefinition =>
    CE_PRIZE_DEFINITIONS.find((entry) => entry.kind === kind) ??
    CE_PRIZE_DEFINITIONS[CE_PRIZE_DEFINITIONS.length - 1];

// --------------------------------------------------------------------------
// Giveaway rules
// --------------------------------------------------------------------------

export type CeEntryRequirement = "OPEN" | "VERIFIED" | "PREMIUM";

export const CE_ENTRY_REQUIREMENT_LABELS: Record<CeEntryRequirement, string> = {
    OPEN: "Open to everyone",
    VERIFIED: "Verified members",
    PREMIUM: "Premium members",
};

export const CE_GIVEAWAY_RULES = {
    /** Minimum prize value in USD. */
    minimumValueUsd: 5,
    /** Nitro Basic sits below the floor and is explicitly allowed. */
    nitroBasicExemptionUsd: 3,
    /** Hours a sponsor must leave between two of their own giveaways. */
    sponsorCooldownHours: 12,
    /** Hours a winner has to acknowledge before a re-draw is triggered. */
    winnerAcknowledgementHours: 48,
    /** Prize kinds that are never accepted: services and anything uncertain. */
    rejectedPrizePatterns: [
        /\bfree\s+ui\b/i,
        /\bfree\s+script(ing)?\b/i,
        /\bfree\s+(build|model|gfx|logo|art|design|commission)\b/i,
        /\bmy\s+services\b/i,
        /\b(a\s+)?shoutout\b/i,
        /\b(tbd|to\s+be\s+decided|surprise|mystery)\b/i,
    ],
} as const;

export const CE_GIVEAWAY_RULE_TEXT: string[] = [
    "Minimum prize value is $5 USD equivalent. Nitro Basic at $3 is exempt; any other exemption needs a management override.",
    "Service or uncertain prizes are not accepted. The prize must be something that can actually be handed over.",
    "Proof of ownership must be uploaded before a request can be approved.",
    "Robux prizes must be in gift card form, never a direct transfer.",
    "The same sponsor cannot run overlapping giveaways, or two giveaways less than 12 hours apart.",
    "The winner has 48 hours to acknowledge the prize before a re-draw is triggered.",
];

// --------------------------------------------------------------------------
// Event content policy
// --------------------------------------------------------------------------

export const CE_CONTENT_POLICY: string[] = [
    "Events focus on Roblox development, education, networking, and the platform's mission.",
    "VinDevs does not organise or fund celebrations of non-platform holidays or religious observances.",
    "VinDevs may acknowledge Islamic holidays in accordance with the values of its ownership and where it is based.",
    "Community groups may independently organise lawful activities within server rules, subject to moderation approval.",
    "Community members remain welcome regardless of faith. Respectful discussion is expected from everyone.",
];

// --------------------------------------------------------------------------
// Retention
// --------------------------------------------------------------------------

/**
 * How long CE data is kept. Nothing here is decorative: each window is the
 * shortest one that still lets the team answer a dispute about a result.
 */
export const CE_RETENTION = {
    /** Escrowed codes are destroyed this long after delivery is confirmed. */
    escrowPurgeAfterDeliveryDays: 7,
    /** Entries for a finished giveaway are pruned after the dispute window. */
    giveawayEntryDays: 90,
    /** Individual ballots are pruned once the result is settled; tallies stay. */
    voteRecordDays: 180,
    /** Audit rows outlive everything else so decisions stay explainable. */
    auditLogDays: 730,
} as const;
