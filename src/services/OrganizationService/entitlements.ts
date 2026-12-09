import { Prisma } from "@/utils/prisma";

/**
 * The single source of truth for what an organization is allowed to do.
 *
 * Nothing outside this file may read `Organization.tier` or `planStatus`
 * directly. Grace periods, grandfathering and the free-tier ceiling are all
 * decided here so a gate can never drift from the plan that pays for it.
 *
 * Two tiers exist:
 *   workroom      free, always available, genuinely useful on its own
 *   organization  paid annual term (see Payments/catalog.ts org plans)
 *
 * Grandfathered orgs, every org that existed before plans shipped, resolve
 * as paid, permanently, with no seat ceiling and no expiry. They are never
 * downgraded by the expiry sweep.
 */

export type OrgTier = "workroom" | "organization";

export type OrgPlanStatus =
    | "none"
    | "active"
    | "grace"
    | "expired"
    | "grandfathered";

export type OrgFeature =
    /** Opt in to marketplace/talent discovery. */
    | "org.discoverable"
    /** A public /orgs/:slug storefront that anyone can visit. */
    | "org.publicPage"
    /** Publish Talent (b2c) / Studios (b2b) marketplace listings as the org. */
    | "marketplace.listings"
    /** Protected deals where the organization is the party on the contract. */
    | "deals.orgOwned"
    /** Sell asset-marketplace listings under the org. */
    | "assets.orgOwned"
    /** The 3D knowledge world over the org's own work. */
    | "knowledge.graph"
    /** Eligible to APPLY for the verified badge. Never grants it. */
    | "verified.eligible"
    /** Activity beyond the free retention window, plus export. */
    | "activity.fullHistory"
    /** The billing surface itself. */
    | "billing.portal";

const PAID_FEATURES: OrgFeature[] = [
    "org.discoverable",
    "org.publicPage",
    "marketplace.listings",
    "deals.orgOwned",
    "assets.orgOwned",
    "knowledge.graph",
    "verified.eligible",
    "activity.fullHistory",
    "billing.portal",
];

/**
 * What a free Workroom gets. Deliberately not empty, a free tier that cannot
 * do real work is a demo, and a demo does not convert. Workrooms get the whole
 * internal surface (identity, people, projects, documents, activity, presence);
 * what they do not get is the org's public and commercial existence.
 */
const FREE_FEATURES: OrgFeature[] = [];

/** Members a free Workroom may hold, owner included. */
export const WORKROOM_SEAT_LIMIT = 3;
/** Members a paid Organization may hold, owner included. */
export const ORGANIZATION_SEAT_LIMIT = 25;
/** Free Workrooms one owner may create. */
export const WORKROOM_LIMIT_PER_OWNER = 1;
/** Days a lapsed paid term keeps every feature switched on. */
export const PLAN_GRACE_DAYS = 14;
/** Days of activity history a free Workroom can see. */
export const WORKROOM_ACTIVITY_DAYS = 30;

/**
 * The instant paid plans began.
 *
 * Any organization created before this and still carrying no plan decision is
 * treated as grandfathered on read, not just by the backfill script. Without
 * this, a deploy that reached users before scripts/backfill-org-plans.ts ran
 * would silently strip every existing organization of its public page,
 * listings and knowledge graph, taking away what people already had, which is
 * the one outcome this tier split must never produce.
 *
 * The backfill then materializes the same decision so it is visible in the row
 * rather than inferred; both paths agree by construction.
 */
export const PLAN_CUTOVER_AT = new Date("2026-08-12T00:00:00.000Z");

export const TIER_LABELS: Record<OrgTier, string> = {
    workroom: "Workroom",
    organization: "Organization",
};

export type OrgEntitlements = {
    tier: OrgTier;
    status: OrgPlanStatus;
    /** Paid features are on: an active term, its grace window, or grandfathered. */
    isPaid: boolean;
    /** Term lapsed and we are inside the grace window. */
    inGrace: boolean;
    /** Never expires, never downgraded, no seat ceiling. */
    isGrandfathered: boolean;
    /** null = unlimited. */
    seatLimit: number | null;
    /** null = never expires. */
    expiresAt: Date | null;
    graceEndsAt: Date | null;
    /** Days of activity history visible. null = unlimited. */
    activityRetentionDays: number | null;
    /** Org is archived: read-only regardless of plan. */
    isArchived: boolean;
    features: Set<OrgFeature>;
};

