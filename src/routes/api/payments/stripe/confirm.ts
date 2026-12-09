import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { retrieveStripeCheckoutSession } from "@/services/Payments/stripe";
import { fulfillStripeCheckoutSession } from "@/services/Payments/stripeFulfillment";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@utils/prisma";
import { logError, logInfo } from "@/utils/logger";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const sessionId =
        typeof req.body?.sessionId === "string"
            ? req.body.sessionId
            : typeof req.query?.session_id === "string"
            ? req.query.session_id
            : "";
    if (!sessionId) {
        return res.status(400).json({ success: false, error: "Missing session id." });
    }

    try {
        const stripeSession = await retrieveStripeCheckoutSession(sessionId);
        const metadata = stripeSession.metadata ?? {};
        const ownerId = metadata.userId ?? stripeSession.client_reference_id;
        logInfo("Stripe confirm request", {
            sessionId,
            status: stripeSession.status,
            paymentStatus: stripeSession.payment_status,
            amountTotal: stripeSession.amount_total,
            metadata,
        });
        if (ownerId && ownerId !== session.user.id) {
            const isSuperuser = canManageVinDevsStaff(session.user.id);
            if (!isSuperuser) {
                const typeHint =
                    typeof metadata.type === "string"
                        ? metadata.type.toLowerCase()
                        : "";
                if (typeHint === "middleman" && typeof metadata.caseId === "string") {
                    const caseRecord = await Prisma.middlemanCase.findUnique({
                        where: { id: metadata.caseId },
                        select: {
                            developerId: true,
                            clientId: true,
                            requesterId: true,
                            assignedMiddlemanId: true,
                        },
                    });
                    const canConfirmMiddleman = Boolean(
                        caseRecord &&
                            (caseRecord.developerId === session.user.id ||
                                caseRecord.clientId === session.user.id ||
                                caseRecord.requesterId === session.user.id ||
                                caseRecord.assignedMiddlemanId === session.user.id)
                    );
                    if (!canConfirmMiddleman) {
                        return res.status(403).json({
                            success: false,
                            error: "You do not have access to confirm this payment.",
                        });
                    }
                } else {
                    return res.status(403).json({
                        success: false,
                        error: "You do not have access to confirm this payment.",
                    });
                }
            }
        }

        const result = await fulfillStripeCheckoutSession(stripeSession);
        logInfo("Stripe confirm result", { sessionId, result });
        if (result.status === "failed") {
            return res.status(500).json({
                success: false,
                error: "Payment fulfillment failed.",
            });
        }
        if (result.status === "ignored") {
            return res.status(409).json({
                success: false,
                status: result.status,
                error: "Payment is still processing. Try again in a moment.",
            });
        }
        return res.json({
            success: true,
            status: result.status,
            transactionId: result.transactionId,
        });
    } catch (error: any) {
        logError("Stripe confirmation failed", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Unable to confirm Stripe payment.",
        });
    }
}
