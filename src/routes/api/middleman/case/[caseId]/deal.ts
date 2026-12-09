import type { Request, Response } from "express";
import { Prisma } from "@utils/prisma";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import {
    acceptDealOffer,
    cancelDealOffer,
    cancelUnfundedDeal,
    resolveDealDispute,
    confirmAgreementVersion,
    DealFlowError,
    DEAL_RAIL,
    dealRailIndex,
    declineDealOffer,
    deriveDealPresentation,
    expireOfferIfDue,
    getDealStage,
    isDealCase,
    listAgreementVersions,
    listDealActivity,
    listDeliverables,
    markDealFunded,
    proposeAgreementVersion,
    releaseProtectedDeal,
    reviewDeliverable,
    submitDeliverable,
} from "@/services/MiddlemanService/dealFlow";
import { resolveMiddlemanUserSummaries } from "@/services/MiddlemanService/messaging";
import {
    calculateFeeUsdAtPercent,
    calculateTotalChargeUsdAtPercent,
    feeLabelForPercent,
    MIDDLEMAN_HOLD_DAYS,
    resolveCaseFeePercent,
} from "@/services/MiddlemanService/policy";
import { createStripeMiddlemanCheckoutSession } from "@/services/Payments/stripe";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import {
    isLocalTestModeEnabled,
    isLocalTestSessionToken,
} from "@/services/AuthService/localTestProfiles";

const serializeAgreement = (row: {
    id: string;
    version: number;
    summary: string;
    budgetUsd: number | null;
    budgetRobux: number | null;
    deadlineAt: Date | null;
    revisionPolicy: string | null;
    status: string;
    proposedById: string;
    clientConfirmedAt: Date | null;
    developerConfirmedAt: Date | null;
    activatedAt: Date | null;
    createdAt: Date;
}) => ({
    id: row.id,
    version: row.version,
    summary: row.summary,
    budgetUsd: row.budgetUsd,
    budgetRobux: row.budgetRobux,
    deadlineAt: row.deadlineAt ? row.deadlineAt.toISOString() : null,
    revisionPolicy: row.revisionPolicy,
    status: row.status,
    proposedById: row.proposedById,
    clientConfirmedAt: row.clientConfirmedAt
        ? row.clientConfirmedAt.toISOString()
        : null,
    developerConfirmedAt: row.developerConfirmedAt
        ? row.developerConfirmedAt.toISOString()
        : null,
    activatedAt: row.activatedAt ? row.activatedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
});

