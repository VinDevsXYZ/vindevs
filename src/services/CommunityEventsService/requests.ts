/**
 * The request queue.
 *
 * This is the load-bearing piece of the permission model. Without it, staff
 * either wait on a Discord message or get handed permissions they should not
 * have. Anything a tier cannot do directly becomes a row here, addressed to the
 * people who can.
 *
 * Seniors *review*: they annotate and endorse. Management *decides*: approval
 * is what actually performs the action.
 */

import { Prisma } from "@/utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import { createUserNotification } from "@/services/UserNotificationService";
import {
    assertCapability,
    assertCe,
    CeError,
    ceCanReview,
    isCeManagement,
    type CeAccess,
} from "./access";
import { writeCeAudit } from "./audit";
import {
    createEventDraft,
    publishEvent,
    requireEvent,
    setEventRoster,
    transitionEvent,
    updateEvent,
    type CeEventPatch,
} from "./events";

export type CeRequestKind =
    | "EVENT_REQUEST"
    | "CHANGE_REQUEST"
    | "HOST_CHANGE"
    | "PUBLISH_REQUEST"
    | "ARCHIVE_REQUEST"
    | "GIVEAWAY_APPROVAL";

export const CE_REQUEST_LABELS: Record<CeRequestKind, string> = {
    EVENT_REQUEST: "Event request",
    CHANGE_REQUEST: "Change request",
    HOST_CHANGE: "Host / co-host change",
    PUBLISH_REQUEST: "Publish request",
    ARCHIVE_REQUEST: "Archive request",
    GIVEAWAY_APPROVAL: "Giveaway approval",
};

const MAX_TITLE = 140;
const MAX_BODY = 6000;

const clean = (value: unknown, max: number) =>
    sanitizeUserText(String(value ?? "")).slice(0, max);

// --------------------------------------------------------------------------
// Reading
// --------------------------------------------------------------------------

export type CeRequestFilter = {
    status?: string[];
    kind?: CeRequestKind;
    requestedBy?: string;
    eventId?: string;
    limit?: number;
};

export const listRequests = async (filter: CeRequestFilter = {}) => {
    const where: Record<string, unknown> = {};
    if (filter.status?.length) where.status = { in: filter.status };
    if (filter.kind) where.kind = filter.kind;
    if (filter.requestedBy) where.requestedBy = filter.requestedBy;
    if (filter.eventId) where.eventId = filter.eventId;

    return Prisma.ceRequest.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        take: Math.min(Math.max(filter.limit ?? 100, 1), 300),
    });
};

export const getRequest = async (requestId: string) =>
    Prisma.ceRequest.findUnique({ where: { id: requestId } });

export const requireRequest = async (requestId: string) => {
    const request = await getRequest(requestId);
    assertCe(request, "Request not found.", 404, "CE_REQUEST_NOT_FOUND");
    return request!;
};

export const countOpenRequests = async () =>
    Prisma.ceRequest.count({ where: { status: { in: ["PENDING", "REVIEWED"] } } });

// --------------------------------------------------------------------------
// Raising a request
// --------------------------------------------------------------------------

const createRequest = async (
    access: CeAccess,
    input: {
        kind: CeRequestKind;
        title: string;
        body?: string;
        eventId?: string | null;
        giveawayId?: string | null;
        payload?: Record<string, unknown> | null;
    },
) => {
    const request = await Prisma.ceRequest.create({
        data: {
            kind: input.kind,
            title: clean(input.title, MAX_TITLE),
            body: clean(input.body ?? "", MAX_BODY),
            eventId: input.eventId ?? null,
            giveawayId: input.giveawayId ?? null,
            payloadJson: (input.payload ?? null) as never,
            requestedBy: access.userId,
        },
    });

    await writeCeAudit({
        actorId: access.userId,
        action: "request.created",
        entityType: "request",
        entityId: request.id,
        summary: `${CE_REQUEST_LABELS[input.kind]}: ${request.title}`,
        data: { kind: input.kind, eventId: input.eventId ?? null },
    });

    return request;
};

/**
 * Open to every tier, this is the front door of the whole system. The form
 * carries the concept, not a finished event: title, type, proposed dates,
 * description, rules and prizes.
 */
export const submitEventRequest = async (
    access: CeAccess,
    input: {
        title: string;
        type: "SUBMISSION" | "COMMUNITY";
        proposedStartAt?: string | null;
        proposedEndAt?: string | null;
        description: string;
        rules?: string;
        prizeDetail?: string;
        prizeKind?: string;
        prizeAmount?: number | null;
        budgetNote?: string;
    },
) => {
    assertCapability(access, "submit_event_request");
    assertCe(clean(input.title, MAX_TITLE).length >= 3, "Give the event a title.", 400);
    assertCe(
        clean(input.description, MAX_BODY).length >= 20,
        "Describe the event in at least a couple of sentences.",
        400,
    );

    return createRequest(access, {
        kind: "EVENT_REQUEST",
        title: input.title,
        body: input.description,
        payload: {
            type: input.type,
            proposedStartAt: input.proposedStartAt ?? null,
            proposedEndAt: input.proposedEndAt ?? null,
            rules: clean(input.rules ?? "", MAX_BODY),
            prizeDetail: clean(input.prizeDetail ?? "", 240),
            prizeKind: input.prizeKind ?? "VINYLS",
            prizeAmount: input.prizeAmount ?? null,
            budgetNote: clean(input.budgetNote ?? "", 500),
        },
    });
};

