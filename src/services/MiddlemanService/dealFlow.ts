import { Prisma } from "@utils/prisma";
import { createUserNotification } from "@/services/UserNotificationService";
import { recordMarketplaceSignal } from "@/services/MarketplaceSignalService";
import { recordGrowthEvent } from "@/community/telemetry";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { componentsV2Payload } from "@/utils/discordComponentsV2";
import Configuration from "@/Configuration";
import {
    FEATURE_UPGRADE_COPY,
    OrgPlanError,
    orgHasFeatureFrom,
    requireOrgFeature,
} from "@/services/OrganizationService/entitlements";
import { resolveOrgPermissions } from "@/services/OrganizationService/permissions";
import { getOrgProject } from "@/services/OrgProjectService";
import {
    MIDDLEMAN_HOLD_DAYS,
    buildManagedPolicyLines,
    buildPolicySummaryLine,
    calculateFeeUsdAtPercent,
    calculateTotalChargeUsdAtPercent,
    feeLabelForPercent,
    formatUsd,
    resolveCaseFeePercent,
} from "@/services/MiddlemanService/policy";

type CaseRecord = NonNullable<
    Awaited<ReturnType<typeof Prisma.middlemanCase.findUnique>>
>;

/**
 * Protected Deal stage machine.
 *
 * dealStage is the single source of truth for deal-flow cases (null = legacy
 * case, untouched behavior). Every transition below writes dealStage AND the
 * legacy (status, paymentStatus) pair atomically so the three legacy
 * vocabularies (MiddlemanCaseStatus, flow.ts phases, CaseService lifecycle
 * labels) keep rendering correctly. Nothing outside this module should write
 * dealStage.
 */
export type DealStage =
    | "OFFER"
    | "AGREEMENT"
    | "WORKING"
    | "DELIVERY_REVIEW"
    | "PROTECTION"
    | "COMPLETED"
    | "DECLINED"
    | "EXPIRED"
    | "CANCELLED";

export const DEAL_STAGES: DealStage[] = [
    "OFFER",
    "AGREEMENT",
    "WORKING",
    "DELIVERY_REVIEW",
    "PROTECTION",
    "COMPLETED",
    "DECLINED",
    "EXPIRED",
    "CANCELLED",
];

export const DEAL_TERMINAL_STAGES: DealStage[] = [
    "COMPLETED",
    "DECLINED",
    "EXPIRED",
    "CANCELLED",
];

export const OFFER_RESPONSE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const OFFER_EXPIRY_REMINDER_MS = 2 * 60 * 60 * 1000;
export const OFFER_DECLINE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const MAX_OPEN_SENT_OFFERS = 15;
export const PROTECTION_WINDOW_MS = MIDDLEMAN_HOLD_DAYS * 24 * 60 * 60 * 1000;

export const parseDealStage = (value: unknown): DealStage | null => {
    if (typeof value !== "string") return null;
    const upper = value.trim().toUpperCase();
    return (DEAL_STAGES as string[]).includes(upper)
        ? (upper as DealStage)
        : null;
};

export const isDealCase = (
    record: Pick<CaseRecord, "dealStage"> | null | undefined
): boolean => Boolean(record && parseDealStage(record.dealStage));

export const getDealStage = (
    record: Pick<CaseRecord, "dealStage"> | null | undefined
): DealStage | null => (record ? parseDealStage(record.dealStage) : null);

export const isDealTerminalStage = (stage: DealStage | null) =>
    Boolean(stage && DEAL_TERMINAL_STAGES.includes(stage));

/** The persistent Uber-style progress rail. */
export const DEAL_RAIL = [
    { key: "OFFER", label: "Offer" },
    { key: "AGREEMENT", label: "Agreement" },
    { key: "WORKING", label: "Working" },
    { key: "DELIVERY_REVIEW", label: "Delivery" },
    { key: "PROTECTION", label: "Protected release" },
    { key: "COMPLETED", label: "Completed" },
] as const;

export const dealRailIndex = (stage: DealStage): number => {
    switch (stage) {
        case "OFFER":
            return 0;
        case "AGREEMENT":
            return 1;
        case "WORKING":
            return 2;
        case "DELIVERY_REVIEW":
            return 3;
        case "PROTECTION":
            return 4;
        case "COMPLETED":
            return 5;
        default:
            return 0;
    }
};

export type DealPresentation = {
    stage: DealStage;
    /** Feeds CaseService's CaseLifecycleStatus vocabulary. */
    statusLabel: string;
    /** Short human phase label for pills. */
    stageLabel: string;
    tone: "info" | "warning" | "success" | "danger" | "muted";
    railIndex: number;
    /** userId | "both" | null */
    waitingOnId: string | null;
    disputed: boolean;
};

/**
 * Single presentation derivation for deal cases. Yields to legacy terminal
 * writes (a staff cancel/refund/dispute via legacy endpoints wins even when
 * dealStage is stale) so users are never shown "Work in progress" on a
 * refunded deal.
 */
export const deriveDealPresentation = (
    record: Pick<
        CaseRecord,
        | "dealStage"
        | "status"
        | "paymentStatus"
        | "clientId"
        | "developerId"
        | "offerSentById"
        | "fundedAt"
    >
): DealPresentation | null => {
    const stage = getDealStage(record);
    if (!stage) return null;
    const payment = String(record.paymentStatus ?? "")
        .trim()
        .toUpperCase();
    const disputed = payment === "DISPUTED";

    if (disputed) {
        return {
            stage,
            statusLabel: "Disputed",
            stageLabel: "Disputed",
            tone: "danger",
            railIndex: dealRailIndex(stage),
            waitingOnId: null,
            disputed: true,
        };
    }
    if (payment === "REFUNDED") {
        return {
            stage: "CANCELLED",
            // statusLabel used to read "Cancelled" here while stageLabel read
            // "Refunded", and only the stage screen rendered stageLabel, so
            // every list surface reported a refunded deal as cancelled.
            statusLabel: "Refunded",
            stageLabel: "Refunded",
            tone: "danger",
            railIndex: dealRailIndex(stage),
            waitingOnId: null,
            disputed: false,
        };
    }
    // Legacy terminal status wins over a stale dealStage.
    if (record.status === "CANCELLED" && !isDealTerminalStage(stage)) {
        return {
            stage: "CANCELLED",
            statusLabel: "Cancelled",
            stageLabel: "Cancelled",
            tone: "muted",
            railIndex: dealRailIndex(stage),
            waitingOnId: null,
            disputed: false,
        };
    }
    if (record.status === "COMPLETED" && !isDealTerminalStage(stage)) {
        return {
            stage: "COMPLETED",
            statusLabel: "Completed",
            stageLabel: "Completed",
            tone: "success",
            railIndex: 5,
            waitingOnId: null,
            disputed: false,
        };
    }

    const counterparty =
        record.offerSentById === record.clientId
            ? record.developerId
            : record.clientId;

    switch (stage) {
        case "OFFER":
            return {
                stage,
                statusLabel: "Offer pending",
                stageLabel: "Offer sent",
                tone: "info",
                railIndex: 0,
                waitingOnId: counterparty,
                disputed: false,
            };
        case "AGREEMENT":
            return {
                stage,
                statusLabel: "Securing payment",
                stageLabel: "Agreement ready",
                tone: "warning",
                railIndex: 1,
                waitingOnId: record.clientId,
                disputed: false,
            };
        case "WORKING":
            return {
                stage,
                statusLabel: "Work in progress",
                stageLabel: "Working",
                tone: "warning",
                railIndex: 2,
                waitingOnId: record.developerId,
                disputed: false,
            };
        case "DELIVERY_REVIEW":
            return {
                stage,
                statusLabel: "Awaiting client review",
                stageLabel: "Waiting for review",
                tone: "warning",
                railIndex: 3,
                waitingOnId: record.clientId,
                disputed: false,
            };
        case "PROTECTION":
            return {
                stage,
                statusLabel: "Protected release",
                stageLabel: "Protected release",
                tone: "success",
                railIndex: 4,
                waitingOnId: null,
                disputed: false,
            };
        case "COMPLETED":
            return {
                stage,
                statusLabel: "Completed",
                stageLabel: "Completed",
                tone: "success",
                railIndex: 5,
                waitingOnId: null,
                disputed: false,
            };
        case "DECLINED":
            return {
                stage,
                statusLabel: "Offer declined",
                stageLabel: "Not available",
                tone: "muted",
                railIndex: 0,
                waitingOnId: null,
                disputed: false,
            };
        case "EXPIRED":
            return {
                stage,
                statusLabel: "Offer expired",
                stageLabel: "Offer expired",
                tone: "muted",
                railIndex: 0,
                waitingOnId: null,
                disputed: false,
            };
        case "CANCELLED":
            return {
                stage,
                statusLabel: "Cancelled",
                stageLabel: "Cancelled",
                tone: "muted",
                railIndex: 0,
                waitingOnId: null,
                disputed: false,
            };
        default:
            return null;
    }
};

/**
 * Central mutation policy for deal cases. Returns a user-facing block reason
 * or null when the action is allowed. Legacy cases (dealStage null) are never
 * blocked here.
 */
export type DealActionArea =
    | "chat"
    | "payments"
    | "milestones"
    | "tasks"
    | "invitations"
    | "files"
    | "dispute";

export const dealActionBlockReason = (
    record: Pick<CaseRecord, "dealStage" | "paymentStatus">,
    area: DealActionArea
): string | null => {
    const stage = getDealStage(record);
    if (!stage) return null;
    if (stage === "DECLINED" || stage === "EXPIRED") {
        return "This offer is closed.";
    }
    if (stage === "CANCELLED") {
        return area === "chat"
            ? null
            : "This deal was cancelled and can no longer be changed.";
    }
    if (stage === "COMPLETED") {
        return area === "chat"
            ? null
            : "This deal is complete and permanently archived.";
    }
    if (stage === "OFFER" || stage === "AGREEMENT") {
        if (area === "chat" || area === "files") return null;
        if (area === "payments") {
            return stage === "AGREEMENT"
                ? null
                : "Payments unlock once the offer is accepted.";
        }
        return "This unlocks once the deal is agreed and active.";
    }
    // WORKING / DELIVERY_REVIEW / PROTECTION
    if (
        area === "dispute" &&
        String(record.paymentStatus ?? "").toUpperCase() === "DISPUTED"
    ) {
        return "A dispute is already open for this deal.";
    }
    return null;
};