const buildDealState = async (
    caseRecord: NonNullable<
        Awaited<ReturnType<typeof Prisma.middlemanCase.findUnique>>
    >,
    viewerId: string
) => {
    const presentation = deriveDealPresentation(caseRecord);
    const [agreements, deliverables, activity, users] = await Promise.all([
        listAgreementVersions(caseRecord.id),
        listDeliverables(caseRecord.id),
        listDealActivity(caseRecord.id),
        resolveMiddlemanUserSummaries([
            caseRecord.clientId,
            caseRecord.developerId,
        ]),
    ]);
    const fileIds = Array.from(
        new Set(deliverables.flatMap((row) => row.fileIds ?? []))
    );
    const files = fileIds.length
        ? await Prisma.middlemanFile.findMany({
              where: { id: { in: fileIds } },
              take: 100,
          })
        : [];
    const fileMap = new Map(
        files
            .filter((file) => file.caseId === caseRecord.id)
            .map((file) => [
                file.id,
                {
                    id: file.id,
                    fileName: file.fileName,
                    fileType: file.fileType,
                    fileSize: file.fileSize,
                    url: file.storagePath.startsWith("/api/media/")
                        ? signMediaPath(file.storagePath, 60 * 60 * 24 * 7)
                        : file.storagePath,
                },
            ])
    );
    const viewerRole =
        caseRecord.clientId === viewerId
            ? "CLIENT"
            : caseRecord.developerId === viewerId
            ? "DEVELOPER"
            : "STAFF";
    return {
        caseId: caseRecord.id,
        stage: getDealStage(caseRecord),
        presentation,
        rail: DEAL_RAIL,
        railIndex: presentation
            ? presentation.railIndex
            : dealRailIndex("OFFER"),
        viewerRole,
        title: caseRecord.dealTitle,
        description: caseRecord.dealDescription,
        deadlineAt: caseRecord.dealDeadlineAt
            ? new Date(caseRecord.dealDeadlineAt).toISOString()
            : null,
        revisionPolicy: caseRecord.dealRevisionPolicy,
        offer: {
            sentById: caseRecord.offerSentById,
            sentAt: caseRecord.offerSentAt
                ? new Date(caseRecord.offerSentAt).toISOString()
                : null,
            expiresAt: caseRecord.offerExpiresAt
                ? new Date(caseRecord.offerExpiresAt).toISOString()
                : null,
            respondedAt: caseRecord.offerRespondedAt
                ? new Date(caseRecord.offerRespondedAt).toISOString()
                : null,
            response: caseRecord.offerResponse,
        },
        linkedPostId: caseRecord.linkedPostId,
        budgetUsd: caseRecord.paymentAmountUsd,
        funded: Boolean(caseRecord.fundedAt),
        fundedAt: caseRecord.fundedAt
            ? new Date(caseRecord.fundedAt).toISOString()
            : null,
        protectionEndsAt: caseRecord.protectionEndsAt
            ? new Date(caseRecord.protectionEndsAt).toISOString()
            : null,
        disputeTicketId: caseRecord.disputeTicketId,
        activeAgreementVersion: caseRecord.activeAgreementVersion,
        completedAt: caseRecord.completedAt
            ? new Date(caseRecord.completedAt).toISOString()
            : null,
        policy: {
            holdDays: MIDDLEMAN_HOLD_DAYS,
            // A managed VinDevs Teams case carries the managed rate it was
            // quoted at. Resolved in memory off the loaded record so a legacy
            // row written before the column existed still reports the
            // self-serve rate.
            platformFeePercent: resolveCaseFeePercent(caseRecord),
        },
        participants: {
            client: {
                id: caseRecord.clientId,
                username:
                    users.get(caseRecord.clientId)?.username ??
                    `Client ${caseRecord.clientId.slice(0, 6)}`,
                avatarUrl: users.get(caseRecord.clientId)?.avatarUrl ?? null,
            },
            developer: {
                id: caseRecord.developerId,
                username:
                    users.get(caseRecord.developerId)?.username ??
                    `Developer ${caseRecord.developerId.slice(0, 6)}`,
                avatarUrl: users.get(caseRecord.developerId)?.avatarUrl ?? null,
            },
        },
        agreements: agreements.map(serializeAgreement),
        deliverables: deliverables.map((row) => ({
            id: row.id,
            agreementVersion: row.agreementVersion,
            note: row.note,
            status: row.status,
            submittedById: row.submittedById,
            submittedAt: row.submittedAt.toISOString(),
            reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
            reviewNote: row.reviewNote,
            requestedChanges: row.requestedChanges ?? [],
            links: row.links ?? [],
            files: (row.fileIds ?? [])
                .map((id) => fileMap.get(id))
                .filter(Boolean),
        })),
        activity: activity.map((row) => ({
            id: row.id,
            kind: row.kind,
            title: row.title,
            actorId: row.actorId,
            actorRole: row.actorRole,
            createdAt: row.createdAt.toISOString(),
        })),
    };
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res
            .status(access.status)
            .json({ success: false, error: access.error });
    }
    let caseRecord = access.caseRecord;
    if (!isDealCase(caseRecord)) {
        return res.json({ success: true, deal: null });
    }
    // Lazy offer expiry so pollers see the truth without waiting for the sweep.
    if (await expireOfferIfDue(caseRecord)) {
        caseRecord =
            (await Prisma.middlemanCase.findUnique({ where: { id: caseId } })) ??
            caseRecord;
    }
    const deal = await buildDealState(caseRecord, session.user.id);
    return res.json({ success: true, deal });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    const caseId = req.params.caseId;
    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res
            .status(access.status)
            .json({ success: false, error: access.error });
    }
    const caseRecord = access.caseRecord;
    if (!isDealCase(caseRecord)) {
        return res.status(409).json({
            success: false,
            error: "This workspace does not use the Protected Deal flow.",
        });
    }
    if (!access.roles.isParticipant && !access.roles.isSuperuser) {
        return res.status(403).json({
            success: false,
            error: "Only deal participants can do that.",
        });
    }
    const action =
        typeof req.body?.action === "string"
            ? req.body.action.trim().toLowerCase()
            : "";
    const actorId = session.user.id;

    try {
        switch (action) {
            case "accept": {
                const result = await acceptDealOffer(caseRecord, actorId);
                return res.json({ success: true, ...result, refreshed: true });
            }
            case "decline": {
                await declineDealOffer(caseRecord, actorId);
                return res.json({ success: true, refreshed: true });
            }
            case "cancel": {
                if (getDealStage(caseRecord) === "AGREEMENT") {
                    await cancelUnfundedDeal(caseRecord, actorId);
                } else {
                    await cancelDealOffer(caseRecord, actorId);
                }
                return res.json({ success: true, refreshed: true });
            }
            case "resolve_dispute": {
                if (!access.roles.isAdmin && !access.roles.isSuperuser) {
                    throw new DealFlowError(
                        "Only VinDevs staff can resolve disputes.",
                        403
                    );
                }
                const outcome =
                    req.body?.outcome === "cancel" ? "cancel" : "resume";
                await resolveDealDispute(caseRecord, {
                    actorId,
                    outcome: outcome as "resume" | "cancel",
                });
                return res.json({ success: true, refreshed: true });
            }
            case "secure_payment": {
                if (caseRecord.clientId !== actorId) {
                    throw new DealFlowError(
                        "Only the client secures the payment.",
                        403
                    );
                }
                if (caseRecord.fundedAt) {
                    throw new DealFlowError(
                        "The payment is already secured.",
                        409
                    );
                }
                const stage = getDealStage(caseRecord);
                if (stage !== "AGREEMENT" && stage !== "WORKING") {
                    throw new DealFlowError(
                        "Payment can be secured once the offer is accepted.",
                        409
                    );
                }
                const baseUsd =
                    typeof caseRecord.paymentAmountUsd === "number" &&
                    caseRecord.paymentAmountUsd > 0
                        ? caseRecord.paymentAmountUsd
                        : null;
                if (!baseUsd) {
                    throw new DealFlowError(
                        "This deal has no USD budget to secure.",
                        409
                    );
                }
                // Local-test / tester-program sessions never touch live
                // billing (the tester agreement promises "no live billing"):
                // simulate the funding instead of creating a real checkout.
                if (
                    isLocalTestModeEnabled() &&
                    isLocalTestSessionToken(session.accessToken)
                ) {
                    await markDealFunded(caseRecord, baseUsd);
                    return res.json({
                        success: true,
                        simulated: true,
                        refreshed: true,
                    });
                }
                // This is the buyer's funding button, so it must charge the
                // rate the buyer was quoted: managed VinDevs Teams cases were
                // shown the managed total before they accepted. Resolved in
                // memory off the loaded record (a legacy row without the
                // column yields the self-serve rate).
                const feePercent = resolveCaseFeePercent(caseRecord);
                const checkout = await createStripeMiddlemanCheckoutSession({
                    userId: actorId,
                    caseId: caseRecord.id,
                    amountUsd: calculateTotalChargeUsdAtPercent(
                        baseUsd,
                        feePercent
                    ),
                    baseAmountUsd: baseUsd,
                    platformFeeUsd: calculateFeeUsdAtPercent(
                        baseUsd,
                        feePercent
                    ),
                    description:
                        caseRecord.dealTitle ??
                        `Protected deal payment (includes ${feePercent}% ${feeLabelForPercent(feePercent)})`,
                });
                return res.json({
                    success: true,
                    checkoutUrl: checkout.url,
                });
            }
            case "propose_agreement": {
                const result = await proposeAgreementVersion(
                    caseRecord,
                    actorId,
                    {
                        summary:
                            typeof req.body?.summary === "string"
                                ? req.body.summary
                                : "",
                        budgetUsd:
                            typeof req.body?.budgetUsd === "number"
                                ? req.body.budgetUsd
                                : null,
                        deadlineAt:
                            typeof req.body?.deadlineAt === "string" &&
                            req.body.deadlineAt
                                ? new Date(req.body.deadlineAt)
                                : null,
                        revisionPolicy:
                            typeof req.body?.revisionPolicy === "string"
                                ? req.body.revisionPolicy
                                : null,
                    }
                );
                return res.json({ success: true, ...result, refreshed: true });
            }
            case "confirm_agreement": {
                const version = Number(req.body?.version);
                if (!Number.isInteger(version) || version < 1) {
                    throw new DealFlowError("Missing agreement version.");
                }
                const result = await confirmAgreementVersion(
                    caseRecord,
                    actorId,
                    version
                );
                return res.json({ success: true, ...result, refreshed: true });
            }
            case "submit_deliverable": {
                const deliverable = await submitDeliverable(caseRecord, actorId, {
                    note:
                        typeof req.body?.note === "string"
                            ? req.body.note
                            : null,
                    fileIds: Array.isArray(req.body?.fileIds)
                        ? req.body.fileIds
                        : [],
                    links: Array.isArray(req.body?.links) ? req.body.links : [],
                });
                return res.json({
                    success: true,
                    deliverableId: deliverable.id,
                    refreshed: true,
                });
            }
            case "review_deliverable": {
                const outcome =
                    req.body?.outcome === "approve"
                        ? ("approve" as const)
                        : req.body?.outcome === "request_changes"
                        ? ("request_changes" as const)
                        : null;
                if (!outcome) {
                    throw new DealFlowError("Choose approve or request changes.");
                }
                const result = await reviewDeliverable(caseRecord, actorId, {
                    deliverableId:
                        typeof req.body?.deliverableId === "string"
                            ? req.body.deliverableId
                            : "",
                    outcome,
                    note:
                        typeof req.body?.note === "string"
                            ? req.body.note
                            : null,
                    requestedChanges: Array.isArray(req.body?.requestedChanges)
                        ? req.body.requestedChanges
                        : [],
                });
                return res.json({ success: true, ...result, refreshed: true });
            }
            case "release_now": {
                if (caseRecord.clientId !== actorId) {
                    throw new DealFlowError(
                        "Only the client can release early.",
                        403
                    );
                }
                if (getDealStage(caseRecord) !== "PROTECTION") {
                    throw new DealFlowError(
                        "Release becomes available after you approve the delivery.",
                        409
                    );
                }
                const result = await releaseProtectedDeal(caseRecord.id, {
                    actorId,
                    source: "client",
                });
                return res.json({
                    success: true,
                    developerCreditUsd: result.developerCreditUsd,
                    refreshed: true,
                });
            }
            default:
                return res
                    .status(400)
                    .json({ success: false, error: "Unknown action." });
        }
    } catch (error) {
        if (error instanceof DealFlowError) {
            return res
                .status(error.status)
                .json({ success: false, error: error.message });
        }
        console.error(`Deal action "${action}" failed for ${caseId}:`, error);
        return res.status(500).json({
            success: false,
            error: "Something went wrong on our side and the deal was not updated. Try again, or reply to your VinDevs contact.",
        });
    }
}