/** Raised from the event page when the host needs a locked field changed. */
export const submitChangeRequest = async (
    access: CeAccess,
    eventId: string,
    input: { summary: string; patch: CeEventPatch },
) => {
    const event = await requireEvent(eventId);
    assertCe(
        event.hostId === access.userId ||
            event.coHostIds.includes(access.userId) ||
            ceCanReview(access, "act_on_request_queue"),
        "Only the host or a co-host can raise a change request for this event.",
        403,
    );

    return createRequest(access, {
        kind: "CHANGE_REQUEST",
        title: `${event.title}: ${clean(input.summary, 100)}`,
        body: input.summary,
        eventId,
        payload: { patch: input.patch as Record<string, unknown> },
    });
};

export const submitHostChangeRequest = async (
    access: CeAccess,
    eventId: string,
    input: { hostId?: string | null; coHostIds?: string[]; reason: string },
) => {
    const event = await requireEvent(eventId);
    return createRequest(access, {
        kind: "HOST_CHANGE",
        title: `${event.title}: host / co-host change`,
        body: input.reason,
        eventId,
        payload: { hostId: input.hostId ?? null, coHostIds: input.coHostIds ?? [] },
    });
};

/** Seniors build the event, then ask management to put it in front of members. */
export const submitPublishRequest = async (
    access: CeAccess,
    eventId: string,
    input: { publishAt?: string | null; note?: string },
) => {
    const event = await requireEvent(eventId);
    assertCe(event.hostId, "Assign a host before requesting publication.", 409);
    assertCe(event.startAt, "Set a start time before requesting publication.", 409);

    return createRequest(access, {
        kind: "PUBLISH_REQUEST",
        title: `${event.title}: publish`,
        body: input.note ?? "",
        eventId,
        payload: { publishAt: input.publishAt ?? null },
    });
};

export const submitArchiveRequest = async (
    access: CeAccess,
    eventId: string,
    input: { note?: string },
) => {
    const event = await requireEvent(eventId);
    return createRequest(access, {
        kind: "ARCHIVE_REQUEST",
        title: `${event.title}: archive`,
        body: input.note ?? "",
        eventId,
    });
};

export const withdrawRequest = async (access: CeAccess, requestId: string) => {
    const request = await requireRequest(requestId);
    assertCe(
        request.requestedBy === access.userId,
        "Only the person who raised a request can withdraw it.",
        403,
    );
    assertCe(
        request.status === "PENDING" || request.status === "REVIEWED",
        "This request has already been decided.",
        409,
    );

    return Prisma.ceRequest.update({
        where: { id: requestId },
        data: { status: "WITHDRAWN" },
    });
};

// --------------------------------------------------------------------------
// Reviewing
// --------------------------------------------------------------------------

/**
 * A Senior's endorsement. It changes nothing about the world, it tells
 * management that someone who knows the team has looked at this, and it is
 * where issues get flagged before the decision.
 */
export const reviewRequest = async (
    access: CeAccess,
    requestId: string,
    input: { note: string; flagged?: boolean },
) => {
    assertCe(
        ceCanReview(access, "act_on_request_queue"),
        "Reviewing the request queue is a Senior action.",
        403,
        "CE_REVIEW_DENIED",
    );

    const request = await requireRequest(requestId);
    assertCe(
        request.status === "PENDING" || request.status === "REVIEWED",
        "This request has already been decided.",
        409,
    );

    const updated = await Prisma.ceRequest.update({
        where: { id: requestId },
        data: {
            status: input.flagged ? "CHANGES_REQUESTED" : "REVIEWED",
            reviewedBy: access.userId,
            reviewedAt: new Date(),
            reviewNote: clean(input.note, 2000),
        },
    });

    await writeCeAudit({
        actorId: access.userId,
        action: input.flagged ? "request.flagged" : "request.reviewed",
        entityType: "request",
        entityId: requestId,
        summary: `${input.flagged ? "Flagged" : "Reviewed"} ${CE_REQUEST_LABELS[request.kind as CeRequestKind]}`,
    });

    return updated;
};

// --------------------------------------------------------------------------
// Deciding
// --------------------------------------------------------------------------