type OrgPlanLike = {
    tier?: string | null;
    planStatus?: string | null;
    planCurrentPeriodEnd?: Date | string | null;
    planGraceEndsAt?: Date | string | null;
    planSeatLimit?: number | null;
    status?: string | null;
    createdAt?: Date | string | null;
};

const toDate = (value: Date | string | null | undefined): Date | null => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
};

export const normalizeOrgTier = (value: unknown): OrgTier =>
    value === "organization" ? "organization" : "workroom";

/**
 * Resolve entitlements from an already-loaded org row. Pure and synchronous so
 * it can be called inside a render loop without a query per card.
 *
 * The stored `planStatus` is advisory: expiry is recomputed from the dates on
 * every read, so a lapsed term stops paying for features the moment it lapses
 * even if the nightly sweep has not run yet.
 */
export const resolveOrgEntitlementsFrom = (
    org: OrgPlanLike | null | undefined,
    now: Date = new Date(),
): OrgEntitlements => {
    const isArchived = org?.status === "archived";

    if (!org) {
        return {
            tier: "workroom",
            status: "none",
            isPaid: false,
            inGrace: false,
            isGrandfathered: false,
            seatLimit: WORKROOM_SEAT_LIMIT,
            expiresAt: null,
            graceEndsAt: null,
            activityRetentionDays: WORKROOM_ACTIVITY_DAYS,
            isArchived: false,
            features: new Set(FREE_FEATURES),
        };
    }

    const storedStatus = (org.planStatus ?? "none") as OrgPlanStatus;
    // An org that predates paid plans and has never had a plan decision keeps
    // everything, whether or not the backfill has run yet. See PLAN_CUTOVER_AT.
    const createdAt = toDate(org.createdAt);
    const predatesPlans =
        storedStatus === "none" &&
        Boolean(createdAt) &&
        createdAt!.getTime() < PLAN_CUTOVER_AT.getTime();
    const isGrandfathered = storedStatus === "grandfathered" || predatesPlans;
    const periodEnd = toDate(org.planCurrentPeriodEnd);
    const graceEnd = toDate(org.planGraceEndsAt);

    let status: OrgPlanStatus = storedStatus;
    let isPaid = false;
    let inGrace = false;

    if (isGrandfathered) {
        isPaid = true;
    } else if (normalizeOrgTier(org.tier) === "organization") {
        if (periodEnd && periodEnd.getTime() > now.getTime()) {
            status = "active";
            isPaid = true;
        } else if (graceEnd && graceEnd.getTime() > now.getTime()) {
            // Term lapsed but we are inside grace: everything stays on. A
            // customer whose card expired keeps working while they fix it.
            status = "grace";
            isPaid = true;
            inGrace = true;
        } else {
            status = "expired";
        }
    } else {
        status = storedStatus === "none" ? "none" : storedStatus;
    }

    const tier: OrgTier = isPaid ? "organization" : normalizeOrgTier(org.tier);

    // An archived org is read-only. It keeps its tier for display and for a
    // clean restore, but no feature may be exercised while archived.
    const features = new Set<OrgFeature>(
        isArchived ? [] : isPaid ? PAID_FEATURES : FREE_FEATURES,
    );

    const seatLimit = isGrandfathered
        ? (org.planSeatLimit ?? null)
        : isPaid
          ? (org.planSeatLimit ?? ORGANIZATION_SEAT_LIMIT)
          : WORKROOM_SEAT_LIMIT;

    return {
        tier,
        status,
        isPaid,
        inGrace,
        isGrandfathered,
        seatLimit,
        expiresAt: isGrandfathered ? null : periodEnd,
        graceEndsAt: isGrandfathered ? null : graceEnd,
        activityRetentionDays: isPaid ? null : WORKROOM_ACTIVITY_DAYS,
        isArchived,
        features,
    };
};

