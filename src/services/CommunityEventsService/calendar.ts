/**
 * The monthly cycle.
 *
 * One to two events a month, each on a fixed four-phase run-up. The phases are
 * derived from the calendar rather than stored, so the board is always correct
 * without anyone advancing it.
 */

import { Prisma } from "@/utils/prisma";
import {
    CE_MONTHLY_EVENT_LIMIT,
    CE_MONTHLY_EVENT_TARGET,
    CE_PHASES,
    CE_RECORDING_UPLOAD_WINDOW,
    phaseForDay,
    type CePhaseDefinition,
} from "./definitions";

export const monthKey = (date: Date) =>
    `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;

export const shiftMonth = (key: string, delta: number) => {
    const [year, month] = key.split("-").map(Number);
    const date = new Date(Date.UTC(year, (month ?? 1) - 1 + delta, 1));
    return monthKey(date);
};

export const monthLabel = (key: string) => {
    const [year, month] = key.split("-").map(Number);
    return new Date(Date.UTC(year, (month ?? 1) - 1, 1)).toLocaleString("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
    });
};

const daysInMonth = (key: string) => {
    const [year, month] = key.split("-").map(Number);
    return new Date(Date.UTC(year, month ?? 1, 0)).getUTCDate();
};

export type CePhaseWindow = CePhaseDefinition & {
    from: Date;
    to: Date;
    current: boolean;
};

export const phaseWindows = (key: string, now = new Date()): CePhaseWindow[] => {
    const [year, month] = key.split("-").map(Number);
    const last = daysInMonth(key);
    const isCurrentMonth = monthKey(now) === key;
    const currentPhase = isCurrentMonth ? phaseForDay(now.getUTCDate()).key : null;

    return CE_PHASES.map((phase) => ({
        ...phase,
        from: new Date(Date.UTC(year, (month ?? 1) - 1, phase.dayFrom, 0, 0, 0)),
        to: new Date(Date.UTC(year, (month ?? 1) - 1, phase.dayTo ?? last, 23, 59, 59)),
        current: phase.key === currentPhase,
    }));
};

export type CeMonthOverview = {
    key: string;
    label: string;
    phases: CePhaseWindow[];
    events: Awaited<ReturnType<typeof Prisma.ceEvent.findMany>>;
    /** Budget headroom: one event is the target, two is the ceiling. */
    scheduled: number;
    target: number;
    limit: number;
    atLimit: boolean;
    recordingWindow: { fromDay: number; toDay: number };
};

export const getMonthOverview = async (
    key: string,
    now = new Date(),
): Promise<CeMonthOverview> => {
    const events = await Prisma.ceEvent.findMany({
        where: { cycleMonth: key, state: { not: "CANCELLED" } },
        orderBy: [{ startAt: "asc" }],
    });

    return {
        key,
        label: monthLabel(key),
        phases: phaseWindows(key, now),
        events,
        scheduled: events.length,
        target: CE_MONTHLY_EVENT_TARGET,
        limit: CE_MONTHLY_EVENT_LIMIT,
        atLimit: events.length >= CE_MONTHLY_EVENT_LIMIT,
        recordingWindow: CE_RECORDING_UPLOAD_WINDOW,
    };
};

/**
 * The recording from last month's event is handed to the Media Team and goes up
 * between the 4th and the 6th. This is the reminder that surfaces on the
 * dashboard during that window.
 */
export const recordingHandoffDue = (now = new Date()) => {
    const day = now.getUTCDate();
    const inWindow =
        day >= CE_RECORDING_UPLOAD_WINDOW.fromDay && day <= CE_RECORDING_UPLOAD_WINDOW.toDay;
    return { inWindow, previousMonth: shiftMonth(monthKey(now), -1) };
};
