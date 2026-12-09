/**
 * Event lifecycle.
 *
 * An event is built in the open as a draft, published or scheduled by
 * management, and then driven by its trigger timeline rather than by anyone
 * clicking buttons at the right minute. Every mutation here checks the CE
 * matrix first, so a tier that lacks a capability never reaches the write.
 */

import { Prisma } from "@/utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import {
    assertCapability,
    assertCe,
    CeError,
    ceCan,
    isCeSeniorOrAbove,
    resolveCeAccess,
    type CeAccess,
} from "./access";
import {
    canTransition,
    CE_ACTIVE_STATES,
    CE_HOST_MINIMUM_TIER,
    CE_MONTHLY_EVENT_LIMIT,
    CE_PUBLIC_STATES,
    tierAtLeast,
    type CePrizeKind,
    type CeState,
} from "./definitions";
import { writeCeAudit } from "./audit";
import { rebuildEventTriggers } from "./triggers";

// --------------------------------------------------------------------------
// Shaping input
// --------------------------------------------------------------------------

const MAX_TITLE = 120;
const MAX_SUMMARY = 240;
const MAX_MARKDOWN = 20000;

export const slugifyEventTitle = (title: string) =>
    title
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60) || "event";

const uniqueSlug = async (title: string) => {
    const base = slugifyEventTitle(title);
    for (let attempt = 0; attempt < 40; attempt += 1) {
        const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
        const clash = await Prisma.ceEvent.findUnique({
            where: { slug: candidate },
            select: { id: true },
        });
        if (!clash) return candidate;
    }
    // 40 events sharing a title is not a real scenario; the timestamp suffix is
    // here so the write can never fail on a slug collision.
    return `${base}-${Date.now().toString(36)}`;
};

const text = (value: unknown, max: number) =>
    sanitizeUserText(String(value ?? "")).slice(0, max);

const optionalDate = (value: unknown): Date | null => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(String(value));
    return Number.isFinite(date.getTime()) ? date : null;
};

export const cycleMonthOf = (date: Date | null | undefined) => {
    if (!date) return null;
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};

// --------------------------------------------------------------------------
// Reading
// --------------------------------------------------------------------------

export type CeEventRecord = Awaited<ReturnType<typeof getEventById>>;

export const getEventById = async (eventId: string) =>
    Prisma.ceEvent.findUnique({ where: { id: eventId } });

export const getEventBySlug = async (slug: string) =>
    Prisma.ceEvent.findUnique({ where: { slug } });

export const requireEvent = async (eventId: string) => {
    const event = await getEventById(eventId);
    assertCe(event, "Event not found.", 404, "CE_EVENT_NOT_FOUND");
    return event!;
};

export type CeEventListFilter = {
    states?: CeState[];
    cycleMonth?: string;
    hostId?: string;
    /** Restricts to what a signed-out or non-staff visitor may see. */
    publicOnly?: boolean;
    limit?: number;
};

export const listEvents = async (filter: CeEventListFilter = {}) => {
    const where: Record<string, unknown> = {};

    if (filter.publicOnly) {
        where.visibility = "PUBLIC";
        where.state = { in: filter.states ?? CE_PUBLIC_STATES };
    } else if (filter.states?.length) {
        where.state = { in: filter.states };
    }

    if (filter.cycleMonth) where.cycleMonth = filter.cycleMonth;
    if (filter.hostId) where.hostId = filter.hostId;

    return Prisma.ceEvent.findMany({
        where,
        orderBy: [{ startAt: "asc" }, { createdAt: "desc" }],
        take: Math.min(Math.max(filter.limit ?? 60, 1), 200),
    });
};

/** Events the signed-in staff member personally runs. */
export const listEventsForStaff = async (userId: string) => {
    const events = await Prisma.ceEvent.findMany({
        where: { state: { notIn: ["ARCHIVED", "CANCELLED"] } },
        orderBy: [{ startAt: "asc" }, { createdAt: "desc" }],
        take: 200,
    });
    return events.filter(
        (event) =>
            event.hostId === userId ||
            event.coHostIds.includes(userId) ||
            event.createdBy === userId,
    );
};

// --------------------------------------------------------------------------
// Edit rights
// --------------------------------------------------------------------------

