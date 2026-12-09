/**
 * The timed scheduling system.
 *
 * Every event carries a timeline of triggers. A trigger can change the event's
 * state, notify a website audience, and push a Discord announcement, all three
 * are independent. Once management publishes, this module runs the event; no
 * one has to be awake at the right minute.
 */

import { Prisma } from "@/utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";
import {
    canTransition,
    CE_TRIGGER_DEFINITIONS,
    type CeState,
    type CeTriggerKind,
} from "./definitions";
import { notifyCeAudience, postCeAnnouncement, resolveEventAudience } from "./announce";
import { writeCeAudit } from "./audit";

const SWEEP_INTERVAL_MS = 60_000;
const MAX_TRIGGER_ATTEMPTS = 3;
/** How long after the end an event is filed away as a permanent record. */
const ARCHIVE_DELAY_MS = 7 * 24 * 60 * 60 * 1000;

type EventRow = {
    id: string;
    slug: string;
    title: string;
    type: string;
    state: string;
    prizeDetail: string | null;
    prizeAmount: number | null;
    prizeKind: string;
    winnersCount: number;
    discordChannelId: string | null;
    publishAt: Date | null;
    startAt: Date | null;
    submissionsOpenAt: Date | null;
    submissionsCloseAt: Date | null;
    votingOpenAt: Date | null;
    votingCloseAt: Date | null;
    endAt: Date | null;
};

// --------------------------------------------------------------------------
// Building the timeline
// --------------------------------------------------------------------------

const NOTIFICATION_KIND: Partial<Record<CeTriggerKind, string>> = {
    START: "CE_EVENT_STARTED",
    SUBMISSIONS_OPEN: "CE_SUBMISSIONS_OPEN",
    SUBMISSIONS_CLOSE: "CE_SUBMISSIONS_CLOSED",
    VOTING_OPEN: "CE_VOTING_OPEN",
    WINNERS_ANNOUNCED: "CE_WINNERS_ANNOUNCED",
};

const scheduledTimeFor = (event: EventRow, kind: CeTriggerKind): Date | null => {
    switch (kind) {
        case "PUBLISH":
            return event.publishAt;
        case "PRE_REGISTRATION_OPEN":
            return event.publishAt;
        case "START":
            return event.startAt;
        case "SUBMISSIONS_OPEN":
            return event.submissionsOpenAt;
        case "SUBMISSIONS_CLOSE":
            return event.submissionsCloseAt;
        case "VOTING_OPEN":
            return event.votingOpenAt;
        case "WINNERS_ANNOUNCED":
            return event.votingCloseAt ?? event.endAt;
        case "ARCHIVE": {
            const base = event.endAt ?? event.votingCloseAt;
            return base ? new Date(base.getTime() + ARCHIVE_DELAY_MS) : null;
        }
        default:
            return null;
    }
};

const defaultAnnouncement = (event: EventRow, kind: CeTriggerKind): string => {
    const prize =
        event.prizeDetail ||
        (event.prizeAmount ? `${event.prizeAmount} ${event.prizeKind.toLowerCase()}` : null);
    const prizeLine = prize ? `\n**Prize:** ${prize}` : "";

    switch (kind) {
        case "PRE_REGISTRATION_OPEN":
            return `Pre-registration is open for **${event.title}**.\nRegister on the website to be notified the moment it starts.${prizeLine}`;
        case "START":
            return `**${event.title}** is live.${prizeLine}\nJoin from the event page.`;
        case "SUBMISSIONS_OPEN":
            return `Submissions are open for **${event.title}**.\nEntries go through the website. Nothing needs to be posted here.`;
        case "SUBMISSIONS_CLOSE":
            return `Submissions for **${event.title}** are now closed. Voting opens shortly.`;
        case "VOTING_OPEN":
            return `Voting is open for **${event.title}**.\nCast your vote on the event page.`;
        case "WINNERS_ANNOUNCED":
            return `**${event.title}** has ended. Winners are up on the event page.`;
        default:
            return `There is an update for **${event.title}** on the event page.`;
    }
};

/**
 * Rebuilds the pending half of the timeline from the event's current times.
 * Triggers that already fired are left exactly as they are: history is not
 * rewritten because someone moved a later date.
 */
