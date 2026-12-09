import { Prisma } from "@utils/prisma";
import { resolveMiddlemanUserSummaries } from "@/services/MiddlemanService/messaging";
import { deriveDealPresentation } from "@/services/MiddlemanService/dealFlow";
import {
    deriveCaseTitle,
    resolveCaseMessagePreview,
} from "@/services/CaseService/preview";

export {
    deriveCaseTitle,
    resolveCaseMessagePreview,
} from "@/services/CaseService/preview";

export type CaseLifecycleStatus =
    | "Draft"
    | "Offer pending"
    | "Offer declined"
    | "Offer expired"
    | "Securing payment"
    | "Awaiting client signature"
    | "Awaiting developer signature"
    | "Contract active"
    | "Work in progress"
    | "Awaiting delivery"
    | "Awaiting client review"
    | "Revision requested"
    | "Protected release"
    | "Completed"
    | "Cancelled"
    | "Refunded"
    | "Disputed"
    | "Robux request pending admin review"
    | "Robux request approved"
    | "Robux request rejected";

type CaseRecord = NonNullable<
    Awaited<ReturnType<typeof Prisma.middlemanCase.findFirst>>
>;

export const CASE_TABS = [
    "Overview",
    "Contract",
    "Workspace",
    "Payments",
    "Delivery",
    "Resolution",
] as const;

export const MY_CASE_FILTERS = [
    "Active",
    "Waiting on me",
    "Offers",
    "Payments",
    "Completed",
    "Disputes",
] as const;

export const CASE_LIFECYCLE_STEPS = [
    "Offer created",
    "Contract drafted",
    "Both sides signed",
    "Work started",
    "Delivery uploaded",
    "Client review",
    "Completed / Released",
] as const;

const formatUsd = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value)
        ? `$${value.toLocaleString("en-US", {
              minimumFractionDigits: value % 1 === 0 ? 0 : 2,
              maximumFractionDigits: 2,
          })}`
        : "Not set";

const normalizePaymentStatus = (value: string | null | undefined) =>
    String(value ?? "PENDING")
        .trim()
        .toUpperCase();

export const deriveCaseStatus = (
    record: Pick<CaseRecord, "status" | "paymentStatus"> &
        Partial<
            Pick<
                CaseRecord,
                | "dealStage"
                | "clientId"
                | "developerId"
                | "offerSentById"
                | "fundedAt"
            >
        >
): CaseLifecycleStatus => {
    // Protected Deal cases derive from the deal stage machine (which itself
    // yields to terminal legacy writes like staff cancels/disputes).
    if (record.dealStage) {
        const presentation = deriveDealPresentation(record as never);
        if (presentation) {
            return presentation.statusLabel as CaseLifecycleStatus;
        }
    }
    const payment = normalizePaymentStatus(record.paymentStatus);
    if (payment === "DISPUTED") return "Disputed";
    if (payment === "ROBUX_REQUEST_PENDING_ADMIN_REVIEW") {
        return "Robux request pending admin review";
    }
    if (payment === "ROBUX_REQUEST_APPROVED") return "Robux request approved";
    if (payment === "ROBUX_REQUEST_REJECTED") return "Robux request rejected";
    if (record.status === "COMPLETED") return "Completed";
    if (record.status === "CANCELLED") return "Disputed";
    if (payment === "AWAITING_CLIENT_REVIEW") return "Awaiting client review";
    if (payment === "REVISION_REQUESTED") return "Revision requested";
    if (payment === "AWAITING_DELIVERY") return "Awaiting delivery";
    if (payment === "COMPLETED") return "Work in progress";
    if (record.status === "IN_REVIEW") return "Contract active";
    return "Draft";
};

export const deriveNextAction = (
    status: CaseLifecycleStatus,
    viewerId?: string | null,
    record?: Pick<CaseRecord, "clientId" | "developerId"> &
        Partial<Pick<CaseRecord, "offerSentById">>
) => {
    const viewerIsClient = viewerId && record?.clientId === viewerId;
    const viewerIsDeveloper = viewerId && record?.developerId === viewerId;
    switch (status) {
        case "Offer pending": {
            const viewerSentOffer =
                viewerId && record?.offerSentById === viewerId;
            return viewerSentOffer || (!viewerIsClient && !viewerIsDeveloper)
                ? "Awaiting response"
                : "Review offer";
        }
        case "Offer declined":
        case "Offer expired":
            return viewerIsClient ? "No action needed" : "Offer closed";
        case "Securing payment":
            return viewerIsClient ? "Review agreement" : "Awaiting client payment";
        case "Protected release":
            return viewerIsClient ? "Review release" : "Protected release";
        case "Cancelled":
        case "Refunded":
            return "No action needed";
        case "Draft":
        case "Awaiting client signature":
            return viewerIsClient
                ? "Review the agreement"
                : "Awaiting client review of the agreement";
        case "Awaiting developer signature":
            return viewerIsDeveloper
                ? "Review the agreement"
                : "Awaiting developer review of the agreement";
        case "Contract active":
        case "Work in progress":
            return viewerIsDeveloper ? "Submit delivery" : "Follow progress";
        case "Awaiting delivery":
            return viewerIsDeveloper ? "Submit delivery" : "Awaiting delivery";
        case "Awaiting client review":
            return viewerIsClient ? "Review delivery" : "Awaiting client review";
        case "Revision requested":
            return viewerIsDeveloper ? "Resolve revision" : "Revision requested";
        case "Completed":
            return "No action needed";
        case "Disputed":
            return "Review resolution";
        case "Robux request pending admin review":
            return "Pending admin review";
        case "Robux request approved":
            return "Mark granted";
        case "Robux request rejected":
            return "Review rejection";
        default:
            return "No action needed";
    }
};

