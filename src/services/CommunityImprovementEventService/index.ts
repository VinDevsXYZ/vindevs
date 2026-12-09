import crypto from "node:crypto";
import Configuration from "@/Configuration";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    createUserNotification,
} from "@/services/UserNotificationService";
import {
    hasAnyDepartmentOf,
    hasDepartment,
    resolveStaffAccessSnapshot,
    type StaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { Prisma } from "@/utils/prisma";
import {
    canGrantCommunityImprovementReward,
    hasAcceptedCommunityImprovementEvaluation,
    hasImplementedCommunityImprovementEvaluation,
} from "./status";

const EVENT_STATUSES = [
    "DRAFT",
    "SCHEDULED",
    "ACTIVE",
    "PAUSED",
    "ENDED",
    "ARCHIVED",
] as const;
const SUBMISSION_TYPES = [
    "BUG",
    "UI_UX",
    "FEATURE",
    "BALANCE_ECONOMY",
    "TEXT_CONTENT",
    "SECURITY",
    "OTHER",
] as const;
const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
const SUBMISSION_STATUSES = [
    "NEW",
    "UNDER_REVIEW",
    "ACCEPTED",
    "DUPLICATE",
    "REJECTED",
    "IMPLEMENTED",
    "REWARDED",
] as const;
const REWARD_TYPES = ["CREDIT", "ROBUX", "VINTOKENS", "BADGE", "TITLE", "OTHER"] as const;

type EventStatus = (typeof EVENT_STATUSES)[number];
type SubmissionType = (typeof SUBMISSION_TYPES)[number];
type Severity = (typeof SEVERITIES)[number];
type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];
type RewardType = (typeof REWARD_TYPES)[number];

const REVIEW_DECISION_STATUSES = new Set<SubmissionStatus>([
    "ACCEPTED",
    "DUPLICATE",
    "REJECTED",
    "IMPLEMENTED",
]);
const ACCEPTANCE_DECISION_STATUSES = new Set<SubmissionStatus>([
    "ACCEPTED",
    "IMPLEMENTED",
]);

const MAX_TITLE_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 4_000;
const MAX_EXPECTED_LENGTH = 1_500;
const MAX_CONTEXT_LENGTH = 1_000;
const MAX_URL_LENGTH = 2_048;
const USER_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const USER_RATE_LIMIT_COUNT = 5;
const RAPID_SUBMISSION_MS = 30 * 1000;
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
const ADMIN_EXPORT_LIMIT = 5_000;
const ADMIN_LIST_LIMIT = 250;
const USER_LIST_LIMIT = 100;

export class CommunityImprovementError extends Error {
    constructor(
        message: string,
        public readonly status = 400,
        public readonly code = "COMMUNITY_IMPROVEMENT_ERROR"
    ) {
        super(message);
        this.name = "CommunityImprovementError";
    }
}

export type CommunityImprovementStaffAccess = {
    snapshot: StaffAccessSnapshot;
    canReview: boolean;
    canManageEvents: boolean;
    canGrantRewards: boolean;
};

export type SubmitCommunityImprovementInput = {
    type?: unknown;
    title?: unknown;
    description?: unknown;
    expectedBehavior?: unknown;
    screenshotUrl?: unknown;
    severity?: unknown;
    currentUrl?: unknown;
    elementContext?: unknown;
    elementTag?: unknown;
    elementText?: unknown;
    browserInfo?: unknown;
    viewportWidth?: unknown;
    viewportHeight?: unknown;
    metadata?: unknown;
    userAgent?: string | null;
    user?: {
        id: string;
        username?: string | null;
        displayName?: string | null;
    };
};

export type EventInput = {
    name?: unknown;
    description?: unknown;
    startAt?: unknown;
    endAt?: unknown;
    status?: unknown;
    rewardPoolCredits?: unknown;
    rewardPoolRobux?: unknown;
    rewardPoolVinTokens?: unknown;
    rightClickEnabled?: unknown;
    publicLeaderboardEnabled?: unknown;
    publicRobuxEnabled?: unknown;
    rewardConfig?: unknown;
};

export type SubmissionReviewInput = {
    status?: unknown;
    assignedReviewerId?: unknown;
    internalNotes?: unknown;
    note?: unknown;
    duplicateOfId?: unknown;
    rewardCreditAmount?: unknown;
    rewardRobuxAmount?: unknown;
    rewardVinTokensAmount?: unknown;
    rewardBadgeIds?: unknown;
    rewardTitleIds?: unknown;
};

export type GrantRewardInput = {
    creditAmount?: unknown;
    robuxAmount?: unknown;
    vinTokensAmount?: unknown;
    badgeIds?: unknown;
    titleIds?: unknown;
    reason?: unknown;
    overridePool?: unknown;
};

const DEFAULT_REWARD_CONFIG = {
    simpleApprovedBugRobux: 20,
    usefulImprovementRobux: 200,
    majorFeatureRobux: 1000,
    exceptionalFeatureRobuxMax: 2000,
    eventPoolRobux: 20000,
    eventPoolVinTokens: 10000,
    badges: [
        "Founding Builder",
        "Alpha Tester",
        "Pioneer",
        "Bug Hunter",
        "Feature Contributor",
    ],
};

const normalizeText = (value: unknown, limit: number) =>
    typeof value === "string"
        ? value.replace(/\s+/g, " ").trim().slice(0, limit)
        : "";

const normalizeMultilineText = (value: unknown, limit: number) =>
    typeof value === "string"
        ? value
              .replace(/\r\n/g, "\n")
              .replace(/\n{4,}/g, "\n\n\n")
              .trim()
              .slice(0, limit)
        : "";

const normalizeEnumToken = (value: unknown) =>
    typeof value === "string"
        ? value
              .trim()
              .toUpperCase()
              .replace(/&/g, " AND ")
              .replace(/[\/\-]+/g, "_")
              .replace(/[^A-Z0-9]+/g, "_")
              .replace(/^_+|_+$/g, "")
        : "";

const normalizeSubmissionType = (value: unknown): SubmissionType => {
    const token = normalizeEnumToken(value);
    if (token.includes("UI") || token.includes("UX")) return "UI_UX";
    if (token.includes("FEATURE")) return "FEATURE";
    if (token.includes("BALANCE") || token.includes("ECONOMY")) {
        return "BALANCE_ECONOMY";
    }
    if (token.includes("TEXT") || token.includes("CONTENT")) return "TEXT_CONTENT";
    if (token.includes("SECURITY")) return "SECURITY";
    if (token.includes("BUG") || token.includes("ISSUE")) return "BUG";
    return SUBMISSION_TYPES.includes(token as SubmissionType)
        ? (token as SubmissionType)
        : "OTHER";
};

const normalizeSeverity = (value: unknown): Severity => {
    const token = normalizeEnumToken(value);
    if (token === "CRITICAL" || token === "HIGH" || token === "MEDIUM" || token === "LOW") {
        return token;
    }
    if (token.includes("URGENT") || token.includes("BLOCK")) return "CRITICAL";
    if (token.includes("MAJOR")) return "HIGH";
    if (token.includes("MINOR")) return "LOW";
    return "MEDIUM";
};

const normalizeStatus = (value: unknown, fallback: SubmissionStatus): SubmissionStatus => {
    const token = normalizeEnumToken(value);
    if (token === "REVIEWING") return "UNDER_REVIEW";
    if (token === "UNDER_REVIEW") return "UNDER_REVIEW";
    return SUBMISSION_STATUSES.includes(token as SubmissionStatus)
        ? (token as SubmissionStatus)
        : fallback;
};