/**
 * "Edit event (as host/co-host)" is a Yes for every tier, but only for the
 * people actually running that event. A base staffer is not entitled to edit an
 * event they have nothing to do with, so the matrix answer is combined with the
 * roster here.
 */
export const canEditEvent = (
    access: CeAccess,
    event: { hostId: string | null; coHostIds: string[]; createdBy: string; state: string },
) => {
    if (!access.isCeStaff) return false;
    if (event.state === "ARCHIVED") return false;
    if (isCeSeniorOrAbove(access)) return true;
    return (
        event.hostId === access.userId ||
        event.coHostIds.includes(access.userId) ||
        event.createdBy === access.userId
    );
};

export const assertCanEditEvent = (
    access: CeAccess,
    event: { hostId: string | null; coHostIds: string[]; createdBy: string; state: string },
) => {
    if (canEditEvent(access, event)) return;
    throw new CeError(
        event.state === "ARCHIVED"
            ? "Archived events are a permanent record and cannot be edited."
            : "Only the host, co-hosts and CE Seniors can edit this event.",
        403,
        "CE_EVENT_EDIT_DENIED",
    );
};

// --------------------------------------------------------------------------
// Creating
// --------------------------------------------------------------------------

export type CeEventDraftInput = {
    title: string;
    type: "SUBMISSION" | "COMMUNITY";
    visibility?: "PUBLIC" | "STAFF_ONLY";
    summary?: string;
    descriptionMarkdown?: string;
    rulesMarkdown?: string;
    hostId?: string | null;
    coHostIds?: string[];
    scriptWriterId?: string | null;
    startAt?: unknown;
    endAt?: unknown;
    prizeKind?: CePrizeKind;
    prizeAmount?: number | null;
    prizeDetail?: string | null;
    winnersCount?: number;
    discordChannelId?: string | null;
    sourceRequestId?: string | null;
};

const assertMonthlyBudget = async (startAt: Date | null) => {
    const cycleMonth = cycleMonthOf(startAt);
    if (!cycleMonth) return;
    const existing = await Prisma.ceEvent.count({
        where: { cycleMonth, state: { notIn: ["CANCELLED"] } },
    });
    if (existing >= CE_MONTHLY_EVENT_LIMIT) {
        throw new CeError(
            `The budget covers at most ${CE_MONTHLY_EVENT_LIMIT} events per month and ${cycleMonth} already has ${existing}.`,
            409,
            "CE_MONTHLY_LIMIT",
        );
    }
};

/**
 * The host must be a Senior. When a base staffer's request becomes an event
 * they are seated as a co-host instead of being promoted by accident, the
 * guidebook is explicit about this and it is the single easiest rule to break
 * by hand.
 */
const resolveRoster = async (input: {
    hostId?: string | null;
    coHostIds?: string[];
    fallbackHostId?: string | null;
}) => {
    const coHostIds = new Set(
        (input.coHostIds ?? []).map((id) => id.trim()).filter(Boolean),
    );
    let hostId = input.hostId?.trim() || null;

    if (hostId) {
        const hostAccess = await resolveCeAccess(hostId);
        if (!hostAccess.isCeStaff || !tierAtLeast(hostAccess.tier, CE_HOST_MINIMUM_TIER)) {
            // Not an error: this is the demotion-to-co-host the guidebook asks
            // for, and it is reported back so the caller can say so.
            coHostIds.add(hostId);
            hostId = input.fallbackHostId?.trim() || null;
        }
    }

    if (hostId) coHostIds.delete(hostId);

    return { hostId, coHostIds: Array.from(coHostIds).slice(0, 12) };
};

