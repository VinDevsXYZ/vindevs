import { Prisma } from "@/utils/prisma";
import type { NetworkMember, NetworkTier } from "@/../generated/prisma";

/**
 * The single source of truth for what a network member's plan pays for.
 *
 * NOTHING outside this file may read `NetworkMember.planStatus`,
 * `planCurrentPeriodEnd`, `planGraceEndsAt` or `tier` to make a decision.
 * Grace periods and expiry are decided here so a gate can never drift from the
 * subscription that pays for it.
 *
 * This is the second of the two new permission layers, and it is orthogonal to
 * permissions.ts:
 *
 *   permissions.ts  "may this PERSON act for this community"
 *   entitlements.ts "does this COMMUNITY's plan cover this feature"
 *
 * Commercial actions require both. Checking only one is the bug class that
 * already exists elsewhere in this codebase.
 *
 * THREE THINGS A SUBSCRIPTION DOES NOT BUY, enforced here by omission:
 *   - verification (`NetworkMember.verified` is never written by a plan path)
 *   - qualification (a community must pass review BEFORE it can subscribe)
 *   - staff access (no feature below resolves a StaffAccessSnapshot)
 */

export type PartnerPlanStatus = "none" | "active" | "grace" | "expired";

export type NetworkFeature =
    /** The Partner dashboard surface itself. */
    | "partner.dashboard"
    /** Enhanced directory presence: richer card, more profile sections. */
    | "partner.enhancedProfile"
    /** Eligible for featured placement in discovery. Never guarantees it. */
    | "partner.discoveryBoost"
    /** Contribution + marketplace performance reporting for the community. */
    | "partner.analytics"
    /** A named VinDevs contact and the escalation form that reaches them. */
    | "partner.agent"
    /** The staff-network request surface (a request form, never staff access). */
    | "partner.staffRequests"
    /** Submit events for VinDevs support and cross-Guild programs. */
    | "partner.eventSupport"
    /** The community's members are eligible for the Top Creator program. */
    | "partner.topCreator"
    /** Contribution-based reward pool participation. */
    | "partner.contributionRewards";

const PARTNER_FEATURES: NetworkFeature[] = [
    "partner.dashboard",
    "partner.enhancedProfile",
    "partner.discoveryBoost",
    "partner.analytics",
    "partner.agent",
    "partner.staffRequests",
    "partner.eventSupport",
    "partner.topCreator",
    "partner.contributionRewards",
];

/**
 * What a free Guild gets. Deliberately not empty: the network only works if
 * joining it for free is genuinely worth doing. A free Guild gets a real
 * listing, real discovery and real marketplace participation, what it does
 * not get is Partner infrastructure.
 */
const GUILD_FEATURES: NetworkFeature[] = [];

/** Days a lapsed Partner term keeps every feature switched on. */
export const PARTNER_GRACE_DAYS = 14;

/**
 * Monthly event-support allowance, in USD, for an active Partner.
 *
 * This is an ALLOWANCE against approved event costs, not a cash rebate and not
 * a rollover balance. Nothing in this codebase moves money on it; it is a
 * ceiling that the (superuser-reviewed) event-support flow checks against.
 * Presenting it as "pay $X, get $20 back" would make the subscription a
 * rebate scheme, which is exactly what the program is designed not to be.
 */
export const PARTNER_EVENT_SUPPORT_USD_PER_MONTH = 20;

export type NetworkEntitlements = {
    tier: NetworkTier;
    status: PartnerPlanStatus;
    /** Partner features are on: an active term or its grace window. */
    isPartner: boolean;
    /** Term lapsed and we are inside the grace window. */
    inGrace: boolean;
    /** null = no term. */
    expiresAt: Date | null;
    graceEndsAt: Date | null;
    /** Suspended or left: read-only regardless of what was paid. */
    isReadOnly: boolean;
    /** Monthly event-support ceiling in USD. 0 when not an active Partner. */
    eventSupportUsd: number;
    features: Set<NetworkFeature>;
};

