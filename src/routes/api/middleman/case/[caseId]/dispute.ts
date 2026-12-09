import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@utils/prisma";
import { fetchDiscordMember } from "@/services/secondProfileService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { createTicket } from "@/services/TicketService";
import { TicketStatus, TicketType } from "@/../generated/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import Configuration from "@/Configuration";
import {
    MIDDLEMAN_HOLD_DAYS,
    feeLabelForPercent,
    formatUsd,
    resolveCaseFeePercent,
} from "@/services/MiddlemanService/policy";
import {
    broadcastMiddlemanMessage,
    resolveMiddlemanAuthorRole,
} from "@/services/MiddlemanService/messaging";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import {
    getDealStage,
    isDealCase,
    markDealDisputed,
} from "@/services/MiddlemanService/dealFlow";

const SCAM_QUEUE = "scam-investigation";

/** The VinDevs-protected scam categories a participant can dispute under. */
const DISPUTE_CATEGORIES: Record<string, string> = {
    obligations: "A, Failure to satisfy agreed obligations",
    unauthorized_assets: "B, Selling unauthorized assets",
    agreement_changes: "C, Changing the agreement without mutual approval",
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({
            success: false,
            error: "Missing caseId.",
        });
    }

    const reason =
        typeof req.body?.reason === "string"
            ? sanitizeUserText(req.body.reason).trim()
            : "";
    if (!reason || reason.length < 12) {
        return res.status(400).json({
            success: false,
            error: "Provide a dispute reason with at least 12 characters.",
        });
    }

    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
    });
    if (!caseRecord || isHiddenGuildId(caseRecord.guildId)) {
        return res.status(404).json({
            success: false,
            error: "Case not found.",
        });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const member = await fetchDiscordMember(session.user.id, caseRecord.guildId);
    const memberRoleIds = member
        ? member.roles.cache.map((role) => role.id)
        : [];
    const access = await resolveStaffAccessSnapshot(session.user.id, {
        guildId: caseRecord.guildId,
        memberRoleIds,
    });
    const hasScamAccess =
        hasDepartment(access, "scam_investigation") ||
        hasDepartment(access, "administration");
    const isAssignedMiddleman =
        caseRecord.assignedMiddlemanId === session.user.id;
    // Protected Deal participants can open disputes themselves, but only
    // while there is something to dispute (active work / review / protection).
    const isParticipant =
        caseRecord.clientId === session.user.id ||
        caseRecord.developerId === session.user.id;
    const dealStage = getDealStage(caseRecord);
    const participantMayDispute =
        isParticipant &&
        (dealStage === "WORKING" ||
            dealStage === "DELIVERY_REVIEW" ||
            dealStage === "PROTECTION");

    if (
        !isSuperuser &&
        !hasScamAccess &&
        !isAssignedMiddleman &&
        !participantMayDispute
    ) {
        return res.status(403).json({
            success: false,
            error: isParticipant
                ? "Disputes open once the deal is active. Before that, just cancel or decline the offer."
                : "You do not have permission to escalate this deal to a dispute.",
        });
    }

    const categoryKey =
        typeof req.body?.category === "string" &&
        DISPUTE_CATEGORIES[req.body.category]
            ? req.body.category
            : null;

    const existingTicket = await Prisma.ticket.findFirst({
        where: {
            assignedQueue: SCAM_QUEUE,
            status: { in: [TicketStatus.OPEN, TicketStatus.IN_REVIEW] },
            description: {
                contains: `Case ID: ${caseRecord.id}`,
            },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true },
    });
    if (existingTicket) {
        if (isDealCase(caseRecord) && !caseRecord.disputeTicketId) {
            // The FK was never stamped (pre-fix ticket), pause release now.
            await Prisma.middlemanCase.updateMany({
                where: {
                    id: caseRecord.id,
                    NOT: { paymentStatus: "RELEASED" },
                },
                data: { paymentStatus: "DISPUTED" },
            });
            await markDealDisputed(caseRecord, {
                ticketId: existingTicket.id,
                actorId: session.user.id,
                category: categoryKey,
            }).catch(() => null);
        }
        return res.json({
            success: true,
            ticketId: existingTicket.id,
            queue: SCAM_QUEUE,
            alreadyOpen: true,
        });
    }

    const subjectId =
        session.user.id === caseRecord.clientId
            ? caseRecord.developerId
            : caseRecord.clientId;

    if (isDealCase(caseRecord)) {
        const gate = await Prisma.middlemanCase.updateMany({
            where: {
                id: caseRecord.id,
                NOT: { paymentStatus: "RELEASED" },
            },
            data: { paymentStatus: "DISPUTED" },
        });
        if (!gate.count) {
            return res.status(409).json({
                success: false,
                error: "This deal's payment was already released, contact VinDevs support instead.",
            });
        }
    }

    const ticket = await createTicket({
        type: TicketType.FRAUD,
        title: `Protected deal dispute: ${caseRecord.id.slice(0, 8)}`,
        description: [
            `Case ID: ${caseRecord.id}`,
            `Guild ID: ${caseRecord.guildId}`,
            `Opened by: ${session.user.id}`,
            `Requester: ${caseRecord.requesterId}`,
            `Developer: ${caseRecord.developerId}`,
            `Client: ${caseRecord.clientId}`,
            `Assigned middleman: ${caseRecord.assignedMiddlemanId ?? "Unassigned"}`,
            `Payment method: ${caseRecord.paymentMethod ?? "Not set"}`,
            `Payment status: ${caseRecord.paymentStatus ?? "PENDING"}`,
            `Payment amount: ${formatUsd(caseRecord.paymentAmountUsd)}`,
            categoryKey
                ? `Protected category: ${DISPUTE_CATEGORIES[categoryKey]}`
                : null,
            isDealCase(caseRecord)
                ? `Deal stage at dispute: ${dealStage ?? "unknown"}`
                : null,
            isDealCase(caseRecord)
                ? `Agreement version under dispute: v${caseRecord.activeAgreementVersion ?? 1} (immutable record on the case)`
                : null,
            caseRecord.fundedAt
                ? `Funded at: ${new Date(caseRecord.fundedAt).toISOString()}`
                : null,
            // This ticket is the primary record dispute staff adjudicate from, so
            // it must state the rate THIS case actually carries: a managed case
            // described as 8% here leads staff to settle against the wrong total.
            `Policy: ${resolveCaseFeePercent(caseRecord)}% ${feeLabelForPercent(resolveCaseFeePercent(caseRecord))}, ${MIDDLEMAN_HOLD_DAYS}-day hold after delivery approval.`,
            `Reason: ${reason}`,
        ]
            .filter(Boolean)
            .join("\n"),
        createdById: session.user.id,
        subjectId,
        assignedQueue: SCAM_QUEUE,
        turnOwnerId: session.user.id,
    });

    const updatedCase = isDealCase(caseRecord)
        ? ((await Prisma.middlemanCase.findUnique({
              where: { id: caseRecord.id },
          })) ?? caseRecord)
        : await Prisma.middlemanCase.update({
              where: { id: caseRecord.id },
              data: {
                  paymentStatus: "DISPUTED",
                  ...(caseRecord.status === "PENDING_MIDDLEMAN"
                      ? { status: "IN_REVIEW" }
                      : {}),
              },
          });
    // Real FK linkage + frozen agreement reference + timeline entry; also
    // pauses the auto-release sweep (it skips disputeTicketId / DISPUTED).
    await markDealDisputed(caseRecord, {
        ticketId: ticket.id,
        actorId: session.user.id,
        category: categoryKey,
    }).catch((error) =>
        console.error("Failed to mark deal disputed:", error)
    );

    const authorRole = resolveMiddlemanAuthorRole(updatedCase, session.user.id);
    const ticketUrl = `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/staff/tickets/${ticket.id}`;
    const disputeMessage = [
        `Dispute opened by ${session.user.id}.`,
        `Ticket ID: ${ticket.id}`,
        `Queue: Scam Investigation (${SCAM_QUEUE})`,
        `Reason: ${reason}`,
        `Staff review link: ${ticketUrl}`,
    ].join("\n");

    await Prisma.middlemanMessage.create({
        data: {
            caseId: caseRecord.id,
            authorId: session.user.id,
            authorRole,
            content: disputeMessage,
        },
    });

    await broadcastMiddlemanMessage({
        caseRecord: updatedCase,
        authorId: session.user.id,
        authorRole,
        content: disputeMessage,
    });

    return res.json({
        success: true,
        ticketId: ticket.id,
        queue: SCAM_QUEUE,
        ticketUrl,
    });
}