export const createEventDraft = async (
    access: CeAccess,
    input: CeEventDraftInput,
) => {
    assertCapability(access, "create_event_draft");

    const title = text(input.title, MAX_TITLE);
    assertCe(title.length >= 3, "Give the event a title.", 400, "CE_TITLE_REQUIRED");

    const startAt = optionalDate(input.startAt);
    await assertMonthlyBudget(startAt);

    const roster = await resolveRoster({
        hostId: input.hostId ?? access.userId,
        coHostIds: input.coHostIds,
        fallbackHostId: isCeSeniorOrAbove(access) ? access.userId : null,
    });

    const event = await Prisma.ceEvent.create({
        data: {
            slug: await uniqueSlug(title),
            title,
            summary: input.summary ? text(input.summary, MAX_SUMMARY) : null,
            type: input.type,
            visibility: input.visibility ?? "PUBLIC",
            state: "DRAFT",
            descriptionMarkdown: text(input.descriptionMarkdown ?? "", MAX_MARKDOWN),
            rulesMarkdown: text(input.rulesMarkdown ?? "", MAX_MARKDOWN),
            hostId: roster.hostId,
            coHostIds: roster.coHostIds,
            scriptWriterId: input.scriptWriterId?.trim() || null,
            cycleMonth: cycleMonthOf(startAt),
            startAt,
            endAt: optionalDate(input.endAt),
            prizeKind: input.prizeKind ?? "VINYLS",
            prizeAmount:
                typeof input.prizeAmount === "number" && input.prizeAmount > 0
                    ? Math.trunc(input.prizeAmount)
                    : null,
            prizeDetail: input.prizeDetail ? text(input.prizeDetail, MAX_SUMMARY) : null,
            winnersCount: Math.min(Math.max(input.winnersCount ?? 3, 1), 50),
            discordChannelId: input.discordChannelId?.trim() || null,
            sourceRequestId: input.sourceRequestId ?? null,
            createdBy: access.userId,
        },
    });

    // Built immediately so the builder opens with a timeline to edit rather than
    // an empty panel that only appears after the first date is re-saved.
    await rebuildEventTriggers(event);

    await writeCeAudit({
        actorId: access.userId,
        action: "event.draft_created",
        entityType: "event",
        entityId: event.id,
        summary: `Created draft "${event.title}"`,
        data: { type: event.type, hostId: event.hostId },
    });

    return event;
};

// --------------------------------------------------------------------------
// Editing
// --------------------------------------------------------------------------

export type CeEventPatch = Partial<{
    title: string;
    summary: string;
    descriptionMarkdown: string;
    rulesMarkdown: string;
    visibility: "PUBLIC" | "STAFF_ONLY";
    startAt: unknown;
    endAt: unknown;
    submissionsOpenAt: unknown;
    submissionsCloseAt: unknown;
    votingOpenAt: unknown;
    votingCloseAt: unknown;
    publishAt: unknown;
    preRegistrationEnabled: boolean;
    participationOpen: boolean;
    prizeKind: CePrizeKind;
    prizeAmount: number | null;
    prizeDetail: string | null;
    winnersCount: number;
    judgePanelOnly: boolean;
    shortlistSize: number;
    staffVotesPerUser: number;
    publicVotesPerUser: number;
    discordChannelId: string | null;
    bannerUrl: string | null;
    submissionFormJson: unknown;
    scriptWriterId: string | null;
}>;

/**
 * Timing and prize edits stop being free once an event is live: members have
 * already planned around the published schedule, so those changes travel
 * through the request queue instead of landing silently.
 */
const LOCKED_ONCE_LIVE: (keyof CeEventPatch)[] = [
    "startAt",
    "endAt",
    "submissionsOpenAt",
    "submissionsCloseAt",
    "votingOpenAt",
    "votingCloseAt",
    "prizeKind",
    "prizeAmount",
    "winnersCount",
];

