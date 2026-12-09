// VinDevs Guild & Partner Network, the vocabulary.
//
// One file owns every term, status, rule and question in the network so a
// label never drifts between the application form, the review console, the
// public directory and the Discord card.
//
// Two statuses exist and they mean different things:
//
//   Guild    free. "This is a recognised community participating in the
//            VinDevs network." It is NOT a statement about quality.
//   Partner  paid. "This community qualified for, and subscribes to, VinDevs
//            Partner infrastructure."
//
// Verification is a THIRD, orthogonal thing: "VinDevs has verified important
// information about this organization and its leadership." It is never sold,
// never implied by Partner status, and never granted by paying. See
// VERIFICATION_IS_NOT_FOR_SALE at the bottom of this file.

import type {
    NetworkApplicationKind,
    NetworkApplicationStatus,
    NetworkMemberStatus,
    NetworkTier,
} from "@/../generated/prisma";

/** Bump when public/ux/network.css or public/ux/network.js changes. */
export const NETWORK_ASSET_VERSION = "20261109-utils-e";

export const TIER_LABELS: Record<NetworkTier, string> = {
    GUILD: "Guild",
    PARTNER: "Partner",
};

export const MEMBER_STATUS_LABELS: Record<NetworkMemberStatus, string> = {
    PENDING: "Pending",
    ACTIVE: "Active",
    SUSPENDED: "Suspended",
    LEFT: "Left the network",
};

export const APPLICATION_KIND_LABELS: Record<NetworkApplicationKind, string> = {
    GUILD: "Guild membership",
    PARTNER: "Partner qualification",
};

export const APPLICATION_STATUS_LABELS: Record<
    NetworkApplicationStatus,
    string
> = {
    DRAFT: "Draft",
    SUBMITTED: "Submitted",
    UNDER_REVIEW: "Under review",
    CHANGES_REQUESTED: "Changes requested",
    APPROVED: "Approved",
    REJECTED: "Not accepted",
    WITHDRAWN: "Withdrawn",
};

/**
 * Statuses that have not reached a decision yet. Every decision write is a
 * conditional update against this list, so two reviewers acting at the same
 * instant cannot both win. (Copied from the careers pipeline, which is the
 * only race-safe review flow in the repo.)
 */
export const UNDECIDED_APPLICATION_STATUSES = [
    "SUBMITTED",
    "UNDER_REVIEW",
    "CHANGES_REQUESTED",
] as const satisfies readonly NetworkApplicationStatus[];

export const isUndecidedApplicationStatus = (
    value: unknown,
): value is NetworkApplicationStatus =>
    typeof value === "string" &&
    (UNDECIDED_APPLICATION_STATUSES as readonly string[]).includes(value);

/** Events the applicant is allowed to see on their own timeline. */
export const APPLICANT_VISIBLE_EVENTS = new Set([
    "submitted",
    "resubmitted",
    "changes_requested",
    "approved",
    "rejected",
    "withdrawn",
    "member_created",
]);

// ---------------------------------------------------------------------------
// Network rules
// ---------------------------------------------------------------------------

/**
 * Version of the network rules an applicant accepts.
 *
 * Stored on both the application and the member row. Versioned so that
 * changing the rules never silently re-interprets an acceptance someone made
 * against different text, a member on an old version is asked to re-accept
 * rather than being assumed to agree.
 */
export const NETWORK_RULES_VERSION = "2026-08-12";

export type NetworkRule = {
    key: string;
    title: string;
    detail: string;
};

/**
 * What a community agrees to by joining. Deliberately short and behavioural:
 * these are the conditions of association, not a code of conduct for someone
 * else's server. A Guild keeps its own internal rules (see INDEPENDENCE).
 */
export const NETWORK_RULES: NetworkRule[] = [
    {
        key: "real-community",
        title: "Be a real, functioning community",
        detail: "An active server with real members and real activity. Size is not a requirement; existing only to collect network benefits is a disqualification.",
    },
    {
        key: "identifiable-leadership",
        title: "Have identifiable leadership",
        detail: "One named owner or leadership team that VinDevs can reach and that can answer for the community's decisions.",
    },
    {
        key: "relevance",
        title: "Be relevant to the field",
        detail: "Roblox development, creation, hiring, assets, or an adjacent creator discipline.",
    },
    {
        key: "no-fraud",
        title: "Do not facilitate fraud",
        detail: "No knowingly hosting, enabling or protecting scams, chargeback fraud, account theft, malicious files or exploitation of members.",
    },
    {
        key: "moderation",
        title: "Moderate the community",
        detail: "Published rules and enough enforcement that VinDevs can safely associate the network with your server.",
    },
    {
        key: "member-safety",
        title: "Protect minors and vulnerable members",
        detail: "Act on grooming, harassment and sexual content involving minors. Reports involving member safety are escalated to VinDevs immediately.",
    },
    {
        key: "honest-representation",
        title: "Represent the network honestly",
        detail: "Do not claim VinDevs endorses your work, guarantees your members, or has verified you unless that is literally true of your listing.",
    },
    {
        key: "no-farming",
        title: "Do not manufacture activity",
        detail: "No self-referrals, wash trading, alt accounts, fake members, fake transactions or event manipulation to influence contribution scoring.",
    },
];

/**
 * What VinDevs commits to in return. A rules section that only binds one side
 * reads as terms of service, not a network agreement.
 */