/**
 * Whether this viewer may post in this deal's thread, and why not if they
 * cannot. Both chat surfaces render from this, so the composer can no longer
 * disagree with `POST /message`, which enforces exactly this rule and 409s.
 * Every surface previously hard-coded `data-can-post` to true, which meant the
 * Workspace OS opened composers on closed offers that were guaranteed to fail.
 */
export const resolveChatPosting = (
    record: Pick<CaseRecord, "dealStage" | "paymentStatus">,
    opts: { isSuperuser?: boolean } = {}
): { canPost: boolean; blockReason: string | null } => {
    const blockReason = dealActionBlockReason(record, "chat");
    if (!blockReason || opts.isSuperuser) {
        return { canPost: true, blockReason: null };
    }
    return { canPost: false, blockReason };
};

const dealRoleOf = (
    record: Pick<CaseRecord, "clientId" | "developerId">,
    userId: string
): "CLIENT" | "DEVELOPER" | null =>
    record.clientId === userId
        ? "CLIENT"
        : record.developerId === userId
        ? "DEVELOPER"
        : null;

export const dealCounterpartyOf = (
    record: Pick<CaseRecord, "clientId" | "developerId">,
    userId: string
): string | null =>
    record.clientId === userId
        ? record.developerId
        : record.developerId === userId
        ? record.clientId
        : null;

export const recordDealActivity = async (input: {
    caseId: string;
    actorId?: string | null;
    actorRole?: string | null;
    kind: string;
    title: string;
    meta?: Record<string, unknown> | null;
}) => {
    try {
        await Prisma.dealActivity.create({
            data: {
                caseId: input.caseId,
                actorId: input.actorId ?? null,
                actorRole: input.actorRole ?? null,
                kind: input.kind,
                title: input.title.slice(0, 240),
                meta: (input.meta ?? undefined) as any,
            },
        });
    } catch (error) {
        console.error("Failed to record deal activity:", error);
    }
};

export const listDealActivity = async (caseId: string, limit = 100) => {
    const rows = await Prisma.dealActivity.findMany({
        where: { caseId },
        orderBy: { createdAt: "asc" },
        take: limit,
    });
    return rows;
};

const postDealSystemMessage = async (
    caseId: string,
    authorId: string,
    authorRole: "CLIENT" | "DEVELOPER" | "MIDDLEMAN",
    content: string
) => {
    try {
        await Prisma.middlemanMessage.create({
            data: { caseId, authorId, authorRole, content },
        });
    } catch (error) {
        console.error("Failed to post deal system message:", error);
    }
};

const notifyDeal = async (input: {
    userId: string;
    actorId?: string | null;
    kind: string;
    title: string;
    body: string;
    caseId: string;
    dm?: boolean;
    dedupe?: { actorId?: string; targetHref?: string; sinceMs?: number };
}) => {
    try {
        await createUserNotification({
            userId: input.userId,
            actorId: input.actorId ?? undefined,
            kind: input.kind as any,
            title: input.title,
            body: input.body,
            targetHref: `/cases/${input.caseId}`,
            metadata: {
                relatedEntityType: "middleman_case",
                relatedEntityId: input.caseId,
            },
            dm: input.dm ?? true,
            dedupe: input.dedupe as any,
        });
    } catch (error) {
        console.error("Failed to send deal notification:", error);
    }
};

const opsDealLog = async (title: string, lines: string[]) => {
    try {
        await sendStaffLog(
            "ops",
            componentsV2Payload({
                title,
                text: lines.join("\n"),
                accentColor: 0x5aa7ff,
            })
        );
    } catch {
        /* best effort */
    }
};

export class DealFlowError extends Error {
    status: number;
    constructor(message: string, status = 400) {
        super(message);
        this.status = status;
    }
}

const round2 = (value: number) => Number(value.toFixed(2));

const summarizeBudget = (
    budgetUsd: number | null | undefined,
    budgetRobux: number | null | undefined
) => {
    if (typeof budgetUsd === "number" && budgetUsd > 0) return formatUsd(budgetUsd);
    if (typeof budgetRobux === "number" && budgetRobux > 0) {
        return `${budgetRobux.toLocaleString("en-US")} Robux`;
    }
    return "To be agreed";
};

const formatDeadline = (deadlineAt: Date | null | undefined) =>
    deadlineAt
        ? new Date(deadlineAt).toLocaleDateString("en-US", {
              year: "numeric",
              month: "short",
              day: "numeric",
          })
        : "Flexible";

// ---------------------------------------------------------------------------
// Offer
// ---------------------------------------------------------------------------

const orgIdOrNull = (value: unknown): string | null =>
    typeof value === "string" && value ? value : null;

/**
 * Non-throwing form of the org-party gate below, for callers that must fall
 * back to a personal deal instead of failing the request, a marketplace
 * listing whose organization has since lapsed still has to be applyable, and
 * the buyer never caused that.
 */
export const canCommitOrgToDeal = async (
    orgId: string | null | undefined,
    partyId: string | null | undefined
): Promise<boolean> => {
    if (!orgId || !partyId) return false;
    const [org, membership] = await Promise.all([
        Prisma.organization.findUnique({ where: { id: orgId } }),
        Prisma.orgMembership.findUnique({
            where: { orgId_userId: { orgId, userId: partyId } },
        }),
    ]);
    if (!org) return false;
    if (
        !resolveOrgPermissions(membership, org, partyId).has("workspaces.manage")
    ) {
        return false;
    }
    return orgHasFeatureFrom(org, "deals.orgOwned");
};

/**
 * Putting an organization on a contract is an authorization decision, never a
 * label the caller may assert: an orgId that arrived in a request body or in
 * session.activeOrgId is an unverified claim until it passes through here.
 *
 * `partyId` is the participant who stands in for the org, they must hold
 * "workspaces.manage" in it, the same rule requireOrgPermission enforces.
 * It is resolved by user id rather than by session because an offer can
 * originate from a Discord button, where there is no web session to hand it;
 * the permission set itself is still resolved by OrganizationService, so the
 * two paths can never drift. The plan gate is on top: a free Workroom cannot
 * put itself on a contract.
 */
const assertOrgIsDealParty = async (
    orgId: string,
    partyId: string,
    actorId: string
) => {
    const [org, membership] = await Promise.all([
        Prisma.organization.findUnique({ where: { id: orgId } }),
        Prisma.orgMembership.findUnique({
            where: { orgId_userId: { orgId, userId: partyId } },
        }),
    ]);
    if (!org) {
        throw new DealFlowError("That organization no longer exists.", 404);
    }
    // Before the permission set, which an archived org empties for everyone
    // including its owner, otherwise the one person who can restore it is
    // told they lack permission instead of why.
    if (org.status === "archived") {
        throw new DealFlowError(
            "That organization is archived and cannot take on new deals.",
            409
        );
    }
    if (
        !resolveOrgPermissions(membership, org, partyId).has("workspaces.manage")
    ) {
        throw new DealFlowError(
            partyId === actorId
                ? "You do not have permission to open deals for that organization."
                : "That organization is no longer represented by this participant.",
            403
        );
    }
    try {
        await requireOrgFeature(orgId, "deals.orgOwned");
    } catch (error) {
        if (error instanceof OrgPlanError) {
            throw new DealFlowError(
                error.reason === "archived"
                    ? "That organization is archived and cannot take on new deals."
                    : FEATURE_UPGRADE_COPY["deals.orgOwned"],
                error.reason === "archived" ? 409 : 402
            );
        }
        throw error;
    }
    return org;
};

export type CreateDealOfferInput = {
    actorId: string;
    clientId: string;
    developerId: string;
    guildId: string;
    requesterId?: string;
    title: string;
    description?: string | null;
    budgetUsd?: number | null;
    budgetRobux?: number | null;
    deadlineAt?: Date | null;
    revisionPolicy?: string | null;
    linkedPostId?: string | null;
    linkedPostTitle?: string | null;
    source?: string;
    /**
     * Set only by a managed VinDevs Teams proposal, where the buyer was shown
     * the managed total before accepting. It is persisted on the case so every
     * charge path resolves the same rate, and it selects the policy summary
     * posted into the room, otherwise a managed room would open quoting the
     * self-serve rate it is not charged at.
     */
    managedFeePercent?: number | null;
    /**
     * The organization that is a PARTY on this contract, the deal belongs to
     * it, shows up in its HQ and counts towards its deal counters. Omit for a
     * personal deal (every existing caller): behavior is unchanged.
     *
     * Never pass a value straight from a request body or from
     * session.activeOrgId expecting it to be honored, it is authorized here
     * against `orgPartyId`, and an unauthorized claim throws.
     */
    orgId?: string | null;
    /** Optional OrgProject grouping. Must belong to `orgId`. */
    orgProjectId?: string | null;
    /**
     * Which side of the contract the organization stands on: the participant
     * who represents it. Defaults to the actor (hiring, or offering, as your
     * own org). A marketplace application sets it to the listing owner,
     * because the applicant is on the other side of that contract.
     */
    orgPartyId?: string | null;
};

/**
 * The single creator behind every hire entry point (marketplace apply, direct
 * hire wizard, protected-deal request, Discord Link button). Creates the deal
 * case at OFFER stage; the counterparty must accept before the workspace
 * activates.
 */
