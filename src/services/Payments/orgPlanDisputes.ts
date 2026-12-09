import type Stripe from "stripe";
import { Prisma } from "@/utils/prisma";
import { recordOrgActivity } from "@/services/OrgActivityService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { componentsV2Payload } from "@/utils/discordComponentsV2";
import { logWarn } from "@/utils/logger";

/**
 * Freeze an organization plan when its charge is disputed.
 *
 * An organization left on a paid tier funded by money that is on its way back to
 * the buyer is a real loss, and silently ignoring the dispute is how it happens.
 * The plan is moved to `expired`, features switch off at the next entitlement
 * read, but nothing is deleted: memberships, listings, documents and activity
 * are all retained, so a dispute resolved in the merchant's favour is a
 * one-field restore rather than a recovery job.
 *
 * The paying human is deliberately not punished here; only the plan is frozen.
 */
export const freezeOrgPlanForDispute = async (dispute: Stripe.Dispute) => {
    const paymentIntentId =
        typeof dispute.payment_intent === "string"
            ? dispute.payment_intent
            : (dispute.payment_intent?.id ?? null);
    const chargeId =
        typeof dispute.charge === "string" ? dispute.charge : (dispute.charge?.id ?? null);

    // PaymentTransaction stores the payment intent inside its metadata JSON, so
    // the org plan rows are scanned rather than queried by a JSON path (VinDB
    // has no JSON-path querying).
    const candidates = await Prisma.paymentTransaction.findMany({
        where: { type: "org_plan", status: "completed" },
        orderBy: { createdAt: "desc" },
        take: 500,
    });

    const match = candidates.find((row) => {
        const meta = (row.metadata ?? {}) as Record<string, unknown>;
        return (
            (paymentIntentId && meta.paymentIntentId === paymentIntentId) ||
            (chargeId && meta.chargeId === chargeId)
        );
    });

    if (!match?.orgId) {
        logWarn("Stripe dispute did not match an organization plan payment", {
            disputeId: dispute.id,
            paymentIntentId,
            chargeId,
        });
        return { matched: false as const };
    }

    const org = await Prisma.organization.findUnique({
        where: { id: match.orgId },
    });
    if (!org) return { matched: false as const };

    // Grandfathered organizations were never paid for, so a dispute cannot be
    // against their plan; leave them alone.
    if (org.planStatus === "grandfathered") return { matched: false as const };

    await Prisma.organization.update({
        where: { id: org.id },
        data: {
            tier: "workroom",
            planStatus: "expired",
            planGraceEndsAt: null,
            discoverable: false,
        },
    });

    void recordOrgActivity({
        orgId: org.id,
        actorId: match.userId,
        action: "plan.frozen",
        category: "settings",
        targetLabel: "Plan frozen after a payment dispute",
        metadata: { disputeId: dispute.id, reason: dispute.reason },
    });

    void sendStaffLog(
        "ops",
        componentsV2Payload({
            title: "Organization plan frozen after dispute",
            text: [
                `Organization: ${org.name} (${org.slug})`,
                `Dispute: ${dispute.id}`,
                `Reason: ${dispute.reason ?? "unknown"}`,
                `Payment: ${match.providerId}`,
                "The plan was moved back to the free tier. Nothing was deleted; restoring the term is a one-field change if the dispute is won.",
            ].join("\n"),
        }),
    ).catch(() => undefined);

    return { matched: true as const, orgId: org.id };
};