export const NETWORK_COMMITMENTS: NetworkRule[] = [
    {
        key: "independence",
        title: "Your community stays yours",
        detail: "VinDevs does not own, operate or control a participating community. Your branding, ownership, staff hierarchy and internal rules remain yours.",
    },
    {
        key: "written-decisions",
        title: "Decisions come with a reason",
        detail: "Every application is answered by a person, in writing, whether or not it is accepted.",
    },
    {
        key: "no-paid-credibility",
        title: "Money never buys standing",
        detail: "Partner subscription pays for infrastructure and programs. It does not buy verification, reputation, safety claims, guaranteed recommendations or immunity from moderation.",
    },
    {
        key: "leaving",
        title: "You can leave",
        detail: "A community can withdraw from the network at any time. Its listing comes down; work already delivered through VinDevs is unaffected.",
    },
];

// ---------------------------------------------------------------------------
// Partner standards
// ---------------------------------------------------------------------------

export type PartnerStandard = {
    key: string;
    title: string;
    detail: string;
};

/**
 * What is assessed for Partner status. Published so an applicant can read the
 * bar before paying anything, the order is Apply → Review → Qualify →
 * Subscribe, and a community that does not meet the bar is not charged.
 */
export const PARTNER_STANDARDS: PartnerStandard[] = [
    {
        key: "legitimacy",
        title: "Legitimacy",
        detail: "The organization and the people leading it can be reasonably verified.",
    },
    {
        key: "activity",
        title: "Activity",
        detail: "Demonstrable ongoing activity, rather than a server that exists to hold a Partner badge.",
    },
    {
        key: "management",
        title: "Management",
        detail: "Leadership that can communicate and coordinate with VinDevs on a schedule.",
    },
    {
        key: "reputation",
        title: "Reputation",
        detail: "No significant unresolved history of scams, fraud or exploitation that could reach members of the network.",
    },
    {
        key: "moderation",
        title: "Moderation",
        detail: "Reasonable rules and evidence that they are actually enforced.",
    },
    {
        key: "compatibility",
        title: "Network compatibility",
        detail: "A plausible contribution to the ecosystem. Contribution is not size, a hundred active developers can be worth more than five thousand idle members.",
    },
];

// ---------------------------------------------------------------------------
// Application questions
// ---------------------------------------------------------------------------

export type NetworkQuestion = {
    key: string;
    label: string;
    help?: string;
    /** Rendered as a textarea when true. */
    long?: boolean;
    required: boolean;
    maxLength: number;
    /** Only asked on a PARTNER application. */
    partnerOnly?: boolean;
};

/**
 * The free-text part of the application. The Discord invite, the rules
 * summary/link and the rules acceptance are NOT here, they are first-class
 * columns on NetworkApplication because they are required of every applicant
 * and are read by the review console directly.
 */
export const NETWORK_APPLICATION_QUESTIONS: NetworkQuestion[] = [
    {
        key: "about",
        label: "What is this community?",
        help: "What it is for, who it is for, and how long it has existed.",
        long: true,
        required: true,
        maxLength: 1200,
    },
    {
        key: "activity",
        label: "What does activity look like week to week?",
        help: "Be concrete: what actually happens, and roughly how often.",
        long: true,
        required: true,
        maxLength: 800,
    },
    {
        key: "leadership",
        label: "Who leads it?",
        help: "Names or Discord handles of the owner and anyone who can speak for the community.",
        long: true,
        required: true,
        maxLength: 600,
    },
    {
        key: "moderation",
        label: "How is it moderated?",
        help: "Team size, how reports are handled, and what gets someone removed.",
        long: true,
        required: true,
        maxLength: 800,
    },
    {
        key: "history",
        label: "Is there anything in this community's history we should know?",
        help: "Past disputes, scam accusations, ownership changes, rebrands. Disclosing something is not disqualifying; discovering it later is.",
        long: true,
        required: false,
        maxLength: 800,
    },
    {
        key: "contribution",
        label: "What would this community contribute to the network?",
        long: true,
        required: true,
        maxLength: 800,
        partnerOnly: true,
    },
    {
        key: "expectations",
        label: "What do you want out of Partner status?",
        help: "So the review can tell you plainly whether this program provides it.",
        long: true,
        required: true,
        maxLength: 800,
        partnerOnly: true,
    },
];

export const questionsForKind = (kind: NetworkApplicationKind) =>
    NETWORK_APPLICATION_QUESTIONS.filter(
        (question) => kind === "PARTNER" || !question.partnerOnly,
    );

// ---------------------------------------------------------------------------
// Field limits, shared by the form, the API and the review console so a
// value that renders is always a value that could be stored.
// ---------------------------------------------------------------------------

export const LIMITS = {
    communityName: 80,
    inviteUrl: 200,
    rulesUrl: 300,
    rulesSummary: 1000,
    reviewerMessage: 1500,
    note: 2000,
    tagline: 140,
    about: 2000,
    highlight: 120,
    highlights: 8,
    linkLabel: 40,
    links: 6,
    focusArea: 40,
    focusAreas: 8,
} as const;

/** A rejection or a changes-requested decision must say why. */
export const MIN_DECISION_REASON_LENGTH = 12;

/**
 * VERIFICATION_IS_NOT_FOR_SALE
 *
 * `NetworkMember.verified` is set only by a superuser action, is never written
 * by any payment path, and is never implied by `tier === "PARTNER"`. If a
 * future change makes verification a plan feature, it stops being verification
 * and becomes a receipt. Keep these three concepts separate on every surface:
 *
 *   Guild    → participates in the network
 *   Verified → VinDevs checked the organization and its leadership
 *   Partner  → qualified for, and subscribes to, Partner infrastructure
 */
export const VERIFICATION_IS_NOT_FOR_SALE = true;

/**
 * INDEPENDENCE
 *
 * A participating community keeps its branding, ownership, staff hierarchy,
 * Discord server and internal rules. Network requirements constrain how a
 * community behaves toward the network and its members, nothing else. Any
 * feature that would let VinDevs administer a member's Discord server through
 * network membership is out of scope by design, not by omission.
 */
export const INDEPENDENCE = true;