const normalizeEventStatus = (value: unknown, fallback: EventStatus): EventStatus => {
    const token = normalizeEnumToken(value);
    return EVENT_STATUSES.includes(token as EventStatus)
        ? (token as EventStatus)
        : fallback;
};

const normalizeNonNegativeInt = (value: unknown, fallback = 0) => {
    if (value === null || value === undefined || value === "") return fallback;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(0, Math.trunc(parsed));
};

const normalizePositiveInt = (value: unknown) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(0, Math.trunc(parsed));
};

const normalizeBoolean = (value: unknown, fallback: boolean) => {
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
        if (/^(1|true|yes|on)$/i.test(value)) return true;
        if (/^(0|false|no|off)$/i.test(value)) return false;
    }
    return fallback;
};

const normalizeStringArray = (value: unknown, limit = 8) => {
    const raw = Array.isArray(value)
        ? value
        : typeof value === "string"
          ? value.split(/[,\n]/)
          : [];
    return Array.from(
        new Set(
            raw
                .map((item) => normalizeText(item, 80))
                .filter(Boolean)
        )
    ).slice(0, limit);
};

const parseOptionalDate = (value: unknown) => {
    if (value === null || value === undefined || value === "") return null;
    if (value instanceof Date && Number.isFinite(value.getTime())) return value;
    if (typeof value !== "string" && typeof value !== "number") return null;
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) {
        throw new CommunityImprovementError("Date value is invalid.", 400, "INVALID_DATE");
    }
    return parsed;
};

const normalizeUrl = (value: unknown) => {
    const raw = normalizeText(value, MAX_URL_LENGTH);
    if (!raw) return "";
    try {
        const url = new URL(raw, Configuration.webApp.baseUrl);
        if (!/^https?:$/.test(url.protocol)) return "";
        return `${url.pathname}${url.search}${url.hash}`.startsWith("/")
            ? url.toString().slice(0, MAX_URL_LENGTH)
            : raw;
    } catch {
        return raw.slice(0, MAX_URL_LENGTH);
    }
};

const extractPagePath = (value: string) => {
    try {
        const url = new URL(value, Configuration.webApp.baseUrl);
        return `${url.pathname}${url.search}`.slice(0, 512);
    } catch {
        return value.split("#")[0]?.slice(0, 512) ?? null;
    }
};

const sanitizeJsonValue = (value: unknown, depth = 0): unknown => {
    if (depth > 3) return null;
    if (value === null) return null;
    if (typeof value === "string") return normalizeMultilineText(value, 1_000);
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value === "boolean") return value;
    if (Array.isArray(value)) {
        return value.slice(0, 20).map((entry) => sanitizeJsonValue(entry, depth + 1));
    }
    if (typeof value === "object") {
        const output: Record<string, unknown> = {};
        for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
            const safeKey = normalizeText(key, 80);
            if (!safeKey) continue;
            output[safeKey] = sanitizeJsonValue(entry, depth + 1);
        }
        return output;
    }
    return null;
};

const toPrismaJson = (value: unknown) => value as any;

const createDuplicateKey = (input: {
    eventId: string;
    userId: string;
    type: SubmissionType;
    title: string;
    currentUrl: string;
}) =>
    crypto
        .createHash("sha256")
        .update(
            [
                input.eventId,
                input.userId,
                input.type,
                input.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
                extractPagePath(input.currentUrl) ?? input.currentUrl,
            ].join("|")
        )
        .digest("hex");

const ensureStaffAccess = async (actorId: string): Promise<CommunityImprovementStaffAccess> => {
    const snapshot = await resolveStaffAccessSnapshot(actorId);
    const isSuperuser = canManageVinDevsStaff(actorId) || snapshot.isSuperuser;
    const isAdmin = isSuperuser || hasDepartment(snapshot, "administration");
    const canReview =
        isAdmin ||
        hasAnyDepartmentOf(snapshot, [
            "community_representatives",
            "administration",
        ]);

    return {
        snapshot,
        canReview,
        canManageEvents: isAdmin,
        canGrantRewards: isAdmin,
    };
};

const assertCanReview = async (actorId: string) => {
    const access = await ensureStaffAccess(actorId);
    if (!access.canReview) {
        throw new CommunityImprovementError(
            "Community Representative or Administration access required.",
            403,
            "STAFF_ACCESS_REQUIRED"
        );
    }
    return access;
};

const assertCanManageEvents = async (actorId: string) => {
    const access = await ensureStaffAccess(actorId);
    if (!access.canManageEvents) {
        throw new CommunityImprovementError(
            "Administration access required to manage community improvement events.",
            403,
            "ADMIN_ACCESS_REQUIRED"
        );
    }
    return access;
};

const assertCanGrantRewards = async (actorId: string) => {
    const access = await ensureStaffAccess(actorId);
    if (!access.canGrantRewards) {
        throw new CommunityImprovementError(
            "Administration access required to grant event rewards.",
            403,
            "ADMIN_ACCESS_REQUIRED"
        );
    }
    return access;
};

const writeAudit = async (input: {
    actorId: string;
    action: string;
    eventId?: string | null;
    submissionId?: string | null;
    rewardId?: string | null;
    targetId?: string | null;
    metadata?: Record<string, unknown> | null;
}) => {
    try {
        await Prisma.communityImprovementAuditLog.create({
            data: {
                actorId: input.actorId,
                action: input.action,
                eventId: input.eventId ?? null,
                submissionId: input.submissionId ?? null,
                rewardId: input.rewardId ?? null,
                targetId: input.targetId ?? null,
                metadata: input.metadata
                    ? toPrismaJson(sanitizeJsonValue(input.metadata))
                    : null,
            },
        });
    } catch (error) {
        console.error("Failed to write community improvement audit log:", error);
    }
};

const notifyUser = async (input: {
    userId: string;
    kind:
        | "COMMUNITY_IMPROVEMENT_RECEIVED"
        | "COMMUNITY_IMPROVEMENT_REVIEW"
        | "COMMUNITY_IMPROVEMENT_ACCEPTED"
        | "COMMUNITY_IMPROVEMENT_REJECTED"
        | "COMMUNITY_IMPROVEMENT_IMPLEMENTED"
        | "COMMUNITY_IMPROVEMENT_REWARDED";
    title: string;
    body: string;
    targetHref?: string;
    metadata?: Record<string, unknown>;
}) => {
    await createUserNotification({
        userId: input.userId,
        kind: input.kind,
        title: input.title,
        body: input.body,
        targetHref: input.targetHref,
        metadata: input.metadata ?? null,
        dm: true,
    }).catch((error) => {
        console.error("Failed to create community improvement notification:", error);
    });
};

const notifyAdminsForHighSeverity = async (submission: {
    id: string;
    title: string;
    type: SubmissionType;
    severity: Severity;
    currentUrl: string;
}) => {
    if (submission.severity !== "HIGH" && submission.severity !== "CRITICAL" && submission.type !== "SECURITY") {
        return;
    }
    const recipients = Array.from(
        new Set(
            [
                ...Configuration.discordApp.superusers,
            ].filter(Boolean)
        )
    );
    await Promise.all(
        recipients.map((userId) =>
            createUserNotification({
                userId,
                kind: "COMMUNITY_IMPROVEMENT_REVIEW",
                title: "High-impact community report",
                body: `${submission.severity} ${submission.type.replace(/_/g, " ").toLowerCase()} submitted: ${submission.title}`,
                targetHref: `/staff/community-improvements?submission=${encodeURIComponent(submission.id)}`,
                metadata: {
                    submissionId: submission.id,
                    currentUrl: submission.currentUrl,
                    severity: submission.severity,
                    type: submission.type,
                },
                dm: true,
            }).catch(() => null)
        )
    );
};

export const resolveCommunityImprovementAccess = ensureStaffAccess;