export const createDealOffer = async (input: CreateDealOfferInput) => {
    const clientId = input.clientId?.trim();
    const developerId = input.developerId?.trim();
    const actorId = input.actorId?.trim();
    if (!clientId || !developerId || !actorId) {
        throw new DealFlowError("Missing participants for this offer.");
    }
    if (clientId === developerId) {
        throw new DealFlowError("You cannot open a protected deal with yourself.");
    }
    if (actorId !== clientId && actorId !== developerId) {
        throw new DealFlowError("Only a participant can send this offer.", 403);
    }
    const title = (input.title ?? "").trim().slice(0, 120);
    if (!title) {
        throw new DealFlowError("Give the offer a short title.");
    }
    const description = (input.description ?? "").trim().slice(0, 4000);
    const managedFeePercent =
        typeof input.managedFeePercent === "number" &&
        Number.isFinite(input.managedFeePercent) &&
        input.managedFeePercent > 0
            ? input.managedFeePercent
            : null;
    const budgetUsd =
        typeof input.budgetUsd === "number" &&
        Number.isFinite(input.budgetUsd) &&
        input.budgetUsd > 0
            ? round2(input.budgetUsd)
            : null;
    const budgetRobux =
        typeof input.budgetRobux === "number" &&
        Number.isFinite(input.budgetRobux) &&
        input.budgetRobux > 0
            ? Math.round(input.budgetRobux)
            : null;
    const counterpartyId = actorId === clientId ? developerId : clientId;

    // The organization side of the contract, authorized before anything is
    // written: the org is a party here, not an attribution tag.
    const orgId = orgIdOrNull(input.orgId);
    const orgPartyId = orgId ? orgIdOrNull(input.orgPartyId) ?? actorId : null;
    let orgProjectId: string | null = null;
    let orgPartyName: string | null = null;
    if (orgId && orgPartyId) {
        if (orgPartyId !== clientId && orgPartyId !== developerId) {
            throw new DealFlowError(
                "An organization can only join a deal as one of its two sides."
            );
        }
        const org = await assertOrgIsDealParty(orgId, orgPartyId, actorId);
        orgPartyName = org.name;
        const requestedProjectId = orgIdOrNull(input.orgProjectId);
        if (requestedProjectId) {
            const project = await getOrgProject(orgId, requestedProjectId);
            if (!project) {
                throw new DealFlowError(
                    "That project does not belong to this organization."
                );
            }
            orgProjectId = project.id;
        }
    }

    // Existing open deal between the pair (optionally scoped to the listing):
    // return it instead of duplicating. Superset query + in-memory filter
    // (VinDB nullable-equality gotcha).
    const openBetweenPair = await Prisma.middlemanCase.findMany({
        where: {
            clientId,
            developerId,
            status: { in: ["PENDING_MIDDLEMAN", "IN_REVIEW"] },
        },
        orderBy: { createdAt: "desc" },
        take: 25,
    });
    // Only pre-work deal-flow cases dedupe: an open legacy case or an active
    // deal (WORKING+) between the pair must never swallow a NEW offer, a pair
    // can legitimately run several deals.
    const existing = openBetweenPair.find((record) => {
        const stage = getDealStage(record);
        if (stage !== "OFFER" && stage !== "AGREEMENT") return false;
        // A different contracting party is a different contract: an org-owned
        // offer must never be swallowed by an open personal one between the
        // same two people (rows predating orgId read as undefined).
        if ((record.orgId ?? null) !== orgId) return false;
        if (!input.linkedPostId) return record.linkedPostId == null;
        return record.linkedPostId === input.linkedPostId;
    });
    if (existing) {
        return { caseRecord: existing, created: false as const };
    }

    // Cooldown: don't allow re-offering right after an explicit decline.
    const recentClosed = await Prisma.middlemanCase.findMany({
        where: {
            clientId,
            developerId,
            status: "CANCELLED",
            updatedAt: {
                gte: new Date(Date.now() - OFFER_DECLINE_COOLDOWN_MS),
            },
        },
        take: 10,
    });
    const declined = recentClosed.find(
        (record) =>
            getDealStage(record) === "DECLINED" &&
            record.offerSentById === actorId
    );
    if (declined) {
        throw new DealFlowError(
            "They marked themselves unavailable for this offer recently. Try again later or explore similar developers.",
            429
        );
    }

    // Cap open offers per sender.
    const openSent = await Prisma.middlemanCase.findMany({
        where: {
            status: "IN_REVIEW",
            OR: [{ clientId: actorId }, { developerId: actorId }],
        },
        take: 200,
    });
    const openSentOffers = openSent.filter(
        (record) =>
            getDealStage(record) === "OFFER" && record.offerSentById === actorId
    );
    if (openSentOffers.length >= MAX_OPEN_SENT_OFFERS) {
        throw new DealFlowError(
            "You have too many offers waiting for a response. Cancel one or wait for replies before sending more.",
            429
        );
    }

    const now = new Date();
    const caseRecord = await Prisma.middlemanCase.create({
        data: {
            guildId: input.guildId,
            requesterId: input.requesterId ?? actorId,
            clientId,
            developerId,
            orgId,
            orgProjectId,
            status: "IN_REVIEW",
            paymentStatus: "OFFER_PENDING",
            paymentAmountUsd: budgetUsd,
            dealStage: "OFFER",
            dealTitle: title,
            dealDescription: description || null,
            dealDeadlineAt: input.deadlineAt ?? null,
            dealRevisionPolicy: input.revisionPolicy?.trim().slice(0, 400) || null,
            offerSentById: actorId,
            offerSentAt: now,
            offerExpiresAt: new Date(now.getTime() + OFFER_RESPONSE_WINDOW_MS),
            linkedPostId: input.linkedPostId ?? null,
            managedFeePercent: managedFeePercent,
        },
    });

    const summaryLines = [
        input.linkedPostId
            ? `Linked from listing: ${input.linkedPostTitle ?? "Untitled"} (${input.linkedPostId})`
            : null,
        // Both sides must be able to see who they are actually contracting
        // with, an organization, not the person who happens to hold the seat.
        orgPartyName ? `Contracting organization: ${orgPartyName}` : null,
        `Offer: ${title}`,
        description ? `Details: ${description}` : null,
        `Budget: ${summarizeBudget(budgetUsd, budgetRobux)}`,
        `Preferred deadline: ${formatDeadline(input.deadlineAt ?? null)}`,
        input.revisionPolicy ? `Revisions: ${input.revisionPolicy}` : null,
        // A managed room must not quote the self-serve rate it is not charged.
        managedFeePercent
            ? buildManagedPolicyLines(budgetUsd ?? undefined).join("\n")
            : buildPolicySummaryLine(),
    ].filter(Boolean) as string[];
    await postDealSystemMessage(
        caseRecord.id,
        actorId,
        dealRoleOf(caseRecord, actorId) ?? "CLIENT",
        summaryLines.join("\n")
    );

    await recordDealActivity({
        caseId: caseRecord.id,
        actorId,
        actorRole: dealRoleOf(caseRecord, actorId),
        kind: "offer_sent",
        title: "Offer sent",
        meta: {
            budgetUsd,
            budgetRobux,
            linkedPostId: input.linkedPostId ?? null,
            orgId,
            orgProjectId,
            source: input.source ?? "web",
        },
    });

    await notifyDeal({
        userId: counterpartyId,
        actorId,
        kind: "CASE_OFFER_RECEIVED",
        title: "New offer received",
        body: `${title}, ${summarizeBudget(budgetUsd, budgetRobux)}. Open it to accept, ask a question, or pass.`,
        caseId: caseRecord.id,
    });

    await opsDealLog("Protected deal offer sent", [
        `Case: ${caseRecord.id}`,
        `Client: ${clientId}`,
        `Developer: ${developerId}`,
        ...(orgId ? [`Organization: ${orgPartyName ?? orgId} (${orgId})`] : []),
        `Budget: ${summarizeBudget(budgetUsd, budgetRobux)}`,
        `Source: ${input.source ?? "web"}`,
    ]);

    return { caseRecord, created: true as const };
};

const closeOffer = async (
    caseRecord: CaseRecord,
    outcome: "DECLINED" | "EXPIRED" | "CANCELLED",
    actorId: string | null
) => {
    const paymentStatus =
        outcome === "DECLINED"
            ? "OFFER_DECLINED"
            : outcome === "EXPIRED"
            ? "OFFER_EXPIRED"
            : "OFFER_CANCELLED";
    const offerResponse =
        outcome === "DECLINED"
            ? "unavailable"
            : outcome === "EXPIRED"
            ? "expired"
            : "cancelled";
    const gate = await Prisma.middlemanCase.updateMany({
        where: { id: caseRecord.id, dealStage: "OFFER" },
        data: {
            dealStage: outcome,
            status: "CANCELLED",
            paymentStatus,
            offerResponse,
            offerRespondedAt: new Date(),
        },
    });
    if (!gate.count) {
        throw new DealFlowError("This offer was already answered.", 409);
    }
    await recordDealActivity({
        caseId: caseRecord.id,
        actorId,
        actorRole: actorId ? dealRoleOf(caseRecord, actorId) : null,
        kind: `offer_${offerResponse}`,
        title:
            outcome === "DECLINED"
                ? "Marked unavailable"
                : outcome === "EXPIRED"
                ? "Offer expired"
                : "Offer cancelled",
    });
};

/** Recipient marks themselves unavailable. Never called "reject" in UI. */
export const declineDealOffer = async (caseRecord: CaseRecord, actorId: string) => {
    if (getDealStage(caseRecord) !== "OFFER") {
        throw new DealFlowError("This offer was already answered.", 409);
    }
    if (!dealRoleOf(caseRecord, actorId)) {
        throw new DealFlowError("Only a participant can respond to this offer.", 403);
    }
    if (caseRecord.offerSentById === actorId) {
        throw new DealFlowError("You sent this offer, you can cancel it instead.", 403);
    }
    await closeOffer(caseRecord, "DECLINED", actorId);
    const senderId = caseRecord.offerSentById ?? caseRecord.clientId;
    await notifyDeal({
        userId: senderId,
        actorId,
        kind: "CASE_OFFER_DECLINED",
        title: "They're not available right now",
        body: `${caseRecord.dealTitle ?? "Your offer"}, we found similar developers you can reach out to instead.`,
        caseId: caseRecord.id,
    });
};

