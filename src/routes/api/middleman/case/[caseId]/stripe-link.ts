import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@/utils/prisma";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import {
    calculateFeeUsdAtPercent,
    calculateTotalChargeUsdAtPercent,
    feeLabelForPercent,
    formatUsd,
    resolveCaseFeePercent,
} from "@/services/MiddlemanService/policy";
import { broadcastMiddlemanMessage } from "@/services/MiddlemanService/messaging";
import { encodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
import { createStripeMiddlemanCheckoutSession } from "@/services/Payments/stripe";
import { inspectStoredCaseCheckout } from "@/services/Payments/stripeReturn";
import { createUserNotification } from "@/services/UserNotificationService";
import {
    dealActionBlockReason,
    isDealCase,
} from "@/services/MiddlemanService/dealFlow";
import Configuration from "@/Configuration";

const parseUsd = (value: unknown) => {
    const raw =
        typeof value === "number"
            ? String(value)
            : typeof value === "string"
              ? value
              : "";
    const normalized = raw.trim().replace(/\$/g, "").replace(/,/g, "");
    const amount = Number(normalized);
    return Number.isFinite(amount) && amount > 0 ? Number(amount.toFixed(2)) : null;
};

const parseBoolean = (value: unknown, fallback: boolean) => {
    if (typeof value === "boolean") return value;
    if (typeof value !== "string") return fallback;
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "on", "yes"].includes(normalized)) return true;
    if (["0", "false", "off", "no"].includes(normalized)) return false;
    return fallback;
};