export const getActiveCommunityImprovementEvent = async () => {
    const now = new Date();
    return Prisma.communityImprovementEvent.findFirst({
        where: {
            status: "ACTIVE",
            OR: [{ startAt: null }, { startAt: { lte: now } }],
            AND: [{ OR: [{ endAt: null }, { endAt: { gt: now } }] }],
        },
        orderBy: [{ startAt: "desc" }, { createdAt: "desc" }],
    });
};

export const getCurrentCommunityImprovementEvent = async () => {
    const active = await getActiveCommunityImprovementEvent();
    if (active) return { event: active, state: "active" as const };

    const now = new Date();
    const upcoming = await Prisma.communityImprovementEvent.findFirst({
        where: {
            status: "SCHEDULED",
            startAt: { gt: now },
        },
        orderBy: { startAt: "asc" },
    });
    if (upcoming) return { event: upcoming, state: "upcoming" as const };

    const latest = await Prisma.communityImprovementEvent.findFirst({
        where: { status: { not: "ARCHIVED" } },
        orderBy: { createdAt: "desc" },
    });
    return latest ? { event: latest, state: "latest" as const } : null;
};

export const getCommunityImprovementClientConfig = async (isAuthenticated: boolean) => {
    const active = await getActiveCommunityImprovementEvent();
    return {
        enabled: Boolean(active?.rightClickEnabled),
        authenticated: isAuthenticated,
        loginUrl: "/login/start?next=/community-improvements",
        event: active
            ? {
                  id: active.id,
                  name: active.name,
                  description: active.description,
                  status: active.status,
                  startAt: active.startAt,
                  endAt: active.endAt,
                  publicLeaderboardEnabled: active.publicLeaderboardEnabled,
                  publicRobuxEnabled: active.publicRobuxEnabled,
              }
            : null,
    };
};

export const listCommunityImprovementEvents = async (actorId: string) => {
    await assertCanReview(actorId);
    return Prisma.communityImprovementEvent.findMany({
        orderBy: { createdAt: "desc" },
        take: 50,
    });
};

export const createCommunityImprovementEvent = async (
    actorId: string,
    input: EventInput
) => {
    await assertCanManageEvents(actorId);
    const name =
        normalizeText(input.name, 90) || "Community Improvement Event";
    const description =
        normalizeMultilineText(input.description, 1_500) ||
        "Help improve VinDevs. Submit bugs, suggestions, and improvements. Accepted contributions may receive rewards and permanent recognition.";
    const startAt = parseOptionalDate(input.startAt);
    const endAt = parseOptionalDate(input.endAt);
    if (startAt && endAt && endAt <= startAt) {
        throw new CommunityImprovementError(
            "End date must be after start date.",
            400,
            "INVALID_DATE_RANGE"
        );
    }
    const status = normalizeEventStatus(input.status, startAt ? "SCHEDULED" : "DRAFT");
    if (status === "ACTIVE") {
        await Prisma.communityImprovementEvent.updateMany({
            where: { status: "ACTIVE" },
            data: { status: "PAUSED", updatedById: actorId },
        });
    }

    const event = await Prisma.communityImprovementEvent.create({
        data: {
            name,
            description,
            status,
            startAt: status === "ACTIVE" && !startAt ? new Date() : startAt,
            endAt,
            rewardPoolCredits: normalizeNonNegativeInt(input.rewardPoolCredits, 5000),
            rewardPoolRobux: normalizeNonNegativeInt(input.rewardPoolRobux, 20000),
            rewardPoolVinTokens: normalizeNonNegativeInt(input.rewardPoolVinTokens, 10000),
            rightClickEnabled: normalizeBoolean(input.rightClickEnabled, false),
            publicLeaderboardEnabled: normalizeBoolean(input.publicLeaderboardEnabled, true),
            publicRobuxEnabled: normalizeBoolean(input.publicRobuxEnabled, false),
            rewardConfig:
                input.rewardConfig && typeof input.rewardConfig === "object"
                    ? toPrismaJson(sanitizeJsonValue(input.rewardConfig))
                    : toPrismaJson(DEFAULT_REWARD_CONFIG),
            createdById: actorId,
            updatedById: actorId,
        },
    });
    await writeAudit({
        actorId,
        action: "event_create",
        eventId: event.id,
        targetId: event.id,
        metadata: { status: event.status },
    });
    return event;
};

export const updateCommunityImprovementEvent = async (
    actorId: string,
    eventId: string,
    input: EventInput & { action?: unknown }
) => {
    await assertCanManageEvents(actorId);
    const event = await Prisma.communityImprovementEvent.findUnique({
        where: { id: eventId },
    });
    if (!event) {
        throw new CommunityImprovementError("Event not found.", 404, "EVENT_NOT_FOUND");
    }

    const action = normalizeEnumToken(input.action);
    const data: Record<string, unknown> = { updatedById: actorId };
    const metadata: Record<string, unknown> = {};

    if (input.name !== undefined) data.name = normalizeText(input.name, 90) || event.name;
    if (input.description !== undefined) {
        data.description =
            normalizeMultilineText(input.description, 1_500) || event.description;
    }
    if (input.startAt !== undefined) data.startAt = parseOptionalDate(input.startAt);
    if (input.endAt !== undefined) data.endAt = parseOptionalDate(input.endAt);
    if (input.rewardPoolCredits !== undefined) {
        data.rewardPoolCredits = normalizeNonNegativeInt(input.rewardPoolCredits);
    }
    if (input.rewardPoolRobux !== undefined) {
        data.rewardPoolRobux = normalizeNonNegativeInt(input.rewardPoolRobux);
    }
    if (input.rewardPoolVinTokens !== undefined) {
        data.rewardPoolVinTokens = normalizeNonNegativeInt(input.rewardPoolVinTokens);
    }
    if (input.rightClickEnabled !== undefined) {
        data.rightClickEnabled = normalizeBoolean(
            input.rightClickEnabled,
            event.rightClickEnabled
        );
    }
    if (input.publicLeaderboardEnabled !== undefined) {
        data.publicLeaderboardEnabled = normalizeBoolean(
            input.publicLeaderboardEnabled,
            event.publicLeaderboardEnabled
        );
    }
    if (input.publicRobuxEnabled !== undefined) {
        data.publicRobuxEnabled = normalizeBoolean(
            input.publicRobuxEnabled,
            event.publicRobuxEnabled
        );
    }
    if (input.rewardConfig !== undefined && typeof input.rewardConfig === "object") {
        data.rewardConfig = sanitizeJsonValue(input.rewardConfig);
    }

    if (input.status !== undefined) {
        data.status = normalizeEventStatus(input.status, event.status as EventStatus);
    }

    if (action) {
        if (action === "START" || action === "RESUME") {
            await Prisma.communityImprovementEvent.updateMany({
                where: { status: "ACTIVE", id: { not: eventId } },
                data: { status: "PAUSED", updatedById: actorId },
            });
            data.status = "ACTIVE";
            if (!event.startAt && data.startAt === undefined) data.startAt = new Date();
            metadata.transition = action.toLowerCase();
        } else if (action === "PAUSE") {
            data.status = "PAUSED";
            metadata.transition = "pause";
        } else if (action === "END") {
            data.status = "ENDED";
            if (!event.endAt && data.endAt === undefined) data.endAt = new Date();
            metadata.transition = "end";
        } else if (action === "ARCHIVE") {
            data.status = "ARCHIVED";
            data.archivedAt = new Date();
            data.rightClickEnabled = false;
            metadata.transition = "archive";
        }
    }

    if (data.startAt && data.endAt && data.endAt instanceof Date && data.startAt instanceof Date && data.endAt <= data.startAt) {
        throw new CommunityImprovementError(
            "End date must be after start date.",
            400,
            "INVALID_DATE_RANGE"
        );
    }

    const updated = await Prisma.communityImprovementEvent.update({
        where: { id: eventId },
        data,
    });
    await writeAudit({
        actorId,
        action: action ? `event_${String(metadata.transition ?? action.toLowerCase())}` : "event_update",
        eventId,
        targetId: eventId,
        metadata: {
            ...metadata,
            beforeStatus: event.status,
            afterStatus: updated.status,
        },
    });
    return updated;
};

