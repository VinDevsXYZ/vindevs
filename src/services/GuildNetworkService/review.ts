import { Prisma } from "@/utils/prisma";
import type { NetworkApplication } from "@/../generated/prisma";
import { canManageVinDevsStaff } from "@/services/GuildService";

import { LIMITS, UNDECIDED_APPLICATION_STATUSES } from "./definitions";
import {
    NetworkApplicationError,
    assertDecisionReason,
    recordApplicationEvent,
} from "./applications";
import { createMemberFromApplication } from "./members";

/**
 * Review of network applications. SUPERUSER ONLY.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE GATE
 * ─────────────────────────────────────────────────────────────────────────
 * Reviewing a community's application to join the VinDevs network is
 * restricted to VinDevs superusers. Not a department. Not a rank. Not a
 * Discord role. Not the guild's own staff.
 *
 * Expressed exactly two ways and no others:
 *
 *   routes  requireStaffPage(req, res, { superuserOnly: true })
 *           requireStaffApi(req, res, { superuserOnly: true })
 *   service isNetworkReviewer(userId)   ← this file, below
 *
 * WHY NOT A DEPARTMENT. A StaffDepartmentKey is assignable to a non-superuser
 * by writing one StaffDepartmentAssignment row. Adding a "partnerships"
 * department would mean the guarantee held only until somebody was enrolled
 * into it. There is deliberately no `canReviewNetworkApplications(access)`
 * helper derived from a StaffAccessSnapshot either, every helper of that
 * shape in this codebase is department-derived, and one would invite exactly
 * the widening this rule exists to prevent.
 *
 * WHAT `superuserOnly` RESOLVES TO, verified end to end:
 *   staffGuard.isAuthorized  → `access.isSuperuser || canManageVinDevsStaff(id)`
 *   canManageVinDevsStaff    → `VINDEVS_SUPERUSER_IDS.has(id)`
 *   VINDEVS_SUPERUSER_IDS    → DEFAULT_SUPERUSER_ID + Configuration
 *                              .discordApp.superusers (env VINDEVS_SUPERUSER_IDS
 *                              / VINDEVS_SUPERUSER_ID)
 *   access.isSuperuser       → set true by that same call and nowhere else
 * The `||` is redundant, not a widening. The `superuserOnly` branch is FIRST
 * in the guard's if-chain, so it cannot be softened by also passing
 * `departments`, those are ignored.
 *
 * OPERATIONAL COST OF THIS RULE, stated rather than designed around: the
 * superuser set is built once at module import from the environment, so
 * adding a reviewer needs a process restart, and there is no delegation path.
 * If the superuser is unavailable the queue stalls. That is the price of the
 * requirement, not a defect in it.
 */

/**
 * The single service-side expression of the gate.
 *
 * Routes should prefer the staff guards (they render the right 401/403), but
 * anything reaching this model from a non-route context, a Discord command, a
 * scheduled job acting on someone's behalf, calls this.
 */
export const isNetworkReviewer = (userId: string | null | undefined): boolean =>
    typeof userId === "string" &&
    userId.length > 0 &&
    canManageVinDevsStaff(userId);

/** Throwing form, for service functions that must not be called unguarded. */
export const assertNetworkReviewer = (userId: string | null | undefined) => {
    if (!isNetworkReviewer(userId)) {
        throw new NetworkApplicationError(
            "Network application review is limited to VinDevs superusers.",
            "invalid",
        );
    }
    return userId as string;
};

/**
 * Claim an application so two reviewers do not write the same decision.
 *
 * Compare-and-swap: the claim only lands if the row is still unclaimed (or
 * already claimed by the same person, which makes re-claiming idempotent).
 */
export const claimApplication = async (input: {
    applicationId: string;
    actorId: string;
}) => {
    assertNetworkReviewer(input.actorId);

    const result = await Prisma.networkApplication.updateMany({
        where: {
            id: input.applicationId,
            status: { in: [...UNDECIDED_APPLICATION_STATUSES] },
            OR: [{ claimedById: null }, { claimedById: input.actorId }],
        },
        data: {
            claimedById: input.actorId,
            claimedAt: new Date(),
            status: "UNDER_REVIEW",
        },
    });

    if (result.count === 0) {
        throw new NetworkApplicationError(
            "That application is already claimed or already decided.",
            "conflict",
        );
    }

    await recordApplicationEvent({
        applicationId: input.applicationId,
        actorId: input.actorId,
        type: "claimed",
    });
};

export const releaseApplication = async (input: {
    applicationId: string;
    actorId: string;
}) => {
    assertNetworkReviewer(input.actorId);

    const result = await Prisma.networkApplication.updateMany({
        where: {
            id: input.applicationId,
            status: "UNDER_REVIEW",
            claimedById: input.actorId,
        },
        data: { claimedById: null, claimedAt: null, status: "SUBMITTED" },
    });

    if (result.count === 0) {
        throw new NetworkApplicationError(
            "You do not hold that application.",
            "conflict",
        );
    }

    await recordApplicationEvent({
        applicationId: input.applicationId,
        actorId: input.actorId,
        type: "released",
    });
};