/** Load an org by id and resolve its entitlements. */
export const resolveOrgEntitlements = async (
    orgId: string | null | undefined,
    now: Date = new Date(),
): Promise<OrgEntitlements> => {
    if (!orgId) return resolveOrgEntitlementsFrom(null, now);
    const org = await Prisma.organization.findUnique({ where: { id: orgId } });
    return resolveOrgEntitlementsFrom(org, now);
};

/** Non-throwing feature check against an already-loaded org row. */
export const orgHasFeatureFrom = (
    org: OrgPlanLike | null | undefined,
    feature: OrgFeature,
    now: Date = new Date(),
) => resolveOrgEntitlementsFrom(org, now).features.has(feature);

/** Non-throwing feature check by org id. */
export const orgHasFeature = async (
    orgId: string | null | undefined,
    feature: OrgFeature,
    now: Date = new Date(),
) => (await resolveOrgEntitlements(orgId, now)).features.has(feature);

export class OrgPlanError extends Error {
    constructor(
        message: string,
        public readonly reason: "upgrade-required" | "seat-limit" | "archived",
        public readonly feature?: OrgFeature,
    ) {
        super(message);
        this.name = "OrgPlanError";
    }
}

/**
 * Route/service guard: throw unless the org's plan covers `feature`.
 * Map OrgPlanError to a 402-style upgrade prompt at the call site.
 */
export const requireOrgFeature = async (
    orgId: string,
    feature: OrgFeature,
    now: Date = new Date(),
) => {
    const entitlements = await resolveOrgEntitlements(orgId, now);
    if (entitlements.isArchived) {
        throw new OrgPlanError(
            "This organization is archived and is read-only.",
            "archived",
            feature,
        );
    }
    if (!entitlements.features.has(feature)) {
        throw new OrgPlanError(
            "That is part of the Organization plan.",
            "upgrade-required",
            feature,
        );
    }
    return entitlements;
};

/**
 * Seat check, called before a membership or invite is created. Counts active
 * and invited rows together: a pending invite holds a seat, otherwise the limit
 * is trivially bypassed by inviting everyone at once.
 */
export const assertSeatAvailable = async (orgId: string) => {
    const entitlements = await resolveOrgEntitlements(orgId);
    if (entitlements.seatLimit === null) return entitlements;
    const [members, invites] = await Promise.all([
        Prisma.orgMembership.count({
            where: { orgId, status: { in: ["active", "invited"] } },
        }),
        // Only live invites hold a seat. An expired link is already refused at
        // redemption, so counting it would let a Workroom that once minted a
        // couple of links nobody opened sit at its ceiling permanently.
        Prisma.orgInvite.count({
            where: { orgId, acceptedAt: null, expiresAt: { gt: new Date() } },
        }),
    ]);
    if (members + invites >= entitlements.seatLimit) {
        throw new OrgPlanError(
            entitlements.isPaid
                ? `This organization is at its ${entitlements.seatLimit}-seat limit.`
                : `A free ${TIER_LABELS.workroom} holds ${entitlements.seatLimit} people. Upgrade to add more.`,
            "seat-limit",
        );
    }
    return entitlements;
};

const DAY_MS = 86_400_000;

/**
 * Apply a paid annual term. Called only from Stripe fulfillment.
 *
 * Terms extend rather than replace: paying again while still active adds to the
 * remaining time instead of discarding it, mirroring grantPremium. A
 * grandfathered org is never touched, it already has everything, permanently,
 * and overwriting its status would quietly hand it an expiry date.
 */
export const applyOrgPaidTerm = async (input: {
    orgId: string;
    planKey: string;
    days: number;
    paymentTransactionId?: string | null;
    stripeCustomerId?: string | null;
    seatLimit?: number | null;
    now?: Date;
}) => {
    const now = input.now ?? new Date();
    const org = await Prisma.organization.findUnique({
        where: { id: input.orgId },
    });
    if (!org) throw new Error("Organization not found.");
    if (org.planStatus === "grandfathered") return org;

    const currentEnd = toDate(org.planCurrentPeriodEnd);
    const base =
        currentEnd && currentEnd.getTime() > now.getTime()
            ? currentEnd.getTime()
            : now.getTime();
    const periodEnd = new Date(base + Math.max(1, input.days) * DAY_MS);

    return Prisma.organization.update({
        where: { id: input.orgId },
        data: {
            tier: "organization",
            planStatus: "active",
            planKey: input.planKey,
            planStartedAt: org.planStartedAt ?? now,
            planCurrentPeriodEnd: periodEnd,
            planGraceEndsAt: new Date(
                periodEnd.getTime() + PLAN_GRACE_DAYS * DAY_MS,
            ),
            planSeatLimit: input.seatLimit ?? ORGANIZATION_SEAT_LIMIT,
            planLastPaymentId: input.paymentTransactionId ?? undefined,
            stripeCustomerId: input.stripeCustomerId ?? undefined,
        },
    });
};