export const submitCommunityImprovement = async (
    input: SubmitCommunityImprovementInput
) => {
    if (!input.user?.id) {
        throw new CommunityImprovementError(
            "Sign in to submit community improvements.",
            401,
            "AUTH_REQUIRED"
        );
    }
    const event = await getActiveCommunityImprovementEvent();
    if (!event || !event.rightClickEnabled) {
        throw new CommunityImprovementError(
            "Community improvement submissions are not active right now.",
            409,
            "EVENT_INACTIVE"
        );
    }

    const title = normalizeText(input.title, MAX_TITLE_LENGTH);
    const description = normalizeMultilineText(
        input.description,
        MAX_DESCRIPTION_LENGTH
    );
    if (title.length < 6) {
        throw new CommunityImprovementError(
            "Add a clearer title before submitting.",
            400,
            "TITLE_REQUIRED"
        );
    }
    if (description.length < 20) {
        throw new CommunityImprovementError(
            "Describe the issue or improvement in at least 20 characters.",
            400,
            "DESCRIPTION_REQUIRED"
        );
    }

    const now = new Date();
    const rateWindowStart = new Date(now.getTime() - USER_RATE_LIMIT_WINDOW_MS);
    const [recentCount, latestSubmission] = await Promise.all([
        Prisma.communityImprovementSubmission.count({
            where: {
                eventId: event.id,
                userId: input.user.id,
                createdAt: { gte: rateWindowStart },
            },
        }),
        Prisma.communityImprovementSubmission.findFirst({
            where: { eventId: event.id, userId: input.user.id },
            orderBy: { createdAt: "desc" },
        }),
    ]);
    if (recentCount >= USER_RATE_LIMIT_COUNT) {
        throw new CommunityImprovementError(
            "You have reached the event submission rate limit. Try again later.",
            429,
            "RATE_LIMITED"
        );
    }
    if (
        latestSubmission &&
        latestSubmission.createdAt.getTime() > now.getTime() - RAPID_SUBMISSION_MS
    ) {
        throw new CommunityImprovementError(
            "Wait a few seconds before sending another suggestion.",
            429,
            "RAPID_SUBMISSION"
        );
    }

    const type = normalizeSubmissionType(input.type);
    const severity = normalizeSeverity(input.severity);
    const currentUrl =
        normalizeUrl(input.currentUrl) || Configuration.webApp.baseUrl;
    const duplicateKey = createDuplicateKey({
        eventId: event.id,
        userId: input.user.id,
        type,
        title,
        currentUrl,
    });
    const duplicate = await Prisma.communityImprovementSubmission.findFirst({
        where: {
            eventId: event.id,
            userId: input.user.id,
            duplicateKey,
            createdAt: { gte: new Date(now.getTime() - DUPLICATE_WINDOW_MS) },
        },
        orderBy: { createdAt: "desc" },
    });
    if (duplicate) {
        throw new CommunityImprovementError(
            "This looks like a duplicate of a recent submission.",
            409,
            "DUPLICATE_SUBMISSION"
        );
    }

    const viewportWidth = normalizePositiveInt(input.viewportWidth) || null;
    const viewportHeight = normalizePositiveInt(input.viewportHeight) || null;
    const browserInfo =
        normalizeText(input.browserInfo, 500) ||
        normalizeText(input.userAgent, 500) ||
        null;
    const metadata = sanitizeJsonValue({
        ...(typeof input.metadata === "object" && input.metadata
            ? (input.metadata as Record<string, unknown>)
            : {}),
        submittedAt: now.toISOString(),
        serverUserAgent: normalizeText(input.userAgent, 500),
    });

    const submission = await Prisma.communityImprovementSubmission.create({
        data: {
            eventId: event.id,
            userId: input.user.id,
            username: normalizeText(input.user.username, 80) || null,
            displayName: normalizeText(input.user.displayName, 100) || null,
            type,
            title,
            description,
            expectedBehavior:
                normalizeMultilineText(input.expectedBehavior, MAX_EXPECTED_LENGTH) ||
                null,
            screenshotUrl: normalizeUrl(input.screenshotUrl) || null,
            severity,
            status: "NEW",
            currentUrl,
            pagePath: extractPagePath(currentUrl),
            elementContext:
                normalizeText(input.elementContext, MAX_CONTEXT_LENGTH) || null,
            elementTag: normalizeText(input.elementTag, 80) || null,
            elementText: normalizeText(input.elementText, 300) || null,
            browserInfo,
            viewportWidth,
            viewportHeight,
            metadata: toPrismaJson(metadata),
            duplicateKey,
        },
    });

    await Promise.all([
        notifyUser({
            userId: input.user.id,
            kind: "COMMUNITY_IMPROVEMENT_RECEIVED",
            title: "Suggestion received",
            body: "Your VinDevs improvement submission was received for staff review.",
            targetHref: "/community-improvements#my-submissions",
            metadata: { submissionId: submission.id, eventId: event.id },
        }),
        notifyAdminsForHighSeverity(submission),
    ]);

    return submission;
};

export const listMyCommunityImprovementSubmissions = async (userId: string) => {
    const submissions = await Prisma.communityImprovementSubmission.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: USER_LIST_LIMIT,
    });
    const eventIds = Array.from(new Set(submissions.map((entry) => entry.eventId)));
    const events = eventIds.length
        ? await Prisma.communityImprovementEvent.findMany({
              where: { id: { in: eventIds } },
              select: { id: true, name: true, status: true },
          })
        : [];
    const submissionIds = submissions.map((entry) => entry.id);
    const rewardRows = submissionIds.length
        ? await Prisma.communityImprovementReward.findMany({
              where: {
                  submissionId: { in: submissionIds },
                  status: { in: ["GRANTED", "ADJUSTED"] },
              },
              select: { submissionId: true, type: true, amount: true },
              take: 5_000,
          })
        : [];
    const eventMap = new Map(events.map((event) => [event.id, event]));
    const rewardTotals = new Map<
        string,
        { credit: number; robux: number; vinTokens: number }
    >();
    for (const reward of rewardRows) {
        const totals =
            rewardTotals.get(reward.submissionId) ??
            { credit: 0, robux: 0, vinTokens: 0 };
        if (reward.type === "CREDIT") totals.credit += reward.amount;
        if (reward.type === "ROBUX") totals.robux += reward.amount;
        if (reward.type === "VINTOKENS") totals.vinTokens += reward.amount;
        rewardTotals.set(reward.submissionId, totals);
    }
    return submissions.map((submission) => ({
        ...submission,
        event: eventMap.get(submission.eventId) ?? null,
        grantedRewards: rewardTotals.get(submission.id) ?? {
            credit: 0,
            robux: 0,
            vinTokens: 0,
        },
    }));
};