const cleanText = (value: unknown, max = 300) =>
    typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const caseId = typeof req.params.caseId === "string" ? req.params.caseId.trim() : "";
    if (!caseId) {
        return res.status(400).json({ success: false, error: "Missing caseId." });
    }

    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({ success: false, error: access.error });
    }
    if (!access.roles.isParticipant && !access.roles.isAdmin) {
        return res.status(403).json({
            success: false,
            error: "Only deal participants can request payment.",
        });
    }

    // Protected Deal cases: payment requests are stage-gated and can never
    // clobber a secured/disputed state or diverge from the locked agreement.
    if (isDealCase(access.caseRecord)) {
        const blockReason = dealActionBlockReason(access.caseRecord, "payments");
        if (blockReason) {
            return res.status(409).json({ success: false, error: blockReason });
        }
        if (access.caseRecord.fundedAt) {
            return res.status(409).json({
                success: false,
                error: "The payment for this deal is already secured.",
            });
        }
        const payment = String(access.caseRecord.paymentStatus ?? "")
            .trim()
            .toUpperCase();
        if (payment === "DISPUTED") {
            return res.status(409).json({
                success: false,
                error: "A dispute is open, payments are paused.",
            });
        }
    }

    const dealCase = isDealCase(access.caseRecord);
    const lockedBudgetUsd =
        dealCase &&
        typeof access.caseRecord.paymentAmountUsd === "number" &&
        access.caseRecord.paymentAmountUsd > 0
            ? Number(access.caseRecord.paymentAmountUsd.toFixed(2))
            : null;
    const baseAmountUsd = dealCase ? lockedBudgetUsd : parseUsd(req.body?.amountUsd);
    if (!baseAmountUsd) {
        return res.status(400).json({
            success: false,
            error: dealCase
                ? "This deal has no agreed USD budget to secure."
                : "Enter a valid USD amount.",
        });
    }

    const includePlatformFee = dealCase
        ? true
        : parseBoolean(req.body?.includePlatformFee, true);
    // Managed VinDevs Teams projects were quoted at the managed rate before the
    // buyer accepted, so they are charged at it. Read off the loaded record and
    // defaulted in memory, never filtered on (VinDB nullable-equality gotcha).
    const feePercent = resolveCaseFeePercent(access.caseRecord);
    const feeLabel = feeLabelForPercent(feePercent);
    const feeTitle = `${feeLabel.charAt(0).toUpperCase()}${feeLabel.slice(1)}`;
    const platformFeeUsd = includePlatformFee
        ? calculateFeeUsdAtPercent(baseAmountUsd, feePercent)
        : 0;
    const totalChargeUsd = includePlatformFee
        ? calculateTotalChargeUsdAtPercent(baseAmountUsd, feePercent)
        : baseAmountUsd;
    const description = cleanText(req.body?.description, 300);
    const caseUrl = `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/cases/${caseId}#payments`;

    // `fundedAt` above is only stamped once fulfillment runs, so it cannot
    // catch a case that Stripe has already charged but this deployment never
    // fulfilled. Ask Stripe before handing over another payable link.
    const stored = await inspectStoredCaseCheckout({
        storedReference: access.caseRecord.paymentReference,
        expectedTotalUsd: totalChargeUsd,
    });
    if (stored.outcome === "already_paid") {
        return res.status(409).json({
            success: false,
            error: "This deal has already been paid. The existing payment was reconciled, refresh the case to see the secured state.",
            sessionId: stored.sessionId,
            fulfillment: stored.fulfillment,
        });
    }
    if (stored.outcome === "reusable") {
        return res.json({
            success: true,
            reused: true,
            url: stored.url,
            sessionId: stored.sessionId,
            baseAmountUsd,
            platformFeeUsd,
            totalAmountUsd: totalChargeUsd,
            platformFeePercent: feePercent,
        });
    }

    let checkout: Awaited<ReturnType<typeof createStripeMiddlemanCheckoutSession>>;
    try {
        checkout = await createStripeMiddlemanCheckoutSession({
            userId: access.caseRecord.clientId,
            caseId,
            amountUsd: totalChargeUsd,
            baseAmountUsd,
            platformFeeUsd,
            description: description || `Protected payment for case ${caseId}`,
        });
    } catch (error) {
        console.error("Stripe checkout creation failed:", error);
        return res.status(502).json({
            success: false,
            error:
                error instanceof Error && error.message
                    ? `Stripe payment could not be created: ${error.message}`
                    : "Stripe payment could not be created. Check Stripe configuration.",
        });
    }

    const paymentCard = {
        provider: "Stripe",
        title: "Payment request",
        subject: description || "Protected contract payment",
        actionLabel: "Pay with Stripe",
        actionUrl: checkout.url,
        facts: [
            { label: "Client charge", value: formatUsd(totalChargeUsd) },
            { label: "Base amount", value: formatUsd(baseAmountUsd) },
            {
                label: feeTitle,
                value: includePlatformFee
                    ? `${formatUsd(platformFeeUsd)} (${feePercent}%)`
                    : "Not added",
            },
            { label: "Session", value: checkout.id },
        ],
    };

    const updatedCase = await Prisma.middlemanCase.update({
        where: { id: caseId },
        data: {
            paymentMethod: "Stripe",
            paymentStatus: "AWAITING_CLIENT_PAYMENT",
            paymentReference: checkout.id,
            // Deal cases keep the agreed BASE budget on the case; legacy cases
            // record the fee-inclusive client charge as before.
            paymentAmountUsd: dealCase ? baseAmountUsd : totalChargeUsd,
            status: access.caseRecord.status === "PENDING_MIDDLEMAN" ? "IN_REVIEW" : undefined,
        },
    });

    const authorRole = access.roles.isDeveloper
        ? "DEVELOPER"
        : access.roles.isClient
          ? "CLIENT"
          : "MIDDLEMAN";

    await Prisma.middlemanMessage.create({
        data: {
            caseId,
            authorId: session.user.id,
            authorRole,
            content: encodeMiddlemanMessageContent({ paymentCard }),
        },
    });

    await Promise.all([
        broadcastMiddlemanMessage({
            caseRecord: updatedCase,
            authorId: session.user.id,
            authorRole,
            content: [
                "Stripe protected payment requested.",
                `Client charge: ${formatUsd(totalChargeUsd)}`,
                `Base amount: ${formatUsd(baseAmountUsd)}`,
                includePlatformFee
                    ? `${feeTitle}: ${formatUsd(platformFeeUsd)} (${feePercent}%)`
                    : "Platform fee: not added",
                description ? `Description: ${description}` : null,
                `Pay: ${checkout.url}`,
            ]
                .filter(Boolean)
                .join("\n"),
        }),
        createUserNotification({
            userId: access.caseRecord.clientId,
            actorId: session.user.id,
            kind: "CASE_PAYMENT_REQUESTED",
            title: "Stripe payment requested",
            body: `A protected Stripe payment for ${formatUsd(totalChargeUsd)} was added to the deal.`,
            targetHref: caseUrl,
            metadata: {
                relatedEntityType: "case",
                relatedEntityId: caseId,
                stripeSessionId: checkout.id,
            },
            dm: true,
        }),
    ]);

    if (req.accepts("html") && !req.accepts("json")) {
        return res.redirect(caseUrl);
    }

    return res.json({
        success: true,
        checkoutUrl: checkout.url,
        stripeSessionId: checkout.id,
        amountUsd: totalChargeUsd,
        baseAmountUsd,
        platformFeeUsd,
        paymentCard,
        caseUrl,
    });
}