export const updateEvent = async (
    access: CeAccess,
    eventId: string,
    patch: CeEventPatch,
) => {
    const event = await requireEvent(eventId);
    assertCanEditEvent(access, event);

    const isLive = CE_ACTIVE_STATES.includes(event.state as CeState) && event.state !== "SCHEDULED";
    if (isLive && !ceCan(access, "publish_event")) {
        const locked = LOCKED_ONCE_LIVE.filter((key) => patch[key] !== undefined);
        if (locked.length) {
            throw new CeError(
                "The schedule and prize block are locked once an event is live. Submit a change request instead.",
                409,
                "CE_CHANGE_REQUEST_REQUIRED",
            );
        }
    }

    const data: Record<string, unknown> = {};

    if (patch.title !== undefined) data.title = text(patch.title, MAX_TITLE);
    if (patch.summary !== undefined) data.summary = text(patch.summary, MAX_SUMMARY);
    if (patch.descriptionMarkdown !== undefined) {
        data.descriptionMarkdown = text(patch.descriptionMarkdown, MAX_MARKDOWN);
    }
    if (patch.rulesMarkdown !== undefined) {
        data.rulesMarkdown = text(patch.rulesMarkdown, MAX_MARKDOWN);
    }
    if (patch.visibility !== undefined) data.visibility = patch.visibility;

    for (const key of [
        "startAt",
        "endAt",
        "submissionsOpenAt",
        "submissionsCloseAt",
        "votingOpenAt",
        "votingCloseAt",
        "publishAt",
    ] as const) {
        if (patch[key] !== undefined) data[key] = optionalDate(patch[key]);
    }
    if (data.startAt !== undefined) {
        data.cycleMonth = cycleMonthOf(data.startAt as Date | null);
    }

    if (patch.preRegistrationEnabled !== undefined) {
        data.preRegistrationEnabled = Boolean(patch.preRegistrationEnabled);
    }
    if (patch.participationOpen !== undefined) {
        data.participationOpen = Boolean(patch.participationOpen);
    }
    if (patch.prizeKind !== undefined) data.prizeKind = patch.prizeKind;
    if (patch.prizeAmount !== undefined) {
        data.prizeAmount =
            typeof patch.prizeAmount === "number" && patch.prizeAmount > 0
                ? Math.trunc(patch.prizeAmount)
                : null;
    }
    if (patch.prizeDetail !== undefined) {
        data.prizeDetail = patch.prizeDetail ? text(patch.prizeDetail, MAX_SUMMARY) : null;
    }
    if (patch.winnersCount !== undefined) {
        data.winnersCount = Math.min(Math.max(Math.trunc(patch.winnersCount), 1), 50);
    }
    if (patch.judgePanelOnly !== undefined) {
        data.judgePanelOnly = Boolean(patch.judgePanelOnly);
    }
    if (patch.shortlistSize !== undefined) {
        data.shortlistSize = Math.min(Math.max(Math.trunc(patch.shortlistSize), 1), 100);
    }
    if (patch.staffVotesPerUser !== undefined) {
        data.staffVotesPerUser = Math.min(Math.max(Math.trunc(patch.staffVotesPerUser), 1), 20);
    }
    if (patch.publicVotesPerUser !== undefined) {
        data.publicVotesPerUser = Math.min(Math.max(Math.trunc(patch.publicVotesPerUser), 1), 20);
    }
    if (patch.discordChannelId !== undefined) {
        data.discordChannelId = patch.discordChannelId?.toString().trim() || null;
    }
    if (patch.bannerUrl !== undefined) {
        data.bannerUrl = patch.bannerUrl?.toString().trim() || null;
    }
    if (patch.scriptWriterId !== undefined) {
        data.scriptWriterId = patch.scriptWriterId?.toString().trim() || null;
    }
    if (patch.submissionFormJson !== undefined) {
        data.submissionFormJson = patch.submissionFormJson as never;
    }

    if (!Object.keys(data).length) return event;

    const updated = await Prisma.ceEvent.update({ where: { id: eventId }, data });

    // Any timing edit invalidates the trigger timeline, so it is rebuilt rather
    // than left pointing at times that no longer exist.
    const timingTouched = [
        "publishAt",
        "startAt",
        "submissionsOpenAt",
        "submissionsCloseAt",
        "votingOpenAt",
        "votingCloseAt",
        "endAt",
    ].some((key) => key in data);
    if (timingTouched) await rebuildEventTriggers(updated);

    await writeCeAudit({
        actorId: access.userId,
        action: "event.updated",
        entityType: "event",
        entityId: eventId,
        summary: `Edited ${Object.keys(data).length} field(s) on "${updated.title}"`,
        data: { fields: Object.keys(data) },
    });

    return updated;
};

// --------------------------------------------------------------------------
// Roster
// --------------------------------------------------------------------------