export const listCommunityImprovementSubmissionsForStaff = async (
    actorId: string,
    filters: {
        eventId?: unknown;
        status?: unknown;
        type?: unknown;
        severity?: unknown;
        query?: unknown;
        assignedReviewerId?: unknown;
        limit?: unknown;
    } = {}
) => {
    await assertCanReview(actorId);
    const where: Record<string, unknown> = {};
    const eventId = normalizeText(filters.eventId, 120);
    if (eventId) where.eventId = eventId;
    const statusToken = normalizeEnumToken(filters.status);
    if (SUBMISSION_STATUSES.includes(statusToken as SubmissionStatus)) {
        where.status = statusToken;
    }
    const typeToken = normalizeEnumToken(filters.type);
    if (SUBMISSION_TYPES.includes(typeToken as SubmissionType)) {
        where.type = typeToken;
    }
    const severityToken = normalizeEnumToken(filters.severity);
    if (SEVERITIES.includes(severityToken as Severity)) {
        where.severity = severityToken;
    }
    const reviewerId = normalizeText(filters.assignedReviewerId, 80);
    if (reviewerId) where.assignedReviewerId = reviewerId;

    const query = normalizeText(filters.query, 80);
    if (query) {
        where.OR = [
            { title: { contains: query, mode: "insensitive" } },
            { description: { contains: query, mode: "insensitive" } },
            { userId: { contains: query, mode: "insensitive" } },
            { username: { contains: query, mode: "insensitive" } },
            { currentUrl: { contains: query, mode: "insensitive" } },
        ];
    }
    const take = Math.min(
        ADMIN_LIST_LIMIT,
        Math.max(1, normalizePositiveInt(filters.limit) || 100)
    );
    return Prisma.communityImprovementSubmission.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take,
    });
};

export const updateCommunityImprovementSubmissionForStaff = async (
    actorId: string,
    submissionId: string,
    input: SubmissionReviewInput
) => {
    const access = await assertCanReview(actorId);
    const current = await Prisma.communityImprovementSubmission.findUnique({
        where: { id: submissionId },
    });
    if (!current) {
        throw new CommunityImprovementError(
            "Submission not found.",
            404,
            "SUBMISSION_NOT_FOUND"
        );
    }

    const data: Record<string, unknown> = {};
    const auditMetadata: Record<string, unknown> = {};
    const now = new Date();
    const note = normalizeMultilineText(input.note, 2_000);
    const normalizedInternalNotes =
        input.internalNotes !== undefined
            ? normalizeMultilineText(input.internalNotes, 3_000)
            : normalizeMultilineText(current.internalNotes, 3_000);
    const normalizedAssignedReviewerId =
        input.assignedReviewerId !== undefined
            ? normalizeText(input.assignedReviewerId, 80)
            : "";
    const nextStatus =
        input.status !== undefined
            ? normalizeStatus(input.status, current.status as SubmissionStatus)
            : null;

    if (nextStatus && nextStatus !== current.status) {
        if (nextStatus === "REWARDED") {
            throw new CommunityImprovementError(
                "Grant rewards through the reward action after evaluation; rewarded is not a review status.",
                400,
                "REWARDED_STATUS_BLOCKED"
            );
        }
        if (
            ACCEPTANCE_DECISION_STATUSES.has(nextStatus) &&
            !note &&
            !normalizedInternalNotes
        ) {
            throw new CommunityImprovementError(
                "Add an evaluation note before accepting or implementing a submission.",
                400,
                "EVALUATION_NOTE_REQUIRED"
            );
        }
        data.status = nextStatus;
        auditMetadata.beforeStatus = current.status;
        auditMetadata.afterStatus = nextStatus;
        if (nextStatus === "UNDER_REVIEW" || REVIEW_DECISION_STATUSES.has(nextStatus)) {
            data.reviewedAt = now;
            if (!normalizedAssignedReviewerId && !current.assignedReviewerId) {
                data.assignedReviewerId = actorId;
                auditMetadata.assignedReviewerId = actorId;
            }
        }
        if (["NEW", "UNDER_REVIEW", "DUPLICATE", "REJECTED"].includes(nextStatus)) {
            data.acceptedAt = null;
            data.implementedAt = null;
            data.lockedAt = null;
        }
        if (nextStatus === "ACCEPTED") {
            data.acceptedAt = current.acceptedAt ?? now;
            data.lockedAt = current.lockedAt ?? now;
        }
        if (nextStatus === "IMPLEMENTED") {
            data.acceptedAt = current.acceptedAt ?? now;
            data.implementedAt = current.implementedAt ?? now;
            data.lockedAt = current.lockedAt ?? now;
        }
    }

    if (input.assignedReviewerId !== undefined) {
        const autoReviewerId =
            nextStatus &&
            nextStatus !== current.status &&
            (nextStatus === "UNDER_REVIEW" || REVIEW_DECISION_STATUSES.has(nextStatus))
                ? actorId
                : null;
        data.assignedReviewerId = normalizedAssignedReviewerId || autoReviewerId;
        auditMetadata.assignedReviewerId = data.assignedReviewerId;
    }
    if (input.internalNotes !== undefined) {
        data.internalNotes = normalizedInternalNotes || null;
    }
    if (input.duplicateOfId !== undefined) {
        data.duplicateOfId = normalizeText(input.duplicateOfId, 120) || null;
    }
    if (input.rewardCreditAmount !== undefined) {
        data.rewardCreditAmount = normalizeNonNegativeInt(input.rewardCreditAmount);
    }
    if (input.rewardRobuxAmount !== undefined) {
        data.rewardRobuxAmount = normalizeNonNegativeInt(input.rewardRobuxAmount);
    }
    if (input.rewardVinTokensAmount !== undefined) {
        data.rewardVinTokensAmount = normalizeNonNegativeInt(
            input.rewardVinTokensAmount
        );
    }
    if (input.rewardBadgeIds !== undefined) {
        data.rewardBadgeIds = normalizeStringArray(input.rewardBadgeIds);
    }
    if (input.rewardTitleIds !== undefined) {
        data.rewardTitleIds = normalizeStringArray(input.rewardTitleIds);
    }
    if (
        !access.canGrantRewards &&
        (input.rewardCreditAmount !== undefined ||
            input.rewardRobuxAmount !== undefined ||
            input.rewardVinTokensAmount !== undefined ||
            input.rewardBadgeIds !== undefined ||
            input.rewardTitleIds !== undefined)
    ) {
        throw new CommunityImprovementError(
            "Administration access required to edit reward fields.",
            403,
            "ADMIN_ACCESS_REQUIRED"
        );
    }

    if (!Object.keys(data).length && !note) {
        throw new CommunityImprovementError(
            "No submission changes supplied.",
            400,
            "NO_CHANGES"
        );
    }

    const updated = Object.keys(data).length
        ? await Prisma.communityImprovementSubmission.update({
              where: { id: submissionId },
              data,
          })
        : current;

    if (note) {
        await Prisma.communityImprovementSubmissionNote.create({
            data: {
                eventId: current.eventId,
                submissionId,
                authorId: actorId,
                body: note,
                visibility: "internal",
            },
        });
        auditMetadata.noteAdded = true;
    }

    await writeAudit({
        actorId,
        action: nextStatus ? "submission_status_change" : "submission_update",
        eventId: current.eventId,
        submissionId,
        targetId: current.userId,
        metadata: auditMetadata,
    });

    if (nextStatus === "UNDER_REVIEW") {
        await notifyUser({
            userId: current.userId,
            kind: "COMMUNITY_IMPROVEMENT_REVIEW",
            title: "Suggestion under review",
            body: "A VinDevs staff member is reviewing your community improvement submission.",
            targetHref: "/community-improvements#my-submissions",
            metadata: { submissionId },
        });
    } else if (nextStatus === "ACCEPTED") {
        await notifyUser({
            userId: current.userId,
            kind: "COMMUNITY_IMPROVEMENT_ACCEPTED",
            title: "Suggestion accepted",
            body: "Your community improvement was accepted. Rewards are reviewed manually by staff.",
            targetHref: "/community-improvements#my-submissions",
            metadata: { submissionId },
        });
    } else if (nextStatus === "REJECTED") {
        await notifyUser({
            userId: current.userId,
            kind: "COMMUNITY_IMPROVEMENT_REJECTED",
            title: "Suggestion reviewed",
            body: "Your community improvement submission was reviewed and was not accepted for this event.",
            targetHref: "/community-improvements#my-submissions",
            metadata: { submissionId },
        });
    } else if (nextStatus === "IMPLEMENTED") {
        await notifyUser({
            userId: current.userId,
            kind: "COMMUNITY_IMPROVEMENT_IMPLEMENTED",
            title: "Suggestion implemented",
            body: "Your accepted community improvement has been marked as implemented.",
            targetHref: "/community-improvements#my-submissions",
            metadata: { submissionId },
        });
    }

    return updated;
};

