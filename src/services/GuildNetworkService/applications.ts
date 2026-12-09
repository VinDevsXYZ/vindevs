import { Prisma } from "@/utils/prisma";
import type {
    NetworkApplication,
    NetworkApplicationKind,
    NetworkApplicationStatus,
} from "@/../generated/prisma";

import {
    LIMITS,
    MIN_DECISION_REASON_LENGTH,
    NETWORK_RULES_VERSION,
    UNDECIDED_APPLICATION_STATUSES,
    questionsForKind,
} from "./definitions";
import { checkInvite, type InviteCheck } from "./invites";

/**
 * The network application pipeline.
 *
 * Structure is copied from the staff-careers pipeline, which is the only
 * race-safe review flow in this codebase: an append-only event log, and every
 * status transition written as a CONDITIONAL update so two actors at the same
 * instant cannot both win.
 *
 * AUTHORIZATION IS NOT HERE. Every function below trusts its `actorId`. The
 * superuser gate lives in review.ts and in the route guards; submit/withdraw
 * authorize against the applicant's own id at the route. Keeping the split
 * explicit is deliberate, the alternative is a service function that looks
 * safe to call from anywhere and is not.
 */

export class NetworkApplicationError extends Error {
    constructor(
        message: string,
        public readonly reason:
            | "invalid"
            | "not-found"
            | "conflict"
            | "already-open" = "invalid",
        /** Field-keyed messages for form redisplay. */
        public readonly fields: Record<string, string> = {},
    ) {
        super(message);
        this.name = "NetworkApplicationError";
    }
}

export const applicationErrorStatus = (error: NetworkApplicationError) => {
    switch (error.reason) {
        case "not-found":
            return 404;
        case "conflict":
        case "already-open":
            return 409;
        default:
            return 400;
    }
};

/**
 * Append-only audit writer.
 *
 * Never throws: a failed audit line must not fail the action it describes,
 * and a swallowed error here is strictly better than a decision that half
 * applied. It logs loudly instead.
 */
export const recordApplicationEvent = async (input: {
    applicationId: string;
    actorId?: string | null;
    type: string;
    data?: Record<string, unknown> | null;
}) => {
    try {
        await Prisma.networkApplicationEvent.create({
            data: {
                applicationId: input.applicationId,
                actorId: input.actorId ?? null,
                type: input.type,
                data: (input.data ?? undefined) as never,
            },
        });
    } catch (error) {
        console.error("Failed to record network application event:", error);
    }
};

const trimTo = (value: unknown, max: number) =>
    typeof value === "string" ? value.trim().slice(0, max) : "";

const normalizeUrl = (value: string, max: number): string | null => {
    const raw = value.trim().slice(0, max);
    if (!raw) return null;
    try {
        const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
        if (!["http:", "https:"].includes(url.protocol)) return null;
        return url.toString();
    } catch {
        return null;
    }
};

export type ApplicationDraft = {
    kind: NetworkApplicationKind;
    communityName: string;
    inviteUrl: string;
    rulesUrl?: string | null;
    rulesSummary: string;
    acceptedRules: boolean;
    responses: Record<string, string>;
};

export type ValidatedApplication = {
    draft: ApplicationDraft;
    invite: InviteCheck;
};

/**
 * Validate a submission and resolve its invite.
 *
 * Returns field-keyed errors so the form can redisplay them next to the input
 * that caused them rather than as one banner.
 */