/** Sender cancels a pending offer. */
export const cancelDealOffer = async (caseRecord: CaseRecord, actorId: string) => {
    if (getDealStage(caseRecord) !== "OFFER") {
        throw new DealFlowError("This offer was already answered.", 409);
    }
    if (caseRecord.offerSentById !== actorId) {
        throw new DealFlowError("Only the sender can cancel this offer.", 403);
    }
    await closeOffer(caseRecord, "CANCELLED", actorId);
    const counterpartyId = dealCounterpartyOf(caseRecord, actorId);
    if (counterpartyId) {
        await notifyDeal({
            userId: counterpartyId,
            actorId,
            kind: "CASE_OFFER_CANCELLED",
            title: "Offer withdrawn",
            body: `${caseRecord.dealTitle ?? "An offer"} was withdrawn by the sender.`,
            caseId: caseRecord.id,
            dm: false,
        });
    }
};

/** Lazy expiry, call before rendering/answering an OFFER-stage case. */
export const expireOfferIfDue = async (
    caseRecord: CaseRecord
): Promise<boolean> => {
    if (getDealStage(caseRecord) !== "OFFER") return false;
    const expiresAt = caseRecord.offerExpiresAt
        ? new Date(caseRecord.offerExpiresAt).getTime()
        : null;
    if (!expiresAt || expiresAt > Date.now()) return false;
    // The window may have been extended since the caller fetched this row
    // (clarification messages push it forward), re-check fresh.
    const fresh = await Prisma.middlemanCase.findUnique({
        where: { id: caseRecord.id },
    });
    if (!fresh || getDealStage(fresh) !== "OFFER") return false;
    const freshExpiresAt = fresh.offerExpiresAt
        ? new Date(fresh.offerExpiresAt).getTime()
        : null;
    if (!freshExpiresAt || freshExpiresAt > Date.now()) return false;
    try {
        await closeOffer(caseRecord, "EXPIRED", null);
    } catch {
        return false;
    }
    const senderId = caseRecord.offerSentById ?? caseRecord.clientId;
    const counterpartyId =
        senderId === caseRecord.clientId
            ? caseRecord.developerId
            : caseRecord.clientId;
    await notifyDeal({
        userId: senderId,
        kind: "CASE_OFFER_EXPIRED",
        title: "No response in time",
        body: `${caseRecord.dealTitle ?? "Your offer"} expired without a response. We picked similar developers you can contact.`,
        caseId: caseRecord.id,
    });
    await notifyDeal({
        userId: counterpartyId,
        kind: "CASE_OFFER_EXPIRED",
        title: "An offer expired",
        body: `${caseRecord.dealTitle ?? "An offer"} expired before you responded.`,
        caseId: caseRecord.id,
        dm: false,
    });
    return true;
};

/**
 * A clarification message from the offer recipient keeps the conversation
 * alive: extend the response window instead of expiring mid-discussion.
 */
export const extendOfferWindowOnActivity = async (
    caseRecord: CaseRecord,
    actorId: string
) => {
    if (getDealStage(caseRecord) !== "OFFER") return;
    if (caseRecord.offerSentById === actorId) return;
    if (!dealRoleOf(caseRecord, actorId)) return;
    const current = caseRecord.offerExpiresAt
        ? new Date(caseRecord.offerExpiresAt).getTime()
        : 0;
    // Already past the window: let expiry land instead of resurrecting.
    if (!current || current <= Date.now()) return;
    const next = new Date(Date.now() + OFFER_RESPONSE_WINDOW_MS);
    if (next.getTime() <= current) return;
    await Prisma.middlemanCase.updateMany({
        where: { id: caseRecord.id, dealStage: "OFFER" },
        data: { offerExpiresAt: next },
    });
};

/**
 * Accept: the consent gate. The offer's terms become Agreement v1, the
 * sender consented by authoring them, the accepter consents by accepting,
 * so v1 activates immediately. Deals with a USD budget move to AGREEMENT
 * (client secures the payment); everything else goes straight to WORKING.
 */
export const acceptDealOffer = async (caseRecord: CaseRecord, actorId: string) => {
    if (getDealStage(caseRecord) !== "OFFER") {
        throw new DealFlowError("This offer was already answered.", 409);
    }
    const role = dealRoleOf(caseRecord, actorId);
    if (!role) {
        throw new DealFlowError("Only a participant can respond to this offer.", 403);
    }
    if (caseRecord.offerSentById === actorId) {
        throw new DealFlowError("You sent this offer, the other side accepts it.", 403);
    }
    if (await expireOfferIfDue(caseRecord)) {
        throw new DealFlowError("This offer expired before it was accepted.", 409);
    }

    const budgetUsd =
        typeof caseRecord.paymentAmountUsd === "number" &&
        caseRecord.paymentAmountUsd > 0
            ? round2(caseRecord.paymentAmountUsd)
            : null;
    const needsFunding = budgetUsd !== null;
    const nextStage: DealStage = needsFunding ? "AGREEMENT" : "WORKING";
    const now = new Date();

    const senderIsClient = caseRecord.offerSentById === caseRecord.clientId;
    const sentAt = caseRecord.offerSentAt ?? now;
    // Stage transition + Agreement v1 creation must land together, a deal at
    // AGREEMENT/WORKING with no agreement row would break every later step.
    await Prisma.$transaction(async (tx) => {
        const gate = await tx.middlemanCase.updateMany({
            where: { id: caseRecord.id, dealStage: "OFFER" },
            data: {
                dealStage: nextStage,
                status: "IN_REVIEW",
                paymentStatus: needsFunding ? "AWAITING_CLIENT_PAYMENT" : "PENDING",
                offerResponse: "accepted",
                offerRespondedAt: now,
                activeAgreementVersion: 1,
            },
        });
        if (!gate.count) {
            throw new DealFlowError("This offer was already answered.", 409);
        }
        await tx.dealAgreementVersion.create({
            data: {
                caseId: caseRecord.id,
                version: 1,
                summary: [
                    caseRecord.dealTitle ?? "Protected deal",
                    caseRecord.dealDescription ?? "",
                ]
                    .filter(Boolean)
                    .join("\n\n")
                    .slice(0, 6000),
                budgetUsd,
                budgetRobux: null,
                deadlineAt: caseRecord.dealDeadlineAt ?? null,
                revisionPolicy: caseRecord.dealRevisionPolicy ?? null,
                status: "ACTIVE",
                proposedById: caseRecord.offerSentById ?? caseRecord.clientId,
                clientConfirmedAt: senderIsClient ? sentAt : now,
                developerConfirmedAt: senderIsClient ? now : sentAt,
                activatedAt: now,
            },
        });
    });

    await postDealSystemMessage(
        caseRecord.id,
        actorId,
        role,
        [
            "Offer accepted, this deal is now protected.",
            `Agreement v1 is locked: ${caseRecord.dealTitle ?? "Protected deal"}.`,
            needsFunding
                ? `Next: the client secures ${formatUsd(budgetUsd)} with protected payment so work can start.`
                : "Work can start right away.",
        ].join("\n")
    );

    await recordDealActivity({
        caseId: caseRecord.id,
        actorId,
        actorRole: role,
        kind: "offer_accepted",
        title: "Offer accepted",
        meta: { agreementVersion: 1 },
    });
    await recordDealActivity({
        caseId: caseRecord.id,
        actorId,
        actorRole: role,
        kind: "agreement_active",
        title: "Agreement v1 locked",
        meta: { version: 1, budgetUsd },
    });

    const senderId = caseRecord.offerSentById ?? caseRecord.clientId;
    await notifyDeal({
        userId: senderId,
        actorId,
        kind: "CASE_OFFER_ACCEPTED",
        title: "Offer accepted 🎉",
        body: needsFunding
            ? `${caseRecord.dealTitle ?? "Your deal"} is agreed. Secure ${formatUsd(budgetUsd)} to start the work.`
            : `${caseRecord.dealTitle ?? "Your deal"} is agreed. The workspace is ready.`,
        caseId: caseRecord.id,
    });

    return { nextStage, needsFunding, budgetUsd };
};

// ---------------------------------------------------------------------------
// Agreement amendments (v2+)
// ---------------------------------------------------------------------------

export const getActiveAgreement = async (caseId: string) => {
    const rows = await Prisma.dealAgreementVersion.findMany({
        where: { caseId },
        orderBy: { version: "desc" },
        take: 20,
    });
    return rows.find((row) => row.status === "ACTIVE") ?? null;
};

export const listAgreementVersions = async (caseId: string) => {
    return Prisma.dealAgreementVersion.findMany({
        where: { caseId },
        orderBy: { version: "asc" },
        take: 50,
    });
};