const sumGrantedRewards = async (eventId: string, type: RewardType) => {
    const rewards = await Prisma.communityImprovementReward.findMany({
        where: {
            eventId,
            type,
            status: { in: ["GRANTED", "ADJUSTED"] },
        },
        select: { amount: true },
    });
    return rewards.reduce((sum, reward) => sum + Math.max(0, reward.amount ?? 0), 0);
};

const assertPoolAllows = async (input: {
    event: {
        id: string;
        rewardPoolCredits: number;
        rewardPoolRobux: number;
        rewardPoolVinTokens: number;
    };
    type: RewardType;
    amount: number;
    actorAccess: CommunityImprovementStaffAccess;
    overridePool: boolean;
}) => {
    if (input.amount <= 0) return;
    const pool =
        input.type === "CREDIT"
            ? input.event.rewardPoolCredits
            : input.type === "ROBUX"
              ? input.event.rewardPoolRobux
              : input.type === "VINTOKENS"
                ? input.event.rewardPoolVinTokens
                : 0;
    if (pool <= 0) {
        if (input.overridePool && input.actorAccess.snapshot.isSuperuser) return;
        throw new CommunityImprovementError(
            `${input.type} rewards are not funded for this event.`,
            409,
            "REWARD_POOL_EXCEEDED"
        );
    }
    const used = await sumGrantedRewards(input.event.id, input.type);
    if (used + input.amount <= pool) return;
    if (input.overridePool && input.actorAccess.snapshot.isSuperuser) return;
    throw new CommunityImprovementError(
        `${input.type} reward pool would be exceeded.`,
        409,
        "REWARD_POOL_EXCEEDED"
    );
};

const applyBalanceDelta = async (
    tx: any,
    userId: string,
    field: "vinylsBalance" | "vinTokensBalance",
    delta: number
) => {
    if (delta === 0) return;
    if (delta > 0) {
        await tx.userProfile.upsert({
            where: { discordId: userId },
            create: {
                discordId: userId,
                [field]: delta,
            },
            update: {
                [field]: { increment: delta },
            },
        });
        return;
    }
    const profile = await tx.userProfile.findUnique({
        where: { discordId: userId },
        select: { [field]: true },
    });
    const current = Number(profile?.[field] ?? 0);
    await tx.userProfile.upsert({
        where: { discordId: userId },
        create: {
            discordId: userId,
            [field]: 0,
        },
        update: {
            [field]: Math.max(0, current + delta),
        },
    });
};

export const grantCommunityImprovementReward = async (
    actorId: string,
    submissionId: string,
    input: GrantRewardInput
) => {
    const access = await assertCanGrantRewards(actorId);
    const submission = await Prisma.communityImprovementSubmission.findUnique({
        where: { id: submissionId },
    });
    if (!submission) {
        throw new CommunityImprovementError(
            "Submission not found.",
            404,
            "SUBMISSION_NOT_FOUND"
        );
    }
    if (submission.userId === actorId) {
        throw new CommunityImprovementError(
            "Admins cannot grant rewards to their own submissions.",
            403,
            "SELF_REWARD_BLOCKED"
        );
    }
    if (!canGrantCommunityImprovementReward(submission)) {
        throw new CommunityImprovementError(
            "Evaluate and accept a submission before granting rewards.",
            409,
            "SUBMISSION_NOT_ACCEPTED"
        );
    }

    const event = await Prisma.communityImprovementEvent.findUnique({
        where: { id: submission.eventId },
    });
    if (!event) {
        throw new CommunityImprovementError("Event not found.", 404, "EVENT_NOT_FOUND");
    }

    const creditAmount = normalizeNonNegativeInt(input.creditAmount);
    const robuxAmount = normalizeNonNegativeInt(input.robuxAmount);
    const vinTokensAmount = normalizeNonNegativeInt(input.vinTokensAmount);
    const badgeIds = normalizeStringArray(input.badgeIds);
    const titleIds = normalizeStringArray(input.titleIds);
    const reason =
        normalizeMultilineText(input.reason, 500) ||
        "Community improvement reward.";
    const overridePool = normalizeBoolean(input.overridePool, false);

    if (
        creditAmount <= 0 &&
        robuxAmount <= 0 &&
        vinTokensAmount <= 0 &&
        !badgeIds.length &&
        !titleIds.length
    ) {
        throw new CommunityImprovementError(
            "Set at least one reward before granting.",
            400,
            "NO_REWARD"
        );
    }

    await Promise.all([
        assertPoolAllows({
            event,
            type: "CREDIT",
            amount: creditAmount,
            actorAccess: access,
            overridePool,
        }),
        assertPoolAllows({
            event,
            type: "ROBUX",
            amount: robuxAmount,
            actorAccess: access,
            overridePool,
        }),
        assertPoolAllows({
            event,
            type: "VINTOKENS",
            amount: vinTokensAmount,
            actorAccess: access,
            overridePool,
        }),
    ]);

    const now = new Date();
    const rewards = await Prisma.$transaction(async (tx: any) => {
        const created: any[] = [];
        const createReward = async (
            type: RewardType,
            amount: number,
            label?: string | null,
            badgeId?: string | null,
            titleId?: string | null
        ) => {
            const reward = await tx.communityImprovementReward.create({
                data: {
                    eventId: event.id,
                    submissionId,
                    userId: submission.userId,
                    type,
                    amount,
                    label: label ?? null,
                    badgeId: badgeId ?? null,
                    titleId: titleId ?? null,
                    grantedById: actorId,
                    grantedAt: now,
                    reason,
                    status: "GRANTED",
                },
            });
            created.push(reward);
            return reward;
        };

        if (creditAmount > 0) {
            await createReward("CREDIT", creditAmount);
            await applyBalanceDelta(tx, submission.userId, "vinylsBalance", creditAmount);
        }
        if (robuxAmount > 0) {
            await createReward("ROBUX", robuxAmount);
        }
        if (vinTokensAmount > 0) {
            await createReward("VINTOKENS", vinTokensAmount);
            await applyBalanceDelta(
                tx,
                submission.userId,
                "vinTokensBalance",
                vinTokensAmount
            );
        }
        for (const badgeId of badgeIds) {
            const reward = await createReward("BADGE", 0, badgeId, badgeId, null);
            await tx.communityImprovementRecognition.create({
                data: {
                    eventId: event.id,
                    submissionId,
                    rewardId: reward.id,
                    userId: submission.userId,
                    type: "BADGE",
                    badgeId,
                    label: badgeId,
                    assignedById: actorId,
                    reason,
                },
            });
        }
        for (const titleId of titleIds) {
            const reward = await createReward("TITLE", 0, titleId, null, titleId);
            await tx.communityImprovementRecognition.create({
                data: {
                    eventId: event.id,
                    submissionId,
                    rewardId: reward.id,
                    userId: submission.userId,
                    type: "TITLE",
                    titleId,
                    label: titleId,
                    assignedById: actorId,
                    reason,
                },
            });
        }

        await tx.communityImprovementSubmission.update({
            where: { id: submissionId },
            data: {
                rewardCreditAmount: {
                    increment: creditAmount,
                },
                rewardRobuxAmount: {
                    increment: robuxAmount,
                },
                rewardVinTokensAmount: {
                    increment: vinTokensAmount,
                },
                rewardBadgeIds: badgeIds.length
                    ? Array.from(new Set([...submission.rewardBadgeIds, ...badgeIds]))
                    : submission.rewardBadgeIds,
                rewardTitleIds: titleIds.length
                    ? Array.from(new Set([...submission.rewardTitleIds, ...titleIds]))
                    : submission.rewardTitleIds,
                rewardedAt: now,
                lockedAt: submission.lockedAt ?? now,
            },
        });

        return created;
    });

    for (const reward of rewards) {
        await writeAudit({
            actorId,
            action: "reward_grant",
            eventId: event.id,
            submissionId,
            rewardId: reward.id,
            targetId: submission.userId,
            metadata: {
                type: reward.type,
                amount: reward.amount,
                overridePool:
                    overridePool && access.snapshot.isSuperuser ? true : undefined,
            },
        });
    }

    const parts = [
        creditAmount > 0 ? `${creditAmount} credit` : "",
        robuxAmount > 0 ? `${robuxAmount} Robux` : "",
        vinTokensAmount > 0 ? `${vinTokensAmount} VinTokens` : "",
        badgeIds.length ? `${badgeIds.length} badge/title reward` : "",
        titleIds.length ? `${titleIds.length} title reward` : "",
    ].filter(Boolean);
    await notifyUser({
        userId: submission.userId,
        kind: "COMMUNITY_IMPROVEMENT_REWARDED",
        title: "Community improvement reward granted",
        body: `Staff granted your event reward: ${parts.join(", ")}.`,
        targetHref: "/community-improvements#my-submissions",
        metadata: { submissionId, eventId: event.id },
    });

    return rewards;
};