/**
 * Downgrade every organization whose paid term and grace window have both
 * elapsed. Destroys nothing: the tier drops to `workroom` and features switch
 * off, while memberships, listings, documents and activity are all retained.
 * Over-limit rows are suspended or unpublished elsewhere, never deleted.
 *
 * Grandfathered orgs are excluded by the tier+status filter and can never be
 * downgraded by this sweep.
 */
export const sweepOrgPlanExpiry = async (now: Date = new Date()) => {
    const lapsed = await Prisma.organization.findMany({
        where: {
            tier: "organization",
            planStatus: { in: ["active", "grace"] },
        },
    });

    const downgraded: string[] = [];
    for (const org of lapsed) {
        const state = resolveOrgEntitlementsFrom(org, now);
        if (state.isPaid) {
            // Still covered, but the stored status may have drifted from the
            // dates (active -> grace). Keep the row honest.
            if (state.status !== org.planStatus) {
                await Prisma.organization.update({
                    where: { id: org.id },
                    data: { planStatus: state.status },
                });
            }
            continue;
        }
        await Prisma.organization.update({
            where: { id: org.id },
            data: {
                tier: "workroom",
                planStatus: "expired",
                planSeatLimit: WORKROOM_SEAT_LIMIT,
                // Discovery is a paid feature; leaving it true would keep an
                // unpaid org in the talent feeds.
                discoverable: false,
            },
        });
        downgraded.push(org.id);
    }
    return { checked: lapsed.length, downgraded };
};

/**
 * Decide which rate an owner pays for a given organization's term.
 *
 * There is one product sold at two rates: the first organization someone runs
 * is cheaper than any they add afterwards. This MUST be resolved on the server
 * and never accepted from the request, a client that could name its own pack
 * would simply always name the cheap one.
 *
 * The organization being purchased is excluded from the count, so upgrading the
 * free Workroom you started with is still a first organization. Archived orgs
 * are excluded too: something you have wound down should not keep charging you
 * the higher rate forever.
 */
export const resolveOrgPlanRate = async (input: {
    ownerUserId: string;
    /** The org being bought for. Excluded from the "do you already run one" count. */
    orgId: string;
}): Promise<"first" | "additional"> => {
    const others = await Prisma.organization.count({
        where: {
            ownerUserId: input.ownerUserId,
            status: "active",
            id: { not: input.orgId },
            // Only an organization counts. A free Workroom is not one yet, so
            // holding one does not push you onto the higher rate.
            tier: "organization",
        },
    });
    return others > 0 ? "additional" : "first";
};

/**
 * Copy for an upgrade prompt. Kept beside the entitlement definitions so the
 * reason a surface is locked and the surface itself can never disagree.
 */
export const FEATURE_UPGRADE_COPY: Record<OrgFeature, string> = {
    "org.discoverable":
        "Being listed in talent and studio discovery is part of the Organization plan.",
    "org.publicPage":
        "A public organization page is part of the Organization plan.",
    "marketplace.listings":
        "Publishing marketplace listings as the organization is part of the Organization plan.",
    "deals.orgOwned":
        "Putting the organization on the contract is part of the Organization plan.",
    "assets.orgOwned":
        "Selling assets under the organization is part of the Organization plan.",
    "knowledge.graph":
        "The knowledge graph is part of the Organization plan.",
    "verified.eligible":
        "Applying for verification is part of the Organization plan.",
    // No export exists yet, so the plan does not promise one.
    "activity.fullHistory": `Free ${TIER_LABELS.workroom}s keep ${WORKROOM_ACTIVITY_DAYS} days of activity. The full history is part of the Organization plan.`,
    "billing.portal": "Billing is part of the Organization plan.",
};