export const proposeAgreementVersion = async (
    caseRecord: CaseRecord,
    actorId: string,
    input: {
        summary: string;
        budgetUsd?: number | null;
        budgetRobux?: number | null;
        deadlineAt?: Date | null;
        revisionPolicy?: string | null;
    }
) => {
    const stage = getDealStage(caseRecord);
    if (stage !== "WORKING" && stage !== "AGREEMENT") {
        throw new DealFlowError(
            "The agreement can only be updated while the deal is active.",
            409
        );
    }
    const role = dealRoleOf(caseRecord, actorId);
    if (!role) {
        throw new DealFlowError("Only a participant can propose changes.", 403);
    }
    const summary = (input.summary ?? "").trim().slice(0, 6000);
    if (summary.length < 10) {
        throw new DealFlowError("Describe the updated agreement (10+ characters).");
    }
    const active = await getActiveAgreement(caseRecord.id);
    let budgetUsd =
        typeof input.budgetUsd === "number" &&
        Number.isFinite(input.budgetUsd) &&
        input.budgetUsd > 0
            ? round2(input.budgetUsd)
            : null;
    if (caseRecord.fundedAt) {
        const securedBudget = active?.budgetUsd ?? null;
        // Amendments on funded deals carry the secured budget forward; only an
        // explicit attempt to change it is rejected.
        if (budgetUsd === null) {
            budgetUsd = securedBudget;
        } else if (budgetUsd !== securedBudget) {
            throw new DealFlowError(
                "The budget is already secured and cannot change. Keep the current budget or contact support.",
                409
            );
        }
    }

    const now = new Date();
    const version = await Prisma.$transaction(async (tx) => {
        const latest = await tx.dealAgreementVersion.findMany({
            where: { caseId: caseRecord.id },
            orderBy: { version: "desc" },
            take: 1,
        });
        const latestRow = latest[0] ?? null;
        if (latestRow && latestRow.status === "PROPOSED") {
            throw new DealFlowError(
                "A proposed update is already waiting for confirmation.",
                409
            );
        }
        const nextVersion = (latestRow?.version ?? 0) + 1;
        await tx.dealAgreementVersion.create({
            data: {
                caseId: caseRecord.id,
                version: nextVersion,
                summary,
                budgetUsd,
                budgetRobux:
                    typeof input.budgetRobux === "number" && input.budgetRobux > 0
                        ? Math.round(input.budgetRobux)
                        : null,
                deadlineAt: input.deadlineAt ?? null,
                revisionPolicy: input.revisionPolicy?.trim().slice(0, 400) || null,
                status: "PROPOSED",
                proposedById: actorId,
                clientConfirmedAt: role === "CLIENT" ? now : null,
                developerConfirmedAt: role === "DEVELOPER" ? now : null,
            },
        });
        return nextVersion;
    });

    await recordDealActivity({
        caseId: caseRecord.id,
        actorId,
        actorRole: role,
        kind: "agreement_proposed",
        title: `Agreement v${version} proposed`,
        meta: { version, budgetUsd },
    });
    const counterpartyId = dealCounterpartyOf(caseRecord, actorId);
    if (counterpartyId) {
        await notifyDeal({
            userId: counterpartyId,
            actorId,
            kind: "CASE_SIGNATURE_REQUEST",
            title: "Agreement update proposed",
            body: `Review and confirm version ${version} of the agreement.`,
            caseId: caseRecord.id,
        });
    }
    return { version };
};

export const confirmAgreementVersion = async (
    caseRecord: CaseRecord,
    actorId: string,
    version: number
) => {
    const role = dealRoleOf(caseRecord, actorId);
    if (!role) {
        throw new DealFlowError("Only a participant can confirm the agreement.", 403);
    }
    const rows = await Prisma.dealAgreementVersion.findMany({
        where: { caseId: caseRecord.id },
        orderBy: { version: "desc" },
        take: 1,
    });
    const latest = rows[0] ?? null;
    if (!latest || latest.version !== version || latest.status !== "PROPOSED") {
        throw new DealFlowError(
            "This version is no longer awaiting confirmation.",
            409
        );
    }
    const field =
        role === "CLIENT" ? "clientConfirmedAt" : "developerConfirmedAt";
    if ((latest as any)[field]) {
        throw new DealFlowError("You already confirmed this version.", 409);
    }
    const now = new Date();
    await Prisma.dealAgreementVersion.update({
        where: { id: latest.id },
        data: { [field]: now } as any,
    });
    // Re-read after stamping: two concurrent confirms each see the other's
    // timestamp as null in their stale row and would both bail without this,
    // deadlocking the proposal at PROPOSED with both timestamps set.
    const stamped = await Prisma.dealAgreementVersion.findUnique({
        where: { id: latest.id },
    });
    const bothConfirmed = Boolean(
        stamped?.clientConfirmedAt && stamped?.developerConfirmedAt
    );
    if (!bothConfirmed) {
        await recordDealActivity({
            caseId: caseRecord.id,
            actorId,
            actorRole: role,
            kind: "agreement_confirmed",
            title: `Agreement v${version} confirmed by ${role.toLowerCase()}`,
            meta: { version },
        });
        return { activated: false as const };
    }

    // Both sides confirmed: activate atomically (race-gated).
    const activated = await Prisma.dealAgreementVersion.updateMany({
        where: { id: latest.id, status: "PROPOSED" },
        data: { status: "ACTIVE", activatedAt: now },
    });
    if (!activated.count) {
        // A concurrent confirm won the activation race, same outcome.
        return { activated: true as const };
    }
    const priorVersions = await Prisma.dealAgreementVersion.findMany({
        where: { caseId: caseRecord.id },
        take: 50,
    });
    await Promise.all(
        priorVersions
            .filter((row) => row.status === "ACTIVE" && row.id !== latest.id)
            .map((row) =>
                Prisma.dealAgreementVersion.update({
                    where: { id: row.id },
                    data: { status: "SUPERSEDED", supersededAt: now },
                })
            )
    );
    await Prisma.middlemanCase.update({
        where: { id: caseRecord.id },
        data: {
            activeAgreementVersion: version,
            dealDeadlineAt: latest.deadlineAt ?? caseRecord.dealDeadlineAt,
            ...(caseRecord.fundedAt
                ? {}
                : { paymentAmountUsd: latest.budgetUsd ?? caseRecord.paymentAmountUsd }),
        },
    });
    await postDealSystemMessage(
        caseRecord.id,
        actorId,
        role,
        `Agreement updated to version ${version}, both sides confirmed. Earlier versions stay on record.`
    );
    await recordDealActivity({
        caseId: caseRecord.id,
        actorId,
        actorRole: role,
        kind: "agreement_active",
        title: `Agreement v${version} locked`,
        meta: { version },
    });
    const counterpartyId = dealCounterpartyOf(caseRecord, actorId);
    if (counterpartyId) {
        await notifyDeal({
            userId: counterpartyId,
            actorId,
            kind: "CASE_CONTRACT_SIGNED",
            title: "Agreement updated",
            body: `Version ${version} is now the active agreement.`,
            caseId: caseRecord.id,
            dm: false,
        });
    }
    return { activated: true as const };
};

// ---------------------------------------------------------------------------
// Funding
// ---------------------------------------------------------------------------

/**
 * Called by Stripe fulfillment when a protected checkout is paid. Moves an
 * AGREEMENT-stage deal into WORKING and stamps fundedAt, the only funded
 * marker the release sweep trusts.
 */
export const markDealFunded = async (
    caseRecord: CaseRecord,
    amountUsd: number | null
) => {
    const stage = getDealStage(caseRecord);
    if (!stage) return;
    const now = new Date();
    const data: Record<string, unknown> = {
        fundedAt: now,
        // Freeze the fee rate in force at the moment the money arrived, so a
        // later change to the fee constants cannot retroactively change what
        // this deal owes or earns.
        feePercentSnapshot: resolveCaseFeePercent(caseRecord),
    };
    if (stage === "AGREEMENT") {
        data.dealStage = "WORKING";
    }
    // Callers that don't come through Stripe fulfillment (simulated local-test
    // funding, staff-confirmed off-platform payment) still need the legacy
    // vocabulary to read as funded.
    const payment = String(caseRecord.paymentStatus ?? "").trim().toUpperCase();
    if (payment !== "COMPLETED" && payment !== "RELEASED") {
        data.paymentStatus = "COMPLETED";
    }
    if (!caseRecord.paymentMethod) {
        data.paymentMethod = "Stripe";
    }
    await Prisma.middlemanCase.update({
        where: { id: caseRecord.id },
        data: data as any,
    });
    await postDealSystemMessage(
        caseRecord.id,
        caseRecord.clientId,
        "CLIENT",
        [
            `Payment secured${amountUsd ? `, ${formatUsd(amountUsd)}` : ""}.`,
            "VinDevs protects it until the delivery is approved.",
            stage === "AGREEMENT" ? "Work can start now." : null,
        ]
            .filter(Boolean)
            .join("\n")
    );
    await recordDealActivity({
        caseId: caseRecord.id,
        actorId: caseRecord.clientId,
        actorRole: "CLIENT",
        kind: "payment_secured",
        title: "Payment secured",
        meta: { amountUsd },
    });
    // case_funded is the top conversion event of the whole funnel; without it
    // "how many deals actually got funded this week" is unanswerable.
    void recordGrowthEvent({
        userId: caseRecord.clientId,
        type: "CONVERSION",
        feature: "MIDDLEMAN",
        action: "deal_funded",
        valueUsd: amountUsd ?? caseRecord.paymentAmountUsd ?? null,
        currency: "USD",
        metadata: { caseId: caseRecord.id, stageAtFunding: stage },
    }).catch(() => null);
    await notifyDeal({
        userId: caseRecord.developerId,
        actorId: caseRecord.clientId,
        kind: "CASE_PAYMENT_UPDATED",
        title: "Payment secured ✓",
        body: `${caseRecord.dealTitle ?? "Your deal"} is funded and protected. You can start the work.`,
        caseId: caseRecord.id,
    });
};

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

export const listDeliverables = async (caseId: string) =>
    Prisma.dealDeliverable.findMany({
        where: { caseId },
        orderBy: { createdAt: "desc" },
        take: 20,
    });