export const revokeCommunityImprovementReward = async (
    actorId: string,
    rewardId: string,
    reasonInput?: unknown
) => {
    await assertCanGrantRewards(actorId);
    const reward = await Prisma.communityImprovementReward.findUnique({
        where: { id: rewardId },
    });
    if (!reward) {
        throw new CommunityImprovementError("Reward not found.", 404, "REWARD_NOT_FOUND");
    }
    if (reward.status === "REVOKED") {
        throw new CommunityImprovementError(
            "Reward is already revoked.",
            409,
            "REWARD_ALREADY_REVOKED"
        );
    }
    const reason =
        normalizeMultilineText(reasonInput, 500) ||
        "Community improvement reward revoked by staff.";
    const delta = -Math.max(0, reward.amount ?? 0);

    await Prisma.$transaction(async (tx: any) => {
        if (reward.type === "CREDIT" && delta < 0) {
            await applyBalanceDelta(tx, reward.userId, "vinylsBalance", delta);
        }
        if (reward.type === "VINTOKENS" && delta < 0) {
            await applyBalanceDelta(tx, reward.userId, "vinTokensBalance", delta);
        }
        await tx.communityImprovementReward.update({
            where: { id: rewardId },
            data: {
                status: "REVOKED",
                revokedById: actorId,
                revokedAt: new Date(),
                reason,
            },
        });
        if (reward.type === "BADGE" || reward.type === "TITLE") {
            await tx.communityImprovementRecognition.updateMany({
                where: { rewardId },
                data: {
                    status: "REVOKED",
                    revokedAt: new Date(),
                    reason,
                },
            });
        }
        const submission = await tx.communityImprovementSubmission.findUnique({
            where: { id: reward.submissionId },
        });
        if (submission) {
            const update: Record<string, unknown> = {};
            if (reward.type === "CREDIT") {
                update.rewardCreditAmount = Math.max(
                    0,
                    submission.rewardCreditAmount - reward.amount
                );
            }
            if (reward.type === "ROBUX") {
                update.rewardRobuxAmount = Math.max(
                    0,
                    submission.rewardRobuxAmount - reward.amount
                );
            }
            if (reward.type === "VINTOKENS") {
                update.rewardVinTokensAmount = Math.max(
                    0,
                    submission.rewardVinTokensAmount - reward.amount
                );
            }
            if (Object.keys(update).length) {
                await tx.communityImprovementSubmission.update({
                    where: { id: reward.submissionId },
                    data: update,
                });
            }
        }
    });

    await writeAudit({
        actorId,
        action: "reward_revoke",
        eventId: reward.eventId,
        submissionId: reward.submissionId,
        rewardId,
        targetId: reward.userId,
        metadata: { type: reward.type, amount: reward.amount, reason },
    });
    return Prisma.communityImprovementReward.findUnique({ where: { id: rewardId } });
};

export const adjustCommunityImprovementReward = async (
    actorId: string,
    rewardId: string,
    amountInput: unknown,
    reasonInput?: unknown,
    overridePoolInput?: unknown
) => {
    const access = await assertCanGrantRewards(actorId);
    const reward = await Prisma.communityImprovementReward.findUnique({
        where: { id: rewardId },
    });
    if (!reward) {
        throw new CommunityImprovementError("Reward not found.", 404, "REWARD_NOT_FOUND");
    }
    if (reward.status === "REVOKED") {
        throw new CommunityImprovementError(
            "Cannot adjust a revoked reward.",
            409,
            "REWARD_REVOKED"
        );
    }
    if (reward.type !== "CREDIT" && reward.type !== "ROBUX" && reward.type !== "VINTOKENS") {
        throw new CommunityImprovementError(
            "Only numeric rewards can be adjusted.",
            400,
            "REWARD_NOT_NUMERIC"
        );
    }
    const nextAmount = normalizePositiveInt(amountInput);
    if (nextAmount <= 0) {
        throw new CommunityImprovementError(
            "Adjusted reward amount must be positive.",
            400,
            "INVALID_REWARD_AMOUNT"
        );
    }
    const delta = nextAmount - reward.amount;
    if (delta > 0) {
        const event = await Prisma.communityImprovementEvent.findUnique({
            where: { id: reward.eventId },
        });
        if (!event) {
            throw new CommunityImprovementError(
                "Event not found.",
                404,
                "EVENT_NOT_FOUND"
            );
        }
        await assertPoolAllows({
            event,
            type: reward.type as RewardType,
            amount: delta,
            actorAccess: access,
            overridePool: normalizeBoolean(overridePoolInput, false),
        });
    }
    const reason =
        normalizeMultilineText(reasonInput, 500) ||
        "Community improvement reward adjusted by staff.";

    await Prisma.$transaction(async (tx: any) => {
        if (reward.type === "CREDIT" && delta !== 0) {
            await applyBalanceDelta(tx, reward.userId, "vinylsBalance", delta);
        }
        if (reward.type === "VINTOKENS" && delta !== 0) {
            await applyBalanceDelta(tx, reward.userId, "vinTokensBalance", delta);
        }
        await tx.communityImprovementReward.update({
            where: { id: rewardId },
            data: {
                amount: nextAmount,
                status: "ADJUSTED",
                adjustedById: actorId,
                adjustedAt: new Date(),
                reason,
            },
        });
        const submission = await tx.communityImprovementSubmission.findUnique({
            where: { id: reward.submissionId },
        });
        if (submission) {
            const field =
                reward.type === "CREDIT"
                    ? "rewardCreditAmount"
                    : reward.type === "ROBUX"
                      ? "rewardRobuxAmount"
                      : "rewardVinTokensAmount";
            await tx.communityImprovementSubmission.update({
                where: { id: reward.submissionId },
                data: {
                    [field]: Math.max(0, Number(submission[field] ?? 0) + delta),
                },
            });
        }
    });

    await writeAudit({
        actorId,
        action: "reward_adjust",
        eventId: reward.eventId,
        submissionId: reward.submissionId,
        rewardId,
        targetId: reward.userId,
        metadata: { type: reward.type, beforeAmount: reward.amount, afterAmount: nextAmount },
    });
    return Prisma.communityImprovementReward.findUnique({ where: { id: rewardId } });
};

