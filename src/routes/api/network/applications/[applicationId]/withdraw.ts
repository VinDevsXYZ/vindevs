// POST /api/network/applications/:applicationId/withdraw
//
// The applicant withdrawing their own application. Not a staff surface, the
// only person this endpoint can ever act for is the signed-in user, because
// their id is the one written into the WHERE clause below.
//
// CSRF: the global `enforceAuthenticatedMutationProtection` middleware already
// covers every session-bearing POST, satisfied by an `x-csrf-token` header or
// a verified same-origin request. public/ux/network.js sends the header
// explicitly, so a non-browser caller works too, same-origin alone does not.

import type { Request, Response } from "express";

import {
    NetworkApplicationError,
    applicationErrorStatus,
    withdrawApplication,
} from "@/services/GuildNetworkService";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";

export async function POST(req: Request, res: Response) {
    // PRODUCT RULE: public read is public, but this is a write, so this is
    // where we ask for a session.
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const applicationId = String(req.params.applicationId ?? "");

    try {
        // AUTHORIZATION AND RACE GUARD ARE THE SAME STATEMENT.
        //
        // `withdrawApplication` is a conditional updateMany whose WHERE clause
        // is `id + applicantId + status in (undecided)`. Passing the session
        // user's id as `applicantId` means someone else's application simply
        // matches zero rows, exactly as an already-decided one does, the
        // service raises a NetworkApplicationError either way.
        //
        // So do NOT read the row first and check its owner: a read-then-write
        // reintroduces the window where a reviewer's decision lands between the
        // two statements, and it leaks the existence of other people's
        // applications through a distinguishable 403. One conditional write is
        // both the permission check and the compare-and-swap.
        await withdrawApplication({
            applicationId,
            applicantId: session.user.id,
        });

        return res.json({ success: true, message: "Withdrawn." });
    } catch (error) {
        if (error instanceof NetworkApplicationError) {
            return res
                .status(applicationErrorStatus(error))
                .json({ success: false, error: error.message });
        }
        console.error("Network application withdraw failed:", error);
        return res
            .status(500)
            .json({
                success: false,
                error: "Something went wrong on our side. The application was not withdrawn and is still open. Try again.",
            });
    }
}
