/**
 * Quota cycle helpers. A "cycle" is the window a quota is measured over,
 * either a calendar month ("2026-06") or an ISO week ("2026-W23").
 */

export type QuotaPeriod = "weekly" | "monthly";

const pad2 = (value: number) => String(value).padStart(2, "0");

/** ISO-8601 week number (weeks start Monday, week 1 contains the first Thursday). */
const getIsoWeek = (date: Date): { year: number; week: number } => {
    const target = new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
    );
    // Thursday in current week decides the year.
    const dayNumber = (target.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
    target.setUTCDate(target.getUTCDate() - dayNumber + 3);
    const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
    const firstDayNumber = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNumber + 3);
    const week =
        1 +
        Math.round(
            (target.getTime() - firstThursday.getTime()) /
                (7 * 24 * 60 * 60 * 1000)
        );
    return { year: target.getUTCFullYear(), week };
};

export const getCycleKey = (
    period: QuotaPeriod,
    date: Date = new Date()
): string => {
    if (period === "weekly") {
        const { year, week } = getIsoWeek(date);
        return `${year}-W${pad2(week)}`;
    }
    return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}`;
};

export const getCurrentCycleKey = getCycleKey;

/** Inclusive start / exclusive end bounds for a cycle key. */
export const getCycleBounds = (
    period: QuotaPeriod,
    cycleKey: string
): { start: Date; end: Date } => {
    if (period === "weekly") {
        const match = /^(\d{4})-W(\d{2})$/.exec(cycleKey);
        if (!match) {
            const now = new Date();
            return getCycleBounds("weekly", getCycleKey("weekly", now));
        }
        const year = Number(match[1]);
        const week = Number(match[2]);
        // ISO week 1 = the week with Jan 4th.
        const jan4 = new Date(Date.UTC(year, 0, 4));
        const jan4Day = (jan4.getUTCDay() + 6) % 7;
        const week1Monday = new Date(jan4);
        week1Monday.setUTCDate(jan4.getUTCDate() - jan4Day);
        const start = new Date(week1Monday);
        start.setUTCDate(week1Monday.getUTCDate() + (week - 1) * 7);
        const end = new Date(start);
        end.setUTCDate(start.getUTCDate() + 7);
        return { start, end };
    }

    const match = /^(\d{4})-(\d{2})$/.exec(cycleKey);
    if (!match) {
        const now = new Date();
        return getCycleBounds("monthly", getCycleKey("monthly", now));
    }
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const start = new Date(Date.UTC(year, month, 1));
    const end = new Date(Date.UTC(year, month + 1, 1));
    return { start, end };
};

/** The N most recent completed cycle keys before (and not including) `from`. */
export const getPreviousCycleKeys = (
    period: QuotaPeriod,
    count: number,
    from: Date = new Date()
): string[] => {
    const keys: string[] = [];
    const cursor = new Date(from.getTime());
    for (let index = 0; index < count; index += 1) {
        if (period === "weekly") {
            cursor.setUTCDate(cursor.getUTCDate() - 7);
        } else {
            cursor.setUTCMonth(cursor.getUTCMonth() - 1);
        }
        keys.push(getCycleKey(period, cursor));
    }
    return keys;
};