export const rebuildEventTriggers = async (event: EventRow) => {
    const existing = await Prisma.ceEventTrigger.findMany({
        where: { eventId: event.id },
    });
    const fired = new Set(
        existing.filter((row) => row.status !== "PENDING").map((row) => row.kind),
    );

    // Staff-authored announcement copy survives a rebuild; only the timing is
    // recomputed. Losing someone's written announcement because a date moved
    // would be the kind of quiet data loss nobody reports until it matters.
    const authored = new Map(
        existing
            .filter((row) => row.announcementMarkdown)
            .map((row) => [row.kind, row.announcementMarkdown as string]),
    );

    await Prisma.ceEventTrigger.deleteMany({
        where: { eventId: event.id, status: "PENDING" },
    });

    const isSubmissionEvent = event.type === "SUBMISSION";

    for (const definition of CE_TRIGGER_DEFINITIONS) {
        if (fired.has(definition.kind)) continue;
        if (definition.submissionOnly && !isSubmissionEvent) continue;

        const fireAt = scheduledTimeFor(event, definition.kind);
        if (!fireAt) continue;

        await Prisma.ceEventTrigger.create({
            data: {
                eventId: event.id,
                kind: definition.kind,
                fireAt,
                stateTo: definition.stateTo ?? null,
                notifyAudience: definition.notify,
                announcementMarkdown: definition.announces
                    ? authored.get(definition.kind) ?? defaultAnnouncement(event, definition.kind)
                    : null,
                discordChannelId: event.discordChannelId,
            },
        });
    }

    return listEventTriggers(event.id);
};

export const listEventTriggers = async (eventId: string) =>
    Prisma.ceEventTrigger.findMany({
        where: { eventId },
        orderBy: { fireAt: "asc" },
    });

export const updateTriggerAnnouncement = async (
    triggerId: string,
    input: { announcementMarkdown?: string | null; discordChannelId?: string | null; fireAt?: Date | null },
) => {
    const data: Record<string, unknown> = {};
    if (input.announcementMarkdown !== undefined) {
        data.announcementMarkdown = input.announcementMarkdown
            ? sanitizeUserText(input.announcementMarkdown).slice(0, 4000)
            : null;
    }
    if (input.discordChannelId !== undefined) {
        data.discordChannelId = input.discordChannelId?.trim() || null;
    }
    if (input.fireAt !== undefined && input.fireAt) data.fireAt = input.fireAt;

    return Prisma.ceEventTrigger.update({ where: { id: triggerId }, data });
};

// --------------------------------------------------------------------------
// Firing
// --------------------------------------------------------------------------

type TriggerRow = Awaited<ReturnType<typeof listEventTriggers>>[number];

const applyStateChange = async (event: EventRow, trigger: TriggerRow) => {
    if (!trigger.stateTo) return event.state;

    const target = trigger.stateTo as CeState;
    if (event.state === target) return event.state;

    if (!canTransition(event.state as CeState, target)) {
        // A host who ran the room manually has already moved past this point.
        // That is not a failure; the trigger simply has nothing left to do.
        return event.state;
    }

    const data: Record<string, unknown> = { state: target };
    if (target === "ARCHIVED") data.archivedAt = new Date();
    if (target === "ENDED") data.resultsRevealedAt = new Date();

    await Prisma.ceEvent.update({ where: { id: event.id }, data });
    return target;
};