export const setEventRoster = async (
    access: CeAccess,
    eventId: string,
    input: { hostId?: string | null; coHostIds?: string[]; scriptWriterId?: string | null },
) => {
    assertCapability(
        access,
        "change_hosts",
        "Only CE Seniors and Management can change hosts directly. Submit a host change request instead.",
    );

    const event = await requireEvent(eventId);

    // Roles are fixed once the event is underway; reopening them is a
    // management decision, not a senior one.
    if (CE_ACTIVE_STATES.includes(event.state as CeState) && event.state !== "SCHEDULED") {
        assertCe(
            ceCan(access, "publish_event"),
            "Host and co-host changes need management approval once an event is underway.",
            403,
            "CE_ROSTER_LOCKED",
        );
    }

    const roster = await resolveRoster({
        hostId: input.hostId ?? event.hostId,
        coHostIds: input.coHostIds ?? event.coHostIds,
        fallbackHostId: event.hostId,
    });

    const demotedRequestedHost =
        Boolean(input.hostId) && roster.hostId !== input.hostId?.trim();

    const updated = await Prisma.ceEvent.update({
        where: { id: eventId },
        data: {
            hostId: roster.hostId,
            coHostIds: roster.coHostIds,
            ...(input.scriptWriterId !== undefined
                ? { scriptWriterId: input.scriptWriterId?.trim() || null }
                : {}),
        },
    });

    await writeCeAudit({
        actorId: access.userId,
        action: "event.roster_changed",
        entityType: "event",
        entityId: eventId,
        summary: `Set host ${roster.hostId ?? "none"} and ${roster.coHostIds.length} co-host(s)`,
        data: { hostId: roster.hostId, coHostIds: roster.coHostIds, demotedRequestedHost },
    });

    return { event: updated, demotedRequestedHost };
};

// --------------------------------------------------------------------------
// Publishing and state
// --------------------------------------------------------------------------

export const publishEvent = async (
    access: CeAccess,
    eventId: string,
    input: { publishAt?: unknown; immediate?: boolean } = {},
) => {
    assertCapability(
        access,
        "publish_event",
        "Publishing is a management action. Seniors submit a publish request instead.",
    );

    const event = await requireEvent(eventId);
    assertCe(
        event.state === "DRAFT" || event.state === "SCHEDULED",
        "Only a draft or scheduled event can be published.",
        409,
        "CE_STATE_INVALID",
    );
    assertCe(event.hostId, "Assign a Senior host before publishing.", 409, "CE_HOST_REQUIRED");
    assertCe(event.startAt, "Set a start time before publishing.", 409, "CE_START_REQUIRED");

    const publishAt = input.immediate ? new Date() : optionalDate(input.publishAt) ?? new Date();

    const updated = await Prisma.ceEvent.update({
        where: { id: eventId },
        data: { publishAt, state: "SCHEDULED" },
    });

    await rebuildEventTriggers(updated);

    await writeCeAudit({
        actorId: access.userId,
        action: "event.published",
        entityType: "event",
        entityId: eventId,
        summary: `${input.immediate ? "Published" : "Scheduled"} "${updated.title}"`,
        data: { publishAt: publishAt.toISOString() },
    });

    return updated;
};

/**
 * Manual state moves for the host running the room. The timeline normally does
 * this on its own; this is the override for when a live event runs long.
 */
export const transitionEvent = async (
    access: CeAccess,
    eventId: string,
    nextState: CeState,
    options: { reason?: string } = {},
) => {
    const event = await requireEvent(eventId);

    if (nextState === "ARCHIVED") {
        assertCapability(
            access,
            "archive_event",
            "Archiving an event is a Senior action.",
        );
    } else {
        assertCanEditEvent(access, event);
    }

    assertCe(
        canTransition(event.state as CeState, nextState),
        `An event cannot move from ${event.state} to ${nextState}.`,
        409,
        "CE_TRANSITION_INVALID",
    );

    const data: Record<string, unknown> = { state: nextState };
    if (nextState === "ARCHIVED") data.archivedAt = new Date();
    if (nextState === "ENDED" && !event.resultsRevealedAt) {
        data.resultsRevealedAt = new Date();
    }

    const updated = await Prisma.ceEvent.update({ where: { id: eventId }, data });

    await writeCeAudit({
        actorId: access.userId,
        action: "event.state_changed",
        entityType: "event",
        entityId: eventId,
        summary: `${event.state} → ${nextState}${options.reason ? `: ${options.reason}` : ""}`,
        data: { from: event.state, to: nextState },
    });

    return updated;
};