type PlanLike = Pick<
    NetworkMember,
    | "tier"
    | "planStatus"
    | "planCurrentPeriodEnd"
    | "planGraceEndsAt"
    | "status"
> | null;

const toDate = (value: Date | string | null | undefined): Date | null => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
};

const emptyEntitlements = (): NetworkEntitlements => ({
    tier: "GUILD",
    status: "none",
    isPartner: false,
    inGrace: false,
    expiresAt: null,
    graceEndsAt: null,
    isReadOnly: false,
    eventSupportUsd: 0,
    features: new Set(GUILD_FEATURES),
});

/**
 * Resolve entitlements from an already-loaded row. Pure and synchronous so a
 * directory render can call it per card without a query each time.
 *
 * The stored `planStatus` is ADVISORY. Expiry is recomputed from the dates on
 * every read, so a lapsed term stops paying for features the moment it lapses,
 * whether or not the sweep has run. Deliberately no grandfathering: the
 * network is new, no community has ever paid for it, and a date-based
 * grandfather constant is how the org tier accidentally made every existing
 * row permanently paid.
 */
export const resolveNetworkEntitlementsFrom = (
    member: PlanLike,
    now: Date = new Date(),
): NetworkEntitlements => {
    if (!member) return emptyEntitlements();

    const isReadOnly =
        member.status === "SUSPENDED" || member.status === "LEFT";

    // A suspended community keeps its tier for display but exercises nothing.
    // Without this, a suspended Partner would keep publishing and keep
    // collecting contribution rewards while under moderation.
    if (isReadOnly) {
        return {
            ...emptyEntitlements(),
            tier: member.tier,
            status: (member.planStatus ?? "none") as PartnerPlanStatus,
            isReadOnly: true,
        };
    }

    if (member.tier !== "PARTNER") {
        return { ...emptyEntitlements(), tier: member.tier };
    }

    const periodEnd = toDate(member.planCurrentPeriodEnd);
    const graceEnd =
        toDate(member.planGraceEndsAt) ??
        (periodEnd
            ? new Date(
                  periodEnd.getTime() +
                      PARTNER_GRACE_DAYS * 24 * 60 * 60 * 1000,
              )
            : null);

    const termLive = Boolean(periodEnd && periodEnd.getTime() > now.getTime());
    const graceLive =
        !termLive && Boolean(graceEnd && graceEnd.getTime() > now.getTime());

    const status: PartnerPlanStatus = termLive
        ? "active"
        : graceLive
          ? "grace"
          : periodEnd
            ? "expired"
            : "none";

    const isPartner = termLive || graceLive;

    return {
        tier: member.tier,
        status,
        isPartner,
        inGrace: graceLive,
        expiresAt: periodEnd,
        graceEndsAt: graceEnd,
        isReadOnly: false,
        // The allowance stops the moment the term lapses. Grace keeps features
        // on so nothing breaks mid-month; it does not keep funding on.
        eventSupportUsd: termLive ? PARTNER_EVENT_SUPPORT_USD_PER_MONTH : 0,
        features: new Set(isPartner ? PARTNER_FEATURES : GUILD_FEATURES),
    };
};

export const networkHasFeatureFrom = (
    member: PlanLike,
    feature: NetworkFeature,
    now: Date = new Date(),
) => resolveNetworkEntitlementsFrom(member, now).features.has(feature);

export const resolveNetworkEntitlements = async (memberId: string) => {
    const member = await Prisma.networkMember.findUnique({
        where: { id: memberId },
    });
    return resolveNetworkEntitlementsFrom(member);
};

export class NetworkPlanError extends Error {
    constructor(
        message: string,
        public readonly reason:
            | "not-found"
            | "upgrade-required"
            | "read-only" = "upgrade-required",
    ) {
        super(message);
        this.name = "NetworkPlanError";
    }
}