export const validateApplication = async (
    input: Partial<ApplicationDraft>,
): Promise<ValidatedApplication> => {
    const fields: Record<string, string> = {};

    const kind: NetworkApplicationKind =
        input.kind === "PARTNER" ? "PARTNER" : "GUILD";

    const communityName = trimTo(input.communityName, LIMITS.communityName);
    if (communityName.length < 2) {
        fields.communityName = "Tell us what the community is called.";
    }

    const rulesSummary = trimTo(input.rulesSummary, LIMITS.rulesSummary);
    if (rulesSummary.length < 40) {
        fields.rulesSummary =
            "Describe how the community is moderated, in at least a couple of sentences.";
    }

    const rulesUrlRaw = trimTo(input.rulesUrl, LIMITS.rulesUrl);
    const rulesUrl = rulesUrlRaw ? normalizeUrl(rulesUrlRaw, LIMITS.rulesUrl) : null;
    if (rulesUrlRaw && !rulesUrl) {
        fields.rulesUrl = "That is not a valid link.";
    }

    if (!input.acceptedRules) {
        fields.acceptedRules =
            "You need to accept the network rules to apply.";
    }

    const responses: Record<string, string> = {};
    for (const question of questionsForKind(kind)) {
        const answer = trimTo(
            input.responses?.[question.key],
            question.maxLength,
        );
        if (question.required && answer.length < 20) {
            fields[`responses.${question.key}`] =
                "Please answer this properly, a reviewer reads every word of it.";
        }
        if (answer) responses[question.key] = answer;
    }

    // Resolve the invite last: it is the only step that talks to Discord, so
    // an application that fails on text alone never pays for a network call.
    const inviteRaw = trimTo(input.inviteUrl, LIMITS.inviteUrl);
    let invite: InviteCheck;
    if (!inviteRaw) {
        fields.inviteUrl = "A Discord server invitation is required.";
        invite = await checkInvite("");
    } else {
        invite = await checkInvite(inviteRaw);
        // An unreachable Discord is our problem, not the applicant's: accept
        // the application and let the reviewer see it was not checked.
        if (!invite.ok && !invite.unavailable) {
            fields.inviteUrl = invite.error ?? "That invite did not resolve.";
        }
    }

    if (Object.keys(fields).length) {
        throw new NetworkApplicationError(
            "Some answers need another look.",
            "invalid",
            fields,
        );
    }

    return {
        draft: {
            kind,
            communityName,
            inviteUrl: invite.url ?? inviteRaw,
            rulesUrl,
            rulesSummary,
            acceptedRules: true,
            responses,
        },
        invite,
    };
};

/** An applicant may hold one open application per community at a time. */
export const findOpenApplicationFor = async (input: {
    applicantId: string;
    discordGuildId?: string | null;
}) =>
    Prisma.networkApplication.findFirst({
        where: {
            status: { in: [...UNDECIDED_APPLICATION_STATUSES] },
            OR: [
                { applicantId: input.applicantId },
                ...(input.discordGuildId
                    ? [{ discordGuildId: input.discordGuildId }]
                    : []),
            ],
        },
        orderBy: { createdAt: "desc" },
    });

/**
 * Create an application.
 *
 * `applicantId` must already be the authenticated user's id, this function
 * does not know about sessions.
 */
export const submitApplication = async (input: {
    applicantId: string;
    validated: ValidatedApplication;
    memberId?: string | null;
}): Promise<NetworkApplication> => {
    const { draft, invite } = input.validated;

    const existing = await findOpenApplicationFor({
        applicantId: input.applicantId,
        discordGuildId: invite.guildId,
    });
    if (existing) {
        throw new NetworkApplicationError(
            existing.applicantId === input.applicantId
                ? "You already have an application waiting for a decision."
                : "That server already has an application waiting for a decision.",
            "already-open",
        );
    }

    // A server already in the network cannot re-apply for the same tier.
    if (invite.guildId) {
        const claimed = await Prisma.networkMember.findUnique({
            where: { discordGuildId: invite.guildId },
        });
        if (claimed && claimed.status === "ACTIVE") {
            if (draft.kind === "GUILD") {
                throw new NetworkApplicationError(
                    "That server is already part of the VinDevs network.",
                    "conflict",
                );
            }
            if (claimed.tier === "PARTNER") {
                throw new NetworkApplicationError(
                    "That server is already a VinDevs Partner.",
                    "conflict",
                );
            }
        }
    }

    const application = await Prisma.networkApplication.create({
        data: {
            memberId: input.memberId ?? null,
            kind: draft.kind,
            status: "SUBMITTED",
            applicantId: input.applicantId,
            communityName: draft.communityName,
            discordGuildId: invite.guildId,
            inviteUrl: draft.inviteUrl,
            inviteCode: invite.code,
            inviteValid: invite.ok,
            inviteGuildId: invite.guildId,
            inviteGuildName: invite.guildName,
            inviteMemberCount: invite.memberCount,
            inviteIsVerified: invite.isVerified,
            inviteIsPartnered: invite.isPartnered,
            inviteCheckedAt: invite.checkedAt,
            inviteError: invite.ok ? null : invite.error,
            rulesUrl: draft.rulesUrl,
            rulesSummary: draft.rulesSummary,
            networkRulesVersion: NETWORK_RULES_VERSION,
            networkRulesAccepted: true,
            responses: draft.responses as never,
        },
    });

    await recordApplicationEvent({
        applicationId: application.id,
        actorId: input.applicantId,
        type: "submitted",
        data: {
            kind: draft.kind,
            inviteValid: invite.ok,
            inviteGuildId: invite.guildId,
            memberCount: invite.memberCount,
            rulesVersion: NETWORK_RULES_VERSION,
        },
    });

    return application;
};

/**
 * Re-submit after changes were requested. Same compare-and-swap discipline as
 * a decision: only a CHANGES_REQUESTED row can be resubmitted.
 */