export const getCommunityImprovementLeaderboard = async (eventId?: string | null) => {
    const current = eventId
        ? { event: await Prisma.communityImprovementEvent.findUnique({ where: { id: eventId } }) }
        : await getCurrentCommunityImprovementEvent();
    const event = current?.event ?? null;
    if (!event) return { event: null, rows: [] };
    if (!event.publicLeaderboardEnabled) {
        return { event, rows: [], hidden: true };
    }

    const [submissions, rewards] = await Promise.all([
        Prisma.communityImprovementSubmission.findMany({
            where: { eventId: event.id },
            take: 2_000,
        }),
        Prisma.communityImprovementReward.findMany({
            where: {
                eventId: event.id,
                status: { in: ["GRANTED", "ADJUSTED"] },
            },
            take: 5_000,
        }),
    ]);

    const rows = new Map<
        string,
        {
            userId: string;
            username: string | null;
            acceptedSuggestions: number;
            implementedSuggestions: number;
            totalCreditEarned: number;
            totalVinTokensEarned: number;
            totalRobuxEarned: number;
        }
    >();
    const ensure = (userId: string, username?: string | null) => {
        const existing = rows.get(userId);
        if (existing) {
            if (!existing.username && username) existing.username = username;
            return existing;
        }
        const row = {
            userId,
            username: username ?? null,
            acceptedSuggestions: 0,
            implementedSuggestions: 0,
            totalCreditEarned: 0,
            totalVinTokensEarned: 0,
            totalRobuxEarned: 0,
        };
        rows.set(userId, row);
        return row;
    };

    for (const submission of submissions) {
        const accepted = hasAcceptedCommunityImprovementEvaluation(submission);
        const implemented = hasImplementedCommunityImprovementEvaluation(submission);
        if (!accepted && !implemented) continue;
        const row = ensure(submission.userId, submission.displayName ?? submission.username);
        if (accepted) row.acceptedSuggestions += 1;
        if (implemented) row.implementedSuggestions += 1;
    }
    for (const reward of rewards) {
        const row = ensure(reward.userId);
        if (reward.type === "CREDIT") row.totalCreditEarned += reward.amount;
        if (reward.type === "VINTOKENS") row.totalVinTokensEarned += reward.amount;
        if (reward.type === "ROBUX") row.totalRobuxEarned += reward.amount;
    }

    return {
        event,
        rows: Array.from(rows.values())
            .sort(
                (left, right) =>
                    right.acceptedSuggestions - left.acceptedSuggestions ||
                    right.implementedSuggestions - left.implementedSuggestions ||
                    right.totalCreditEarned +
                        right.totalVinTokensEarned +
                        right.totalRobuxEarned -
                        (left.totalCreditEarned +
                            left.totalVinTokensEarned +
                            left.totalRobuxEarned)
            )
            .filter(
                (row) =>
                    row.acceptedSuggestions > 0 ||
                    row.implementedSuggestions > 0 ||
                    row.totalCreditEarned > 0 ||
                    row.totalVinTokensEarned > 0 ||
                    row.totalRobuxEarned > 0
            )
            .slice(0, 50)
            .map((row, index) => ({
                rank: index + 1,
                ...row,
                totalRobuxEarned: event.publicRobuxEnabled
                    ? row.totalRobuxEarned
                    : null,
            })),
    };
};

export const getCommunityImprovementStats = async (eventId: string) => {
    const [total, statusRows, rewardRows] = await Promise.all([
        Prisma.communityImprovementSubmission.count({ where: { eventId } }),
        Prisma.communityImprovementSubmission.findMany({
            where: { eventId },
            select: { status: true, severity: true, type: true },
            take: 5_000,
        }),
        Prisma.communityImprovementReward.findMany({
            where: { eventId, status: { in: ["GRANTED", "ADJUSTED"] } },
            select: { type: true, amount: true },
            take: 5_000,
        }),
    ]);
    const byStatus: Record<string, number> = {};
    const byType: Record<string, number> = {};
    const bySeverity: Record<string, number> = {};
    for (const row of statusRows) {
        byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
        byType[row.type] = (byType[row.type] ?? 0) + 1;
        bySeverity[row.severity] = (bySeverity[row.severity] ?? 0) + 1;
    }
    const rewards = {
        credit: 0,
        robux: 0,
        vinTokens: 0,
    };
    for (const row of rewardRows) {
        if (row.type === "CREDIT") rewards.credit += row.amount;
        if (row.type === "ROBUX") rewards.robux += row.amount;
        if (row.type === "VINTOKENS") rewards.vinTokens += row.amount;
    }
    return { total, byStatus, byType, bySeverity, rewards };
};

export const exportCommunityImprovementSubmissions = async (
    actorId: string,
    input: { eventId?: unknown; format?: unknown }
) => {
    await assertCanReview(actorId);
    const eventId = normalizeText(input.eventId, 120);
    const format = normalizeEnumToken(input.format) === "JSON" ? "json" : "csv";
    const rows = await Prisma.communityImprovementSubmission.findMany({
        where: eventId ? { eventId } : {},
        orderBy: { createdAt: "desc" },
        take: ADMIN_EXPORT_LIMIT,
    });
    await writeAudit({
        actorId,
        action: "submissions_export",
        eventId: eventId || null,
        metadata: { format, rows: rows.length },
    });

    if (format === "json") {
        return {
            format,
            contentType: "application/json; charset=utf-8",
            fileName: "community-improvement-submissions.json",
            body: JSON.stringify(rows, null, 2),
        };
    }

    const columns = [
        "id",
        "eventId",
        "title",
        "type",
        "status",
        "userId",
        "username",
        "currentUrl",
        "severity",
        "submittedAt",
        "assignedReviewerId",
        "rewardCreditAmount",
        "rewardRobuxAmount",
        "rewardVinTokensAmount",
        "internalNotes",
    ];
    const escapeCsv = (value: unknown) => {
        const text =
            value instanceof Date
                ? value.toISOString()
                : String(value ?? "");
        return `"${text.replace(/"/g, '""')}"`;
    };
    const body = [
        columns.join(","),
        ...rows.map((row) =>
            [
                row.id,
                row.eventId,
                row.title,
                row.type,
                row.status,
                row.userId,
                row.username,
                row.currentUrl,
                row.severity,
                row.createdAt,
                row.assignedReviewerId,
                row.rewardCreditAmount,
                row.rewardRobuxAmount,
                row.rewardVinTokensAmount,
                row.internalNotes,
            ]
                .map(escapeCsv)
                .join(",")
        ),
    ].join("\n");
    return {
        format,
        contentType: "text/csv; charset=utf-8",
        fileName: "community-improvement-submissions.csv",
        body,
    };
};

export const listCommunityImprovementRewardsForSubmission = async (
    actorId: string,
    submissionId: string
) => {
    await assertCanReview(actorId);
    return Prisma.communityImprovementReward.findMany({
        where: { submissionId },
        orderBy: { createdAt: "desc" },
    });
};

export const listCommunityImprovementNotesForSubmission = async (
    actorId: string,
    submissionId: string
) => {
    await assertCanReview(actorId);
    return Prisma.communityImprovementSubmissionNote.findMany({
        where: { submissionId },
        orderBy: { createdAt: "desc" },
        take: 100,
    });
};