export const submitDeliverable = async (
    caseRecord: CaseRecord,
    actorId: string,
    input: { note?: string | null; fileIds?: string[]; links?: string[] }
) => {
    if (caseRecord.developerId !== actorId) {
        throw new DealFlowError("Only the developer submits deliverables.", 403);
    }
    const stage = getDealStage(caseRecord);
    if (stage !== "WORKING") {
        throw new DealFlowError(
            stage === "DELIVERY_REVIEW"
                ? "Deliverables are already waiting for review."
                : "Deliverables can be submitted once the deal is active.",
            409
        );
    }
    const fileIds = Array.from(
        new Set((input.fileIds ?? []).filter((id) => typeof id === "string" && id))
    ).slice(0, 30);
    const links = (input.links ?? [])
        .filter((value) => typeof value === "string")
        .map((value) => value.trim())
        .filter((value) => /^https?:\/\//i.test(value))
        .slice(0, 10);
    if (!fileIds.length && !links.length) {
        throw new DealFlowError("Attach at least one file or link.");
    }
    // Every referenced file must belong to this case. (Uploader is recorded as
    // a role, not an id, case scoping is the integrity boundary.)
    if (fileIds.length) {
        const files = await Prisma.middlemanFile.findMany({
            where: { id: { in: fileIds } },
            take: fileIds.length,
        });
        const valid = new Set(
            files
                .filter((file) => file.caseId === caseRecord.id)
                .map((file) => file.id)
        );
        const invalid = fileIds.filter((id) => !valid.has(id));
        if (invalid.length) {
            throw new DealFlowError("Some files do not belong to this deal.");
        }
    }

    const now = new Date();
    const gate = await Prisma.middlemanCase.updateMany({
        where: { id: caseRecord.id, dealStage: "WORKING" },
        data: {
            dealStage: "DELIVERY_REVIEW",
            paymentStatus: caseRecord.fundedAt
                ? caseRecord.paymentStatus ?? "COMPLETED"
                : "AWAITING_CLIENT_REVIEW",
        },
    });
    if (!gate.count) {
        throw new DealFlowError("The deal state changed, refresh and try again.", 409);
    }

    // Supersede prior open submissions.
    const priors = await Prisma.dealDeliverable.findMany({
        where: { caseId: caseRecord.id },
        take: 20,
    });
    await Promise.all(
        priors
            .filter(
                (row) =>
                    row.status === "PENDING_REVIEW" ||
                    row.status === "CHANGES_REQUESTED"
            )
            .map((row) =>
                Prisma.dealDeliverable.update({
                    where: { id: row.id },
                    data: { status: "SUPERSEDED" },
                })
            )
    );

    const deliverable = await Prisma.dealDeliverable.create({
        data: {
            caseId: caseRecord.id,
            agreementVersion: caseRecord.activeAgreementVersion ?? null,
            note: input.note?.trim().slice(0, 2000) || null,
            fileIds,
            links,
            status: "PENDING_REVIEW",
            submittedById: actorId,
            submittedAt: now,
        },
    });

    await postDealSystemMessage(
        caseRecord.id,
        actorId,
        "DEVELOPER",
        [
            "Deliverables submitted for review.",
            fileIds.length ? `Files: ${fileIds.length}` : null,
            links.length ? `Links: ${links.join(" - ")}` : null,
            input.note ? `Note: ${input.note.trim().slice(0, 400)}` : null,
        ]
            .filter(Boolean)
            .join("\n")
    );
    await recordDealActivity({
        caseId: caseRecord.id,
        actorId,
        actorRole: "DEVELOPER",
        kind: "delivery_submitted",
        title: "Deliverables submitted",
        meta: {
            deliverableId: deliverable.id,
            files: fileIds.length,
            links: links.length,
            agreementVersion: caseRecord.activeAgreementVersion ?? null,
        },
    });
    await notifyDeal({
        userId: caseRecord.clientId,
        actorId,
        kind: "CASE_DELIVERY_UPLOADED",
        title: "Deliverables ready for review",
        body: `${caseRecord.dealTitle ?? "Your deal"}, download, check against the agreement, then approve or request changes.`,
        caseId: caseRecord.id,
    });
    return deliverable;
};

export const reviewDeliverable = async (
    caseRecord: CaseRecord,
    actorId: string,
    input: {
        deliverableId: string;
        outcome: "approve" | "request_changes";
        note?: string | null;
        requestedChanges?: string[];
    }
) => {
    if (caseRecord.clientId !== actorId) {
        throw new DealFlowError("Only the client reviews deliverables.", 403);
    }
    if (getDealStage(caseRecord) !== "DELIVERY_REVIEW") {
        throw new DealFlowError("There is nothing waiting for review.", 409);
    }
    const deliverable = await Prisma.dealDeliverable.findUnique({
        where: { id: input.deliverableId },
    });
    if (
        !deliverable ||
        deliverable.caseId !== caseRecord.id ||
        deliverable.status !== "PENDING_REVIEW"
    ) {
        throw new DealFlowError("This submission is no longer reviewable.", 409);
    }
    const now = new Date();
    // Funding may have landed after the caller fetched this row, the
    // funded/unfunded branch must never complete a paid deal as unfunded.
    const freshCase =
        (await Prisma.middlemanCase.findUnique({
            where: { id: caseRecord.id },
        })) ?? caseRecord;
    caseRecord = freshCase;

    if (input.outcome === "request_changes") {
        const note = (input.note ?? "").trim().slice(0, 2000);
        if (note.length < 5) {
            throw new DealFlowError("Tell the developer what should change.");
        }
        const requestedChanges = (input.requestedChanges ?? [])
            .filter((value) => typeof value === "string" && value.trim())
            .map((value) => value.trim().slice(0, 300))
            .slice(0, 12);
        const gate = await Prisma.middlemanCase.updateMany({
            where: { id: caseRecord.id, dealStage: "DELIVERY_REVIEW" },
            data: {
                dealStage: "WORKING",
                paymentStatus: caseRecord.fundedAt
                    ? caseRecord.paymentStatus ?? "COMPLETED"
                    : "REVISION_REQUESTED",
            },
        });
        if (!gate.count) {
            throw new DealFlowError("The deal state changed, refresh and try again.", 409);
        }
        await Prisma.dealDeliverable.update({
            where: { id: deliverable.id },
            data: {
                status: "CHANGES_REQUESTED",
                reviewedById: actorId,
                reviewedAt: now,
                reviewNote: note,
                requestedChanges,
            },
        });
        await postDealSystemMessage(
            caseRecord.id,
            actorId,
            "CLIENT",
            [
                "Changes requested on the delivery.",
                note ? `Reason: ${note.slice(0, 400)}` : null,
                ...requestedChanges.map((change, index) => `${index + 1}. ${change}`),
            ]
                .filter(Boolean)
                .join("\n")
        );
        await recordDealActivity({
            caseId: caseRecord.id,
            actorId,
            actorRole: "CLIENT",
            kind: "changes_requested",
            title: "Changes requested",
            meta: { deliverableId: deliverable.id, requestedChanges },
        });
        await notifyDeal({
            userId: caseRecord.developerId,
            actorId,
            kind: "CASE_REVISION_REQUESTED",
            title: "Changes requested",
            body: `${caseRecord.dealTitle ?? "Your deal"}, the client asked for changes before approval.`,
            caseId: caseRecord.id,
        });
        return { outcome: "request_changes" as const };
    }

    // Approve.
    const funded = Boolean(caseRecord.fundedAt);
    if (funded) {
        const protectionEndsAt = new Date(now.getTime() + PROTECTION_WINDOW_MS);
        const gate = await Prisma.middlemanCase.updateMany({
            where: { id: caseRecord.id, dealStage: "DELIVERY_REVIEW" },
            data: {
                dealStage: "PROTECTION",
                protectionEndsAt,
            },
        });
        if (!gate.count) {
            throw new DealFlowError("The deal state changed, refresh and try again.", 409);
        }
        await Prisma.dealDeliverable.update({
            where: { id: deliverable.id },
            data: {
                status: "APPROVED",
                reviewedById: actorId,
                reviewedAt: now,
                reviewNote: input.note?.trim().slice(0, 2000) || null,
            },
        });
        await postDealSystemMessage(
            caseRecord.id,
            actorId,
            "CLIENT",
            [
                "Delivery approved ✓",
                `Protected release started, payment is released automatically on ${protectionEndsAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })} unless a protected dispute is opened.`,
            ].join("\n")
        );
        await recordDealActivity({
            caseId: caseRecord.id,
            actorId,
            actorRole: "CLIENT",
            kind: "delivery_approved",
            title: "Delivery approved, protected release started",
            meta: {
                deliverableId: deliverable.id,
                protectionEndsAt: protectionEndsAt.toISOString(),
            },
        });
        await notifyDeal({
            userId: caseRecord.developerId,
            actorId,
            kind: "CASE_DELIVERY_APPROVED",
            title: "Delivery approved 🎉",
            body: `${caseRecord.dealTitle ?? "Your deal"}, payment releases automatically after the ${MIDDLEMAN_HOLD_DAYS}-day protection period.`,
            caseId: caseRecord.id,
        });
        return { outcome: "approved" as const, protectionEndsAt };
    }

    // Unfunded deals (Robux / off-platform): no protection window to run,
    // complete immediately, honestly (never "RELEASED").
    const gate = await Prisma.middlemanCase.updateMany({
        where: { id: caseRecord.id, dealStage: "DELIVERY_REVIEW" },
        data: {
            dealStage: "COMPLETED",
            status: "COMPLETED",
            paymentStatus: "CLOSED_UNFUNDED",
            completedAt: now,
        },
    });
    if (!gate.count) {
        throw new DealFlowError("The deal state changed, refresh and try again.", 409);
    }
    await Prisma.dealDeliverable.update({
        where: { id: deliverable.id },
        data: {
            status: "APPROVED",
            reviewedById: actorId,
            reviewedAt: now,
            reviewNote: input.note?.trim().slice(0, 2000) || null,
        },
    });
    await finalizeDealCompletion(caseRecord, {
        actorId,
        released: false,
    });
    return { outcome: "approved" as const, completed: true as const };
};

// ---------------------------------------------------------------------------
// Protected release / completion
// ---------------------------------------------------------------------------

const finalizeDealCompletion = async (
    caseRecord: CaseRecord,
    input: { actorId?: string | null; released: boolean; creditUsd?: number }
) => {
    // State the rate this case was actually charged at: a managed VinDevs
    // Teams case was quoted (and charged) the managed rate. Resolved in memory
    // off the loaded record, so a legacy case still reads as self-serve.
    const feePercent = resolveCaseFeePercent(caseRecord);
    await postDealSystemMessage(
        caseRecord.id,
        input.actorId ?? caseRecord.clientId,
        input.actorId ? dealRoleOf(caseRecord, input.actorId) ?? "MIDDLEMAN" : "MIDDLEMAN",
        input.released
            ? [
                  "Deal complete. Payment released.",
                  typeof input.creditUsd === "number"
                      ? `Developer credited: ${formatUsd(input.creditUsd)} (after the ${feePercent}% ${feeLabelForPercent(feePercent)}).`
                      : null,
                  "This deal is now part of both portfolios as a verified collaboration.",
              ]
                  .filter(Boolean)
                  .join("\n")
            : [
                  "Deal complete.",
                  "Payment for this deal was handled outside VinDevs protection.",
                  "This deal is now archived permanently.",
              ].join("\n")
    );
    await recordDealActivity({
        caseId: caseRecord.id,
        actorId: input.actorId ?? null,
        actorRole: input.actorId
            ? dealRoleOf(caseRecord, input.actorId)
            : "MIDDLEMAN",
        kind: input.released ? "released" : "completed_unfunded",
        title: input.released
            ? "Payment released, deal complete"
            : "Deal complete",
        meta:
            typeof input.creditUsd === "number"
                ? { creditUsd: input.creditUsd }
                : null,
    });
    await Promise.all([
        notifyDeal({
            userId: caseRecord.developerId,
            kind: "CASE_DEAL_COMPLETED",
            title: input.released ? "Payment released 🎉" : "Deal complete 🎉",
            body: input.released
                ? `${caseRecord.dealTitle ?? "Your deal"} is complete and the payment is in your balance.`
                : `${caseRecord.dealTitle ?? "Your deal"} is complete.`,
            caseId: caseRecord.id,
        }),
        notifyDeal({
            userId: caseRecord.clientId,
            kind: "CASE_DEAL_COMPLETED",
            title: "Deal complete 🎉",
            body: `${caseRecord.dealTitle ?? "Your deal"} is done. Leave a moon rating for the collaboration.`,
            caseId: caseRecord.id,
        }),
    ]);
    if (caseRecord.linkedPostId) {
        await recordMarketplaceSignal({
            postId: caseRecord.linkedPostId,
            signalType: "DEAL_COMPLETED",
            actorId: caseRecord.clientId,
            metadata: { caseId: caseRecord.id, released: input.released },
        }).catch(() => null);
    }
    await opsDealLog("Protected deal completed", [
        `Case: ${caseRecord.id}`,
        `Released: ${input.released ? "yes" : "no (unfunded)"}`,
        typeof input.creditUsd === "number"
            ? `Developer credit: ${formatUsd(input.creditUsd)}`
            : "",
    ]);
};

/**
 * The one place money moves. Race-gated exactly like the legacy staff
 * confirm_release; used by the auto-release sweep, the client "Release now"
 * button, and the staff payment route.
 */
export const releaseProtectedDeal = async (
    caseId: string,
    options: { actorId?: string | null; source: "auto" | "client" | "staff" }
) => {
    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
    });
    if (!caseRecord) throw new DealFlowError("Deal not found.", 404);
    const payment = String(caseRecord.paymentStatus ?? "").trim().toUpperCase();
    if (payment === "RELEASED") {
        throw new DealFlowError("This deal has already been released.", 409);
    }
    // A staff release IS the dispute resolution in the developer's favor,
    // the payment route restricts it to scam-investigation/administration/
    // assigned staff, exactly who adjudicates disputes. Auto/client releases
    // stay paused while a dispute is open.
    const staffResolvingDispute =
        options.source === "staff" &&
        (payment === "DISPUTED" || Boolean(caseRecord.disputeTicketId));
    if (options.source !== "staff") {
        if (payment === "DISPUTED" || caseRecord.disputeTicketId) {
            throw new DealFlowError("A dispute is open, release is paused.", 409);
        }
    }
    if (
        !caseRecord.paymentAmountUsd ||
        !Number.isFinite(caseRecord.paymentAmountUsd) ||
        caseRecord.paymentAmountUsd <= 0
    ) {
        throw new DealFlowError("No secured amount to release.", 400);
    }
    if (isDealCase(caseRecord) && !caseRecord.fundedAt) {
        throw new DealFlowError("This deal was never funded on VinDevs.", 409);
    }
    // Stage and hold-window rules are enforced HERE, not only in callers. The
    // callers do check today, but this function credits real money, so a new
    // caller must not be able to skip the protection model by accident. Staff
    // is exempt because a staff release IS the dispute adjudication.
    if (isDealCase(caseRecord) && options.source !== "staff") {
        const stage = getDealStage(caseRecord);
        if (stage !== "PROTECTION") {
            throw new DealFlowError(
                "Release becomes available once the delivery is approved and the protected window starts.",
                409
            );
        }
        if (options.source === "auto") {
            const endsAt = caseRecord.protectionEndsAt
                ? new Date(caseRecord.protectionEndsAt).getTime()
                : null;
            if (!endsAt || endsAt > Date.now()) {
                throw new DealFlowError(
                    "The protected window has not ended yet.",
                    409
                );
            }
        }
    }

    // Legacy cases store the fee-inclusive TOTAL in paymentAmountUsd (the
    // staff checkout amount); deal-flow cases store the agreed BASE budget,
    // the client paid base + fee on top, so the developer receives the base.
    const dealCase = isDealCase(caseRecord);
    // The rate this case was charged at: managed for a VinDevs Teams case,
    // self-serve for everything else (including every legacy row, where the
    // column is absent and resolves to the self-serve rate in memory).
    const feePercent = resolveCaseFeePercent(caseRecord);
    const baseUsd = round2(caseRecord.paymentAmountUsd);
    const totalChargeUsd = dealCase
        ? calculateTotalChargeUsdAtPercent(baseUsd, feePercent)
        : baseUsd;
    const feeUsd = dealCase
        ? calculateFeeUsdAtPercent(baseUsd, feePercent)
        : round2(
              totalChargeUsd - round2(totalChargeUsd / (1 + feePercent / 100))
          );
    const developerCreditUsd = dealCase
        ? baseUsd
        : round2(totalChargeUsd - feeUsd);

    const updated = await Prisma.$transaction(async (tx) => {
        // Fresh in-tx read: a dispute opened between the pre-checks above and
        // this transaction must still pause a non-staff release.
        const current = await tx.middlemanCase.findUnique({
            where: { id: caseId },
        });
        if (!current) {
            throw new DealFlowError("Deal not found.", 404);
        }
        const currentPayment = String(current.paymentStatus ?? "")
            .trim()
            .toUpperCase();
        if (
            options.source !== "staff" &&
            (currentPayment === "DISPUTED" || current.disputeTicketId)
        ) {
            throw new DealFlowError("A dispute is open, release is paused.", 409);
        }
        const gate = await tx.middlemanCase.updateMany({
            where: {
                id: caseId,
                NOT: { paymentStatus: "RELEASED" },
            },
            data: {
                paymentStatus: "RELEASED",
                status: "COMPLETED",
                // The dated event and the fee actually earned, frozen at the
                // moment of release. Without these, "released" was an undated
                // string and the fee was re-derived from a mutable constant.
                releasedAt: new Date(),
                platformFeeUsd: feeUsd,
                ...(isDealCase(caseRecord)
                    ? {
                          dealStage: "COMPLETED",
                          completedAt: new Date(),
                          // The release closes any open dispute lock.
                          disputeTicketId: null,
                          disputedAgreementVersion: null,
                      }
                    : {}),
            },
        });
        if (!gate.count) {
            throw new DealFlowError("This deal has already been released.", 409);
        }
        await tx.userProfile.update({
            where: { discordId: caseRecord.developerId },
            data: { assetBalanceUsd: { increment: developerCreditUsd } },
        });
        return tx.middlemanCase.findUnique({ where: { id: caseId } });
    });

    // The release is a revenue event: the fee became earned income and the
    // principal became a payout obligation. Until this event existed, funded ->
    // released -> repeat could not be reported at all.
    void recordGrowthEvent({
        userId: caseRecord.clientId,
        type: "REVENUE",
        feature: "MIDDLEMAN",
        revenueFeature: "MIDDLEMAN",
        action: "deal_released",
        valueUsd: feeUsd,
        currency: "USD",
        metadata: {
            caseId: caseRecord.id,
            source: options.source,
            developerCreditUsd,
            totalChargeUsd,
            feePercent,
        },
    }).catch(() => null);

    if (staffResolvingDispute) {
        await recordDealActivity({
            caseId: caseRecord.id,
            actorId: options.actorId ?? null,
            actorRole: "MIDDLEMAN",
            kind: "dispute_resolved",
            title: "Dispute resolved, payment released to the developer",
            meta: { ticketId: caseRecord.disputeTicketId ?? null },
        });
    }

    await finalizeDealCompletion(caseRecord, {
        actorId: options.actorId ?? null,
        released: true,
        creditUsd: developerCreditUsd,
    });

    return {
        caseRecord: updated ?? caseRecord,
        developerCreditUsd,
        platformFeeUsd: feeUsd,
        totalChargeUsd,
    };
};