export const resubmitApplication = async (input: {
    applicationId: string;
    applicantId: string;
    validated: ValidatedApplication;
}) => {
    const { draft, invite } = input.validated;

    const result = await Prisma.networkApplication.updateMany({
        where: {
            id: input.applicationId,
            applicantId: input.applicantId,
            status: "CHANGES_REQUESTED",
        },
        data: {
            status: "SUBMITTED",
            communityName: draft.communityName,
            discordGuildId: invite.guildId,
            inviteUrl: draft.inviteUrl,
            inviteCode: invite.code,
            inviteValid: invite.ok,
            inviteGuildId: invite.guildId,
            inviteGuildName: invite.guildName,
            inviteMemberCount: invite.memberCount,
            inviteIsVerified: invite.isVerified,
            inviteIsPartnered: invite.isPartnered,
            inviteCheckedAt: invite.checkedAt,
            inviteError: invite.ok ? null : invite.error,
            rulesUrl: draft.rulesUrl,
            rulesSummary: draft.rulesSummary,
            networkRulesVersion: NETWORK_RULES_VERSION,
            networkRulesAccepted: true,
            responses: draft.responses as never,
            claimedById: null,
            claimedAt: null,
        },
    });

    if (result.count === 0) {
        throw new NetworkApplicationError(
            "This application is not waiting on changes.",
            "conflict",
        );
    }

    await recordApplicationEvent({
        applicationId: input.applicationId,
        actorId: input.applicantId,
        type: "resubmitted",
        data: { inviteValid: invite.ok },
    });

    return Prisma.networkApplication.findUnique({
        where: { id: input.applicationId },
    });
};

/** The applicant withdrawing their own application. */
export const withdrawApplication = async (input: {
    applicationId: string;
    applicantId: string;
}) => {
    const result = await Prisma.networkApplication.updateMany({
        where: {
            id: input.applicationId,
            applicantId: input.applicantId,
            status: { in: [...UNDECIDED_APPLICATION_STATUSES] },
        },
        data: { status: "WITHDRAWN", withdrawnAt: new Date() },
    });

    if (result.count === 0) {
        throw new NetworkApplicationError(
            "This application has already been decided.",
            "conflict",
        );
    }

    await recordApplicationEvent({
        applicationId: input.applicationId,
        actorId: input.applicantId,
        type: "withdrawn",
    });
};

export const assertDecisionReason = (
    value: string,
    what: "rejection" | "changes",
) => {
    const reason = value.trim().slice(0, LIMITS.reviewerMessage);
    if (reason.length < MIN_DECISION_REASON_LENGTH) {
        throw new NetworkApplicationError(
            what === "rejection"
                ? `A rejection needs a reason of at least ${MIN_DECISION_REASON_LENGTH} characters. The applicant reads it.`
                : `Say what needs to change, in at least ${MIN_DECISION_REASON_LENGTH} characters.`,
            "invalid",
            { reviewerMessage: "This is what the applicant will be told." },
        );
    }
    return reason;
};

export type ApplicationFilter = {
    status?: NetworkApplicationStatus | "OPEN" | "ALL";
    kind?: NetworkApplicationKind | "ALL";
    take?: number;
};

export const listApplications = async (filter: ApplicationFilter = {}) => {
    const status = filter.status ?? "OPEN";
    const kind = filter.kind ?? "ALL";

    return Prisma.networkApplication.findMany({
        where: {
            ...(status === "OPEN"
                ? { status: { in: [...UNDECIDED_APPLICATION_STATUSES] } }
                : status === "ALL"
                  ? {}
                  : { status }),
            ...(kind === "ALL" ? {} : { kind }),
        },
        orderBy: { createdAt: "asc" },
        take: Math.min(Math.max(filter.take ?? 100, 1), 200),
    });
};

export const countOpenApplications = () =>
    Prisma.networkApplication.count({
        where: { status: { in: [...UNDECIDED_APPLICATION_STATUSES] } },
    });

export const getApplication = (applicationId: string) =>
    Prisma.networkApplication.findUnique({ where: { id: applicationId } });

export const listApplicationsForApplicant = (applicantId: string) =>
    Prisma.networkApplication.findMany({
        where: { applicantId },
        orderBy: { createdAt: "desc" },
        take: 50,
    });

export const listApplicationEvents = (applicationId: string) =>
    Prisma.networkApplicationEvent.findMany({
        where: { applicationId },
        orderBy: { createdAt: "asc" },
        take: 200,
    });

/** Superuser-only on every read path. Never rendered to the applicant. */
export const listApplicationNotes = (applicationId: string) =>
    Prisma.networkApplicationNote.findMany({
        where: { applicationId },
        orderBy: { createdAt: "asc" },
        take: 200,
    });