export const fireTrigger = async (trigger: TriggerRow) => {
    const event = (await Prisma.ceEvent.findUnique({
        where: { id: trigger.eventId },
    })) as EventRow | null;

    if (!event) {
        await Prisma.ceEventTrigger.update({
            where: { id: trigger.id },
            data: { status: "SKIPPED", firedAt: new Date(), lastError: "Event no longer exists." },
        });
        return { fired: false, reason: "missing-event" };
    }

    if (event.state === "CANCELLED") {
        await Prisma.ceEventTrigger.update({
            where: { id: trigger.id },
            data: { status: "SKIPPED", firedAt: new Date(), lastError: "Event was cancelled." },
        });
        return { fired: false, reason: "cancelled" };
    }

    const stateAfter = await applyStateChange(event, trigger);

    let notified = 0;
    const notificationKind = NOTIFICATION_KIND[trigger.kind as CeTriggerKind];
    if (trigger.notifyAudience !== "NONE" && notificationKind) {
        const audience = await resolveEventAudience(event.id, trigger.notifyAudience);
        const result = await notifyCeAudience({
            userIds: audience.userIds,
            dmUserIds: audience.dmUserIds,
            kind: notificationKind,
            title: event.title,
            body:
                trigger.kind === "START"
                    ? "The event you registered for has started."
                    : `Update: ${trigger.kind.replace(/_/g, " ").toLowerCase()}.`,
            targetHref: `/events/${event.slug}`,
        });
        notified = result.delivered;
    }

    let announcement: Awaited<ReturnType<typeof postCeAnnouncement>> | null = null;
    if (trigger.announcementMarkdown) {
        announcement = await postCeAnnouncement({
            channelId: trigger.discordChannelId ?? event.discordChannelId,
            markdown: trigger.announcementMarkdown,
            linkPath: `/events/${event.slug}`,
        });
    }

    // A Discord failure must not un-fire a state change that already happened
    // on the website, so the trigger is only retried while the announcement is
    // the thing that failed and attempts remain.
    const announcementFailed = Boolean(
        trigger.announcementMarkdown && announcement && !announcement.delivered,
    );
    const attempts = trigger.attempts + 1;
    const shouldRetry = announcementFailed && attempts < MAX_TRIGGER_ATTEMPTS;

    await Prisma.ceEventTrigger.update({
        where: { id: trigger.id },
        data: {
            attempts,
            status: shouldRetry ? "PENDING" : announcementFailed ? "FAILED" : "FIRED",
            firedAt: shouldRetry ? null : new Date(),
            fireAt: shouldRetry ? new Date(Date.now() + 5 * 60_000) : trigger.fireAt,
            lastError: announcementFailed ? announcement?.error ?? "Announcement failed." : null,
        },
    });

    await writeCeAudit({
        actorId: "system:ce-scheduler",
        action: "trigger.fired",
        entityType: "trigger",
        entityId: trigger.id,
        summary: `${trigger.kind} on "${event.title}" (state ${event.state} → ${stateAfter}, ${notified} notified)`,
        data: {
            eventId: event.id,
            announced: announcement?.delivered ?? null,
            announcementError: announcement?.error ?? null,
        },
    });

    return { fired: !shouldRetry, stateAfter, notified, announcement };
};

export const fireDueTriggers = async (now = new Date()) => {
    const due = await Prisma.ceEventTrigger.findMany({
        where: { status: "PENDING", fireAt: { lte: now } },
        orderBy: { fireAt: "asc" },
        take: 50,
    });

    const results = [];
    for (const trigger of due) {
        try {
            results.push(await fireTrigger(trigger));
        } catch (error) {
            console.warn("[ce] trigger failed", trigger.id, error);
            await Prisma.ceEventTrigger.update({
                where: { id: trigger.id },
                data: {
                    attempts: trigger.attempts + 1,
                    status: trigger.attempts + 1 >= MAX_TRIGGER_ATTEMPTS ? "FAILED" : "PENDING",
                    lastError: error instanceof Error ? error.message : "Unknown error.",
                },
            });
        }
    }

    return { due: due.length, fired: results.filter((row) => row.fired).length };
};

let sweeper: NodeJS.Timeout | null = null;

/**
 * One interval drives every event's timeline. Started once at boot; calling it
 * twice is a no-op rather than a second sweeper racing the first.
 */
export const startCeScheduler = () => {
    if (sweeper) return sweeper;

    const tick = async () => {
        try {
            await fireDueTriggers();
        } catch (error) {
            console.warn("[ce] scheduler sweep failed", error);
        }
    };

    sweeper = setInterval(tick, SWEEP_INTERVAL_MS);
    sweeper.unref?.();
    void tick();
    return sweeper;
};

export const stopCeScheduler = () => {
    if (!sweeper) return;
    clearInterval(sweeper);
    sweeper = null;
};