/**
 * Staff resolution of a dispute in the CLIENT's favor (or a simple unpause):
 * clears the dispute lock without moving money. Refunds themselves remain a
 * manual Stripe-dashboard action; this restores the deal state around them.
 */
export const resolveDealDispute = async (
    caseRecord: CaseRecord,
    input: {
        actorId: string;
        outcome: "resume" | "cancel";
    }
) => {
    if (!isDealCase(caseRecord)) {
        throw new DealFlowError("Not a protected deal.", 409);
    }
    const payment = String(caseRecord.paymentStatus ?? "").trim().toUpperCase();
    if (!caseRecord.disputeTicketId && payment !== "DISPUTED") {
        throw new DealFlowError("No open dispute on this deal.", 409);
    }
    if (input.outcome === "cancel") {
        await Prisma.middlemanCase.update({
            where: { id: caseRecord.id },
            data: {
                dealStage: "CANCELLED",
                status: "CANCELLED",
                paymentStatus: "REFUNDED",
                refundedAt: new Date(),
                disputeTicketId: null,
                disputedAgreementVersion: null,
            },
        });
        // The refund is still issued by a human in the Stripe dashboard, but
        // the liability now exists as a record the moment it is decided,
        // amount, case, decider, instead of only a status string. The
        // reconciliation sweep marks it COMPLETED when Stripe reports the
        // matching refund.
        if (caseRecord.fundedAt && caseRecord.paymentAmountUsd) {
            const feePercent = resolveCaseFeePercent(caseRecord);
            const refundUsd = calculateTotalChargeUsdAtPercent(
                round2(caseRecord.paymentAmountUsd),
                feePercent
            );
            await Prisma.paymentRefund
                .create({
                    data: {
                        provider: "stripe",
                        checkoutSessionId:
                            typeof caseRecord.paymentReference === "string" &&
                            caseRecord.paymentReference.startsWith("cs_")
                                ? caseRecord.paymentReference
                                : null,
                        paymentIntentId:
                            typeof caseRecord.paymentReference === "string" &&
                            caseRecord.paymentReference.startsWith("pi_")
                                ? caseRecord.paymentReference
                                : null,
                        caseId: caseRecord.id,
                        amountUsd: refundUsd,
                        reason: "Dispute resolved in the client's favor.",
                        status: "RECORDED",
                        initiatedBy: input.actorId,
                    },
                })
                .catch((error) =>
                    console.error("Failed to record dispute refund:", error)
                );
            void recordGrowthEvent({
                userId: caseRecord.clientId,
                type: "REVENUE",
                feature: "MIDDLEMAN",
                revenueFeature: "MIDDLEMAN",
                action: "deal_refund_recorded",
                valueUsd: -refundUsd,
                currency: "USD",
                metadata: { caseId: caseRecord.id, source: "dispute" },
            }).catch(() => null);
        }
    } else {
        // Resume: restore the pre-dispute payment vocabulary and, if the
        // protection window lapsed during the dispute, restart it.
        const wasProtection = getDealStage(caseRecord) === "PROTECTION";
        const protectionExpired =
            wasProtection &&
            (!caseRecord.protectionEndsAt ||
                new Date(caseRecord.protectionEndsAt).getTime() <= Date.now());
        await Prisma.middlemanCase.update({
            where: { id: caseRecord.id },
            data: {
                paymentStatus: caseRecord.fundedAt ? "COMPLETED" : "PENDING",
                disputeTicketId: null,
                disputedAgreementVersion: null,
                ...(protectionExpired
                    ? {
                          protectionEndsAt: new Date(
                              Date.now() + PROTECTION_WINDOW_MS
                          ),
                      }
                    : {}),
            },
        });
    }
    await recordDealActivity({
        caseId: caseRecord.id,
        actorId: input.actorId,
        actorRole: "MIDDLEMAN",
        kind: "dispute_resolved",
        title:
            input.outcome === "cancel"
                ? "Dispute resolved, deal cancelled for refund"
                : "Dispute resolved, deal resumed",
        meta: { ticketId: caseRecord.disputeTicketId ?? null },
    });
    await postDealSystemMessage(
        caseRecord.id,
        input.actorId,
        "MIDDLEMAN",
        input.outcome === "cancel"
            ? "Dispute resolved: the deal is cancelled. Any refund is handled by VinDevs staff."
            : "Dispute resolved: the deal resumes where it left off."
    );
};

