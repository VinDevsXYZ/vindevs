// POST /api/staff/network/:applicationId/:action
//
// ─────────────────────────────────────────────────────────────────────────
// SUPERUSER ONLY.
// ─────────────────────────────────────────────────────────────────────────
// `requireStaffApi(req, res, { superuserOnly: true })` is the gate, and it is
// applied here independently of the page guard. A page guard is not an API
// guard: these endpoints are reachable directly, so they carry their own.
//
// The service layer asserts the same thing again (assertNetworkReviewer in
// GuildNetworkService/review.ts). That is deliberate belt-and-braces, the
// review functions must not become callable-from-anywhere just because they
// are exported.
//
// CSRF: the global `enforceAuthenticatedMutationProtection` middleware already
// covers every session-bearing POST, satisfied by an `x-csrf-token` header or
// a verified same-origin request. The console sends the header explicitly, so
// this works for a programmatic caller too, same-origin alone does not.
//
// Actions: claim | release | note | approve | reject | request-changes

import type { Request, Response } from "express";

import {
    NetworkApplicationError,
    addApplicationNote,
    applicationErrorStatus,
    claimApplication,
    decideApplication,
    getApplication,
    releaseApplication,
} from "@/services/GuildNetworkService";
import { notifyNetworkApplicationDecided } from "@/services/GuildNetworkService/notifications";
import { requireStaffApi } from "@/utils/staffGuard";

const DECISIONS = new Set(["approve", "reject", "request-changes"]);

export async function POST(req: Request, res: Response) {
    const context = await requireStaffApi(req, res, { superuserOnly: true });
    if (!context) return;

    const applicationId = String(req.params.applicationId ?? "");
    const action = String(req.params.action ?? "");
    const actorId = context.session.user.id;

    try {
        if (action === "claim") {
            await claimApplication({ applicationId, actorId });
            return res.json({ success: true, message: "Claimed." });
        }

        if (action === "release") {
            await releaseApplication({ applicationId, actorId });
            return res.json({ success: true, message: "Released." });
        }

        if (action === "note") {
            const note = await addApplicationNote({
                applicationId,
                actorId,
                body: String(req.body?.body ?? ""),
            });
            return res.json({
                success: true,
                note: {
                    id: note.id,
                    authorId: note.authorId,
                    body: note.body,
                    createdAt: note.createdAt,
                },
            });
        }

        if (DECISIONS.has(action)) {
            const result = await decideApplication({
                applicationId,
                actorId,
                decision: action as "approve" | "reject" | "request-changes",
                reviewerMessage: String(req.body?.reviewerMessage ?? ""),
            });

            // Detached: a Discord outage must not fail a decision that is
            // already written. The DM stamps `decisionNotifiedAt` only when it
            // genuinely lands.
            notifyNetworkApplicationDecided({
                application: result.application,
                decision: action as "approve" | "reject" | "request-changes",
                reviewerMessage: result.application.reviewerMessage,
                memberSlug: result.member?.slug ?? null,
            });

            // The member row is written in a second, non-transactional step,
            // so its outcome is reported rather than assumed. A `failed` here
            // means the decision stands but the listing was not created.
            return res.json({
                success: true,
                message:
                    action === "approve"
                        ? result.member?.status === "failed"
                            ? "Approved, but the listing could not be created. Check the logs and create it manually."
                            : "Approved."
                        : action === "reject"
                          ? "Recorded."
                          : "Changes requested.",
                status: result.application.status,
                member: result.member,
            });
        }

        return res
            .status(404)
            .json({ success: false, error: "Unknown action." });
    } catch (error) {
        if (error instanceof NetworkApplicationError) {
            return res
                .status(applicationErrorStatus(error))
                .json({ success: false, error: error.message });
        }
        console.error(`Network review action "${action}" failed:`, error);
        return res
            .status(500)
            .json({
                success: false,
                error: "Something went wrong on our side. The application was not changed. Try again.",
            });
    }
}

/** Read the current row back, for the console to refresh without a reload. */
export async function GET(req: Request, res: Response) {
    const context = await requireStaffApi(req, res, { superuserOnly: true });
    if (!context) return;

    if (String(req.params.action ?? "") !== "state") {
        return res.status(404).json({ success: false, error: "Unknown action." });
    }

    const application = await getApplication(String(req.params.applicationId ?? ""));
    if (!application) {
        return res
            .status(404)
            .json({ success: false, error: "Application not found." });
    }

    return res.json({
        success: true,
        application: {
            id: application.id,
            status: application.status,
            claimedById: application.claimedById,
            reviewerId: application.reviewerId,
            decisionAt: application.decisionAt,
        },
    });
}