export const deriveWaitingOn = (
    status: CaseLifecycleStatus,
    record: Pick<CaseRecord, "clientId" | "developerId"> &
        Partial<Pick<CaseRecord, "offerSentById">>
) => {
    if (status === "Offer pending") {
        return record.offerSentById === record.developerId
            ? record.clientId
            : record.developerId;
    }
    if (status === "Securing payment") return record.clientId;
    if (status === "Protected release") return "VinDevs protection";
    if (
        status === "Offer declined" ||
        status === "Offer expired" ||
        status === "Cancelled" ||
        status === "Refunded"
    ) {
        return "Closed";
    }
    if (status.includes("client")) return record.clientId;
    if (status.includes("developer")) return record.developerId;
    if (status.includes("admin") || status.includes("Robux request")) return "Admin";
    if (status === "Awaiting delivery" || status === "Revision requested") {
        return record.developerId;
    }
    if (status === "Awaiting client review") return record.clientId;
    return "Both parties";
};

export const listCasesForUser = async (userId: string) => {
    const records = await Prisma.middlemanCase.findMany({
        where: {
            OR: [
                { requesterId: userId },
                { clientId: userId },
                { developerId: userId },
                { assignedMiddlemanId: userId },
            ],
        },
        include: {
            messages: {
                orderBy: { createdAt: "desc" },
                take: 1,
            },
            files: {
                orderBy: { uploadedAt: "desc" },
                take: 3,
            },
        },
        orderBy: { updatedAt: "desc" },
        take: 60,
    });
    const userIds = records.flatMap((record) => [
        record.clientId,
        record.developerId,
        record.requesterId,
        record.assignedMiddlemanId ?? "",
    ]);
    const users = await resolveMiddlemanUserSummaries(userIds);
    const earliestMessagesByCase = new Map<
        string,
        Array<{ content: string | null }>
    >(
        await Promise.all(
            records.map(async (record) => {
                const earliest = await Prisma.middlemanMessage.findMany({
                    where: { caseId: record.id },
                    orderBy: { createdAt: "asc" },
                    take: 4,
                    select: { content: true },
                });
                return [record.id, earliest] as const;
            })
        )
    );
    return records.map((record) => {
        const status = deriveCaseStatus(record);
        return {
            ...record,
            caseStatus: status,
            nextAction: deriveNextAction(status, userId, record),
            waitingOn: deriveWaitingOn(status, record),
            dealValue: formatUsd(record.paymentAmountUsd),
            title:
                record.dealTitle?.trim() ||
                deriveCaseTitle(earliestMessagesByCase.get(record.id) ?? []) ||
                "Protected Roblox development case",
            lastMessagePreview: resolveCaseMessagePreview(
                record.messages[0]?.content
            ),
            client: users.get(record.clientId) ?? {
                username: `Client ${record.clientId.slice(0, 6)}`,
                avatarUrl: null,
            },
            developer: users.get(record.developerId) ?? {
                username: `Developer ${record.developerId.slice(0, 6)}`,
                avatarUrl: null,
            },
            observersCount: record.assignedMiddlemanId ? 1 : 0,
            lastActivityAt: record.messages[0]?.createdAt ?? record.updatedAt,
            unreadMessages: 0,
        };
    });
};

export const fetchCaseForUser = async (caseId: string, userId: string) => {
    const record = await Prisma.middlemanCase.findFirst({
        where: {
            id: caseId,
            OR: [
                { requesterId: userId },
                { clientId: userId },
                { developerId: userId },
                { assignedMiddlemanId: userId },
            ],
        },
        include: {
            // Newest 200, reversed below for display. Reading `asc, take: 200`
            // served the OLDEST 200, so any thread past 200 messages opened on
            // ancient history and never showed the most recent message.
            messages: { orderBy: { createdAt: "desc" }, take: 200 },
            files: { orderBy: { uploadedAt: "desc" }, take: 50 },
        },
    });
    if (!record) return null;
    // The Prisma read cache can return the same record to both thread surfaces.
    const messages = [...record.messages].reverse();
    const users = await resolveMiddlemanUserSummaries([
        record.clientId,
        record.developerId,
        record.requesterId,
        record.assignedMiddlemanId ?? "",
        ...messages.map((message) => message.authorId),
    ]);
    const status = deriveCaseStatus(record);
    return {
        ...record,
        messages,
        caseStatus: status,
        nextAction: deriveNextAction(status, userId, record),
        waitingOn: deriveWaitingOn(status, record),
        dealValue: formatUsd(record.paymentAmountUsd),
        client: users.get(record.clientId) ?? {
            username: `Client ${record.clientId.slice(0, 6)}`,
            avatarUrl: null,
        },
        developer: users.get(record.developerId) ?? {
            username: `Developer ${record.developerId.slice(0, 6)}`,
            avatarUrl: null,
        },
        requester: users.get(record.requesterId) ?? {
            username: `Requester ${record.requesterId.slice(0, 6)}`,
            avatarUrl: null,
        },
        assignedReviewer: record.assignedMiddlemanId
            ? users.get(record.assignedMiddlemanId) ?? null
            : null,
        messageAuthors: users,
    };
};