/**
 * Either party may walk away from an accepted deal while the budget is still
 * unsecured (AGREEMENT stage), otherwise an ignored funding step would trap
 * both sides forever.
 */
export const cancelUnfundedDeal = async (
    caseRecord: CaseRecord,
    actorId: string
) => {
    const role = dealRoleOf(caseRecord, actorId);
    if (!role) {
        throw new DealFlowError("Only a participant can cancel this deal.", 403);
    }
    if (getDealStage(caseRecord) !== "AGREEMENT" || caseRecord.fundedAt) {
        throw new DealFlowError(
            "This deal can no longer be cancelled from here.",
            409
        );
    }
    const gate = await Prisma.middlemanCase.updateMany({
        where: { id: caseRecord.id, dealStage: "AGREEMENT" },
        data: {
            dealStage: "CANCELLED",
            status: "CANCELLED",
            paymentStatus: "OFFER_CANCELLED",
        },
    });
    if (!gate.count) {
        throw new DealFlowError("The deal state changed, refresh and try again.", 409);
    }
    await recordDealActivity({
        caseId: caseRecord.id,
        actorId,
        actorRole: role,
        kind: "deal_cancelled",
        title: "Deal cancelled before funding",
    });
    const counterpartyId = dealCounterpartyOf(caseRecord, actorId);
    if (counterpartyId) {
        await notifyDeal({
            userId: counterpartyId,
            actorId,
            kind: "CASE_OFFER_CANCELLED",
            title: "Deal cancelled",
            body: `${caseRecord.dealTitle ?? "The deal"} was cancelled before the payment was secured.`,
            caseId: caseRecord.id,
        });
    }
};

// ---------------------------------------------------------------------------
// Dispute linkage
// ---------------------------------------------------------------------------

export const markDealDisputed = async (
    caseRecord: CaseRecord,
    input: { ticketId: string; actorId: string; category?: string | null }
) => {
    if (!isDealCase(caseRecord)) return;
    await Prisma.middlemanCase.update({
        where: { id: caseRecord.id },
        data: {
            disputeTicketId: input.ticketId,
            disputedAgreementVersion: caseRecord.activeAgreementVersion ?? null,
        },
    });
    await recordDealActivity({
        caseId: caseRecord.id,
        actorId: input.actorId,
        actorRole: dealRoleOf(caseRecord, input.actorId) ?? "MIDDLEMAN",
        kind: "dispute_opened",
        title: "Protected dispute opened",
        meta: {
            ticketId: input.ticketId,
            category: input.category ?? null,
            agreementVersion: caseRecord.activeAgreementVersion ?? null,
        },
    });
};

/**
 * Legacy writers (staff status/payment routes) call this so a stale dealStage
 * never contradicts a terminal legacy write.
 */
export const syncDealStageForLegacyWrite = (
    caseRecord: Pick<CaseRecord, "dealStage">,
    next: { status?: string | null; paymentStatus?: string | null }
): Record<string, unknown> => {
    const stage = getDealStage(caseRecord);
    if (!stage) return {};
    const nextStatus = next.status ?? null;
    const nextPayment = String(next.paymentStatus ?? "").trim().toUpperCase();
    if (nextStatus === "CANCELLED" || nextPayment === "REFUNDED") {
        return { dealStage: "CANCELLED" };
    }
    if (nextStatus === "COMPLETED" || nextPayment === "RELEASED") {
        return { dealStage: "COMPLETED", completedAt: new Date() };
    }
    return {};
};

// ---------------------------------------------------------------------------
// Sweeps
// ---------------------------------------------------------------------------

/**
 * Hourly sweep: expire stale offers, remind developers near the deadline, and
 * release matured protection windows. All queries fetch supersets and filter
 * in memory (VinDB nullable-field equality is unreliable).
 */
export const runProtectedDealSweep = async (options?: { nowMs?: number }) => {
    const nowMs = options?.nowMs ?? Date.now();
    const openCases = await Prisma.middlemanCase.findMany({
        where: { status: { in: ["IN_REVIEW", "PENDING_MIDDLEMAN"] } },
        take: 5000,
    });
    if (openCases.length >= 5000) {
        console.warn(
            "[deal-sweep] open-case superset hit the 5000 cap, some deals may wait for the next pass"
        );
    }
    const dealCases = openCases.filter((record) => isDealCase(record));

    let expired = 0;
    let reminded = 0;
    let released = 0;
    let stuck = 0;

    for (const record of dealCases) {
        const stage = getDealStage(record);
        try {
            if (stage === "OFFER") {
                const expiresAt = record.offerExpiresAt
                    ? new Date(record.offerExpiresAt).getTime()
                    : null;
                if (!expiresAt) continue;
                if (expiresAt <= nowMs) {
                    if (await expireOfferIfDue(record)) expired += 1;
                    continue;
                }
                if (expiresAt - nowMs <= OFFER_EXPIRY_REMINDER_MS) {
                    const recipient =
                        record.offerSentById === record.clientId
                            ? record.developerId
                            : record.clientId;
                    await notifyDeal({
                        userId: recipient,
                        kind: "CASE_OFFER_EXPIRING",
                        title: "Offer expiring soon",
                        body: `${record.dealTitle ?? "An offer"} expires in about ${Math.max(1, Math.round((expiresAt - nowMs) / 3_600_000))}h, accept it or mark yourself unavailable.`,
                        caseId: record.id,
                        dedupe: {
                            targetHref: `/cases/${record.id}`,
                            sinceMs: OFFER_RESPONSE_WINDOW_MS,
                        },
                    });
                    reminded += 1;
                }
                continue;
            }
            if (stage === "PROTECTION") {
                const endsAt = record.protectionEndsAt
                    ? new Date(record.protectionEndsAt).getTime()
                    : null;
                if (!endsAt || endsAt > nowMs) continue;
                const payment = String(record.paymentStatus ?? "")
                    .trim()
                    .toUpperCase();
                if (payment === "DISPUTED" || record.disputeTicketId) continue;
                if (!record.fundedAt) {
                    stuck += 1;
                    console.warn(
                        `[deal-sweep] case ${record.id} in PROTECTION past deadline but not releasable (unfunded)`
                    );
                    continue;
                }
                try {
                    await releaseProtectedDeal(record.id, { source: "auto" });
                    released += 1;
                } catch (error) {
                    stuck += 1;
                    console.warn(
                        `[deal-sweep] case ${record.id} matured but release failed:`,
                        error
                    );
                }
            }
        } catch (error) {
            console.error(`[deal-sweep] failed for case ${record.id}:`, error);
        }
    }

    return { scanned: dealCases.length, expired, reminded, released, stuck };
};