/** An internal note. Never shown to the applicant. */
export const addApplicationNote = async (input: {
    applicationId: string;
    actorId: string;
    body: string;
}) => {
    assertNetworkReviewer(input.actorId);

    const body = input.body.trim().slice(0, LIMITS.note);
    if (body.length < 2) {
        throw new NetworkApplicationError("Write something.", "invalid");
    }

    const application = await Prisma.networkApplication.findUnique({
        where: { id: input.applicationId },
        select: { id: true },
    });
    if (!application) {
        throw new NetworkApplicationError(
            "Application not found.",
            "not-found",
        );
    }

    const note = await Prisma.networkApplicationNote.create({
        data: {
            applicationId: input.applicationId,
            authorId: input.actorId,
            body,
        },
    });

    await recordApplicationEvent({
        applicationId: input.applicationId,
        actorId: input.actorId,
        type: "note_added",
    });

    return note;
};

export type ReviewDecision = "approve" | "reject" | "request-changes";

export type DecisionResult = {
    application: NetworkApplication;
    /** Present on approval. Mirrors the careers `enrollment` shape: a failure
     *  here is surfaced, never silently swallowed, because there is no
     *  transaction spanning the decision and the member row. */
    member: {
        attempted: boolean;
        status: "created" | "updated" | "failed";
        id?: string;
        slug?: string;
        error?: string;
    } | null;
};

/**
 * Record a decision.
 *
 * The status write is conditional on the row still being undecided, and the
 * function re-reads and returns 409 when it is not, so two superusers clicking
 * at the same instant produce one decision rather than two.
 *
 * On approval the member row is created/updated in a second step. That step is
 * NOT transactional with the decision (this codebase has no transaction across
 * these flows), so its outcome is reported explicitly in `member` rather than
 * being assumed.
 */
export const decideApplication = async (input: {
    applicationId: string;
    actorId: string;
    decision: ReviewDecision;
    reviewerMessage: string;
}): Promise<DecisionResult> => {
    assertNetworkReviewer(input.actorId);

    const nextStatus =
        input.decision === "approve"
            ? "APPROVED"
            : input.decision === "reject"
              ? "REJECTED"
              : "CHANGES_REQUESTED";

    // A rejection and a changes-request are both read by a person, so both
    // must say why. An approval may carry a short welcome note or nothing.
    const reviewerMessage =
        input.decision === "approve"
            ? input.reviewerMessage.trim().slice(0, LIMITS.reviewerMessage)
            : assertDecisionReason(
                  input.reviewerMessage,
                  input.decision === "reject" ? "rejection" : "changes",
              );

    const isFinal = input.decision !== "request-changes";

    const result = await Prisma.networkApplication.updateMany({
        where: {
            id: input.applicationId,
            status: { in: [...UNDECIDED_APPLICATION_STATUSES] },
        },
        data: {
            status: nextStatus,
            reviewerId: input.actorId,
            reviewerMessage: reviewerMessage || null,
            ...(isFinal ? { decisionAt: new Date() } : {}),
        },
    });

    if (result.count === 0) {
        throw new NetworkApplicationError(
            "This application has already been decided.",
            "conflict",
        );
    }

    await recordApplicationEvent({
        applicationId: input.applicationId,
        actorId: input.actorId,
        type:
            input.decision === "approve"
                ? "approved"
                : input.decision === "reject"
                  ? "rejected"
                  : "changes_requested",
        data: { reviewerMessage: reviewerMessage || null },
    });

    const application = await Prisma.networkApplication.findUnique({
        where: { id: input.applicationId },
    });
    if (!application) {
        throw new NetworkApplicationError(
            "Application not found.",
            "not-found",
        );
    }

    if (input.decision !== "approve") {
        return { application, member: null };
    }

    // ---- Approval side effect: the community joins the network ----------
    try {
        const outcome = await createMemberFromApplication({
            application,
            actorId: input.actorId,
        });
        await recordApplicationEvent({
            applicationId: application.id,
            actorId: input.actorId,
            type: "member_created",
            data: { memberId: outcome.member.id, slug: outcome.member.slug },
        });
        return {
            application,
            member: {
                attempted: true,
                status: outcome.created ? "created" : "updated",
                id: outcome.member.id,
                slug: outcome.member.slug,
            },
        };
    } catch (error) {
        console.error(
            "Approved a network application but failed to create the member:",
            error,
        );
        return {
            application,
            member: {
                attempted: true,
                status: "failed",
                error:
                    error instanceof Error
                        ? error.message
                        : "Unknown failure.",
            },
        };
    }
};