export const publishRecap = async (
    access: CeAccess,
    eventId: string,
    recapMarkdown: string,
) => {
    const event = await requireEvent(eventId);
    assertCe(
        isCeSeniorOrAbove(access) || event.hostId === access.userId,
        "Recaps are written by the host or a CE Senior.",
        403,
        "CE_RECAP_DENIED",
    );

    const updated = await Prisma.ceEvent.update({
        where: { id: eventId },
        data: {
            recapMarkdown: text(recapMarkdown, MAX_MARKDOWN),
            recapPublishedAt: new Date(),
        },
    });

    await writeCeAudit({
        actorId: access.userId,
        action: "event.recap_published",
        entityType: "event",
        entityId: eventId,
        summary: `Published the recap for "${updated.title}"`,
    });

    return updated;
};

// --------------------------------------------------------------------------
// Participation
// --------------------------------------------------------------------------

/**
 * Pre-registration and participation are the same row at different stages, so a
 * member who registered interest and then joined is counted once.
 *
 * `notifyDiscord` is a separate, explicitly-ticked opt-in: joining an event is
 * not consent to be direct-messaged about it.
 */
export const joinEvent = async (
    userId: string,
    eventId: string,
    input: { kind: "PRE_REGISTERED" | "PARTICIPANT"; notifyDiscord?: boolean },
) => {
    const event = await requireEvent(eventId);

    if (input.kind === "PRE_REGISTERED") {
        assertCe(
            event.preRegistrationEnabled,
            "Pre-registration is not open for this event.",
            409,
            "CE_PREREG_CLOSED",
        );
        assertCe(
            ["SCHEDULED", "LIVE", "SUBMISSIONS_OPEN"].includes(event.state),
            "Pre-registration has closed.",
            409,
            "CE_PREREG_CLOSED",
        );
    } else {
        assertCe(
            event.participationOpen && CE_ACTIVE_STATES.includes(event.state as CeState),
            "This event is not accepting participants right now.",
            409,
            "CE_PARTICIPATION_CLOSED",
        );
    }

    const existing = await Prisma.ceEventParticipant.findUnique({
        where: { eventId_userId: { eventId, userId } },
    });

    if (existing) {
        const upgrade =
            input.kind === "PARTICIPANT" && existing.kind !== "PARTICIPANT";
        await Prisma.ceEventParticipant.update({
            where: { id: existing.id },
            data: {
                ...(upgrade ? { kind: "PARTICIPANT" } : {}),
                ...(input.notifyDiscord !== undefined
                    ? { notifyDiscord: Boolean(input.notifyDiscord) }
                    : {}),
                withdrawnAt: null,
            },
        });
    } else {
        await Prisma.ceEventParticipant.create({
            data: {
                eventId,
                userId,
                kind: input.kind,
                notifyDiscord: Boolean(input.notifyDiscord),
                consentAt: new Date(),
            },
        });
    }

    await refreshEventCounters(eventId);
    return getEventById(eventId);
};

/** Leaving is immediate and complete, the row is removed, not flagged. */
export const leaveEvent = async (userId: string, eventId: string) => {
    await Prisma.ceEventParticipant
        .delete({ where: { eventId_userId: { eventId, userId } } })
        .catch(() => null);
    await refreshEventCounters(eventId);
};

export const getParticipation = async (userId: string, eventId: string) =>
    Prisma.ceEventParticipant.findUnique({
        where: { eventId_userId: { eventId, userId } },
    });

export const refreshEventCounters = async (eventId: string) => {
    const [participants, submissions, votes] = await Promise.all([
        Prisma.ceEventParticipant.findMany({
            where: { eventId, withdrawnAt: null },
            select: { kind: true },
        }),
        Prisma.ceSubmission.count({
            where: { eventId, status: { notIn: ["WITHDRAWN", "REJECTED"] } },
        }),
        Prisma.ceVote.count({ where: { eventId } }),
    ]);

    return Prisma.ceEvent.update({
        where: { id: eventId },
        data: {
            participantCount: participants.filter((row) => row.kind === "PARTICIPANT").length,
            preRegisteredCount: participants.filter((row) => row.kind === "PRE_REGISTERED").length,
            submissionCount: submissions,
            voteCount: votes,
        },
    });
};