export const networkPlanStatus = (error: NetworkPlanError) =>
    error.reason === "not-found" ? 404 : 403;

/**
 * Assert a community's plan covers a feature. Throws NetworkPlanError.
 *
 * This is NOT an authorization check on the person, pair it with
 * requireNetworkPermission. See the file header.
 */
export const requireNetworkFeature = async (
    memberId: string,
    feature: NetworkFeature,
) => {
    const member = await Prisma.networkMember.findUnique({
        where: { id: memberId },
    });
    if (!member) {
        throw new NetworkPlanError("Community not found.", "not-found");
    }
    const entitlements = resolveNetworkEntitlementsFrom(member);
    if (entitlements.isReadOnly) {
        throw new NetworkPlanError(
            "This community is suspended from the network.",
            "read-only",
        );
    }
    if (!entitlements.features.has(feature)) {
        throw new NetworkPlanError(
            "Partner status is required for that.",
            "upgrade-required",
        );
    }
    return { member, entitlements };
};

/**
 * The ONLY writer of a paid Partner term.
 *
 * Terms EXTEND from max(now, current end) so renewing early never costs the
 * buyer the remainder of the term they already paid for.
 *
 * Refuses a community that has not been approved as a Partner. This is the
 * code-level expression of the program's central rule: payment does not
 * purchase qualification, so a term can only be applied to a member that
 * review has already moved to the PARTNER tier.
 */
export const applyPartnerPaidTerm = async (input: {
    memberId: string;
    planKey: string;
    days: number;
    paymentId?: string | null;
    now?: Date;
}) => {
    const now = input.now ?? new Date();
    const member = await Prisma.networkMember.findUnique({
        where: { id: input.memberId },
    });
    if (!member) {
        throw new NetworkPlanError("Community not found.", "not-found");
    }
    if (member.tier !== "PARTNER") {
        throw new NetworkPlanError(
            "This community has not qualified for Partner status.",
            "upgrade-required",
        );
    }
    if (member.status !== "ACTIVE") {
        throw new NetworkPlanError(
            "This community is not active in the network.",
            "read-only",
        );
    }

    const currentEnd = toDate(member.planCurrentPeriodEnd);
    const base =
        currentEnd && currentEnd.getTime() > now.getTime() ? currentEnd : now;
    const nextEnd = new Date(
        base.getTime() + Math.max(1, input.days) * 24 * 60 * 60 * 1000,
    );

    return Prisma.networkMember.update({
        where: { id: member.id },
        data: {
            planStatus: "active",
            planKey: input.planKey,
            planStartedAt: member.planStartedAt ?? now,
            planCurrentPeriodEnd: nextEnd,
            planGraceEndsAt: new Date(
                nextEnd.getTime() + PARTNER_GRACE_DAYS * 24 * 60 * 60 * 1000,
            ),
            planLastPaymentId: input.paymentId ?? member.planLastPaymentId,
            partnerSince: member.partnerSince ?? now,
        },
    });
};

/**
 * Move lapsed terms to `expired`. Idempotent; safe to run repeatedly.
 *
 * Unlike the org equivalent, this returns the affected ids so the caller can
 * write an audit line. A term lapsing is exactly the moment a customer asks
 * "when did my features switch off?", and the org sweep records nothing.
 */
export const sweepPartnerPlanExpiry = async (now: Date = new Date()) => {
    const lapsed = await Prisma.networkMember.findMany({
        where: {
            tier: "PARTNER",
            planStatus: { in: ["active", "grace"] },
            planGraceEndsAt: { lt: now },
        },
        select: { id: true, slug: true, planCurrentPeriodEnd: true },
    });

    if (!lapsed.length) return { expired: [] as typeof lapsed };

    await Prisma.networkMember.updateMany({
        where: { id: { in: lapsed.map((entry) => entry.id) } },
        data: { planStatus: "expired" },
    });

    return { expired: lapsed };
};