const notifyRequester = async (
    request: { id: string; requestedBy: string; kind: string; title: string },
    approved: boolean,
    note: string,
) => {
    await createUserNotification({
        userId: request.requestedBy,
        kind: "CE_REQUEST_DECIDED",
        title: approved ? "Request approved" : "Request denied",
        body: `${request.title}${note ? `. ${note}` : ""}`,
        targetHref: "/staff/events/requests",
    }).catch(() => null);
};

/**
 * Approval is the action. Denying is cheap; approving performs the underlying
 * change with management's authority, which is why every branch below re-enters
 * the normal service call rather than writing to the event directly.
 */
export const decideRequest = async (
    access: CeAccess,
    requestId: string,
    input: { approve: boolean; note?: string },
) => {
    assertCapability(
        access,
        "act_on_request_queue",
        "Only CE Management can decide requests.",
    );

    const request = await requireRequest(requestId);
    assertCe(
        !["APPROVED", "DENIED", "WITHDRAWN"].includes(request.status),
        "This request has already been decided.",
        409,
    );

    if (request.kind === "GIVEAWAY_APPROVAL") {
        throw new CeError(
            "Giveaways are launched from the giveaway page, where the duration and entry rules are set.",
            409,
            "CE_DECIDE_ON_GIVEAWAY_PAGE",
        );
    }

    const note = clean(input.note ?? "", 2000);

    if (!input.approve) {
        const denied = await Prisma.ceRequest.update({
            where: { id: requestId },
            data: {
                status: "DENIED",
                decidedBy: access.userId,
                decidedAt: new Date(),
                decisionNote: note,
            },
        });
        await notifyRequester(request, false, note);
        await writeCeAudit({
            actorId: access.userId,
            action: "request.denied",
            entityType: "request",
            entityId: requestId,
            summary: `Denied ${CE_REQUEST_LABELS[request.kind as CeRequestKind]}: ${request.title}`,
        });
        return { request: denied, created: null };
    }

    const payload = (request.payloadJson ?? {}) as Record<string, unknown>;
    let createdEventId: string | null = null;

    switch (request.kind as CeRequestKind) {
        case "EVENT_REQUEST": {
            // Management converts the request into a real event. The requester
            // is seated as co-host; createEventDraft demotes them out of the
            // host seat automatically if they are not a Senior.
            const event = await createEventDraft(access, {
                title: request.title,
                type: (payload.type as "SUBMISSION" | "COMMUNITY") ?? "COMMUNITY",
                descriptionMarkdown: request.body,
                rulesMarkdown: String(payload.rules ?? ""),
                hostId: request.requestedBy,
                coHostIds: [request.requestedBy],
                startAt: payload.proposedStartAt ?? null,
                endAt: payload.proposedEndAt ?? null,
                prizeKind: (payload.prizeKind as never) ?? "VINYLS",
                prizeAmount: (payload.prizeAmount as number | null) ?? null,
                prizeDetail: (payload.prizeDetail as string) || null,
                sourceRequestId: request.id,
            });
            createdEventId = event.id;
            break;
        }
        case "CHANGE_REQUEST": {
            assertCe(request.eventId, "This request is not attached to an event.", 409);
            await updateEvent(access, request.eventId!, (payload.patch ?? {}) as CeEventPatch);
            break;
        }
        case "HOST_CHANGE": {
            assertCe(request.eventId, "This request is not attached to an event.", 409);
            await setEventRoster(access, request.eventId!, {
                hostId: (payload.hostId as string | null) ?? undefined,
                coHostIds: (payload.coHostIds as string[]) ?? undefined,
            });
            break;
        }
        case "PUBLISH_REQUEST": {
            assertCe(request.eventId, "This request is not attached to an event.", 409);
            await publishEvent(access, request.eventId!, {
                publishAt: payload.publishAt ?? null,
                immediate: !payload.publishAt,
            });
            break;
        }
        case "ARCHIVE_REQUEST": {
            assertCe(request.eventId, "This request is not attached to an event.", 409);
            await transitionEvent(access, request.eventId!, "ARCHIVED", {
                reason: "Archive request approved",
            });
            break;
        }
        default:
            break;
    }

    const approved = await Prisma.ceRequest.update({
        where: { id: requestId },
        data: {
            status: "APPROVED",
            decidedBy: access.userId,
            decidedAt: new Date(),
            decisionNote: note,
            ...(createdEventId ? { eventId: createdEventId } : {}),
        },
    });

    await notifyRequester(request, true, note);
    await writeCeAudit({
        actorId: access.userId,
        action: "request.approved",
        entityType: "request",
        entityId: requestId,
        summary: `Approved ${CE_REQUEST_LABELS[request.kind as CeRequestKind]}: ${request.title}`,
        data: { createdEventId },
    });

    return { request: approved, created: createdEventId };
};

/** Management override: force a decision on a request another tier is sitting on. */
export const overrideRequest = async (
    access: CeAccess,
    requestId: string,
    input: { note: string },
) => {
    assertCe(isCeManagement(access), "Only CE Management can override the queue.", 403);
    return decideRequest(access, requestId, { approve: true, note: input.note });
};
