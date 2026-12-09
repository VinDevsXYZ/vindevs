import {
    isClassHost,
    listClassesForStaff,
    type ClassSessionRecord,
} from "@/services/ClassScheduleService";
import { getAllGuilds } from "@/services/GuildService";
import type { ViewLoader } from "../../_types";

type ClassRow = Pick<
    ClassSessionRecord,
    | "id"
    | "title"
    | "summary"
    | "topic"
    | "status"
    | "startsAt"
    | "endsAt"
    | "durationMin"
    | "hostId"
    | "hostName"
    | "hostGuildId"
    | "locationKind"
    | "locationRef"
    | "trialStatus"
    | "visibility"
>;

type SchedulerDay = { date: Date; isToday: boolean; classes: ClassRow[] };

export type StaffClassesData = {
    classes: ClassRow[];
    guilds: Array<{ id: string; name: string | null }>;
    schedulerDays: SchedulerDay[];
    weekClassCount: number;
    liveCount: number;
    upcomingCount: number;
    publicCount: number;
};

const dayKey = (value: Date) => {
    const date = new Date(value);
    return [date.getFullYear(), date.getMonth(), date.getDate()].join("-");
};

export const load: ViewLoader<StaffClassesData> = async (ctx) => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: "/login/start?next=/staff/classes",
        };
    }
    if (!(await isClassHost(ctx.session.user.id))) {
        return { kind: "redirect", location: "/staff" };
    }

    const records = await listClassesForStaff(100);
    const guilds = await getAllGuilds().catch(() => []);
    const now = new Date();
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);

    const classes = records
        .map((record) => ({
            id: record.id,
            title: record.title,
            summary: record.summary,
            topic: record.topic,
            status: record.status,
            startsAt: record.startsAt,
            endsAt: record.endsAt,
            durationMin: record.durationMin,
            hostId: record.hostId,
            hostName: record.hostName,
            hostGuildId: record.hostGuildId,
            locationKind: record.locationKind,
            locationRef: record.locationRef,
            trialStatus: record.trialStatus,
            visibility: record.visibility,
        }))
        .sort(
            (a, b) =>
                new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
        );

    const classesByDay = new Map<string, ClassRow[]>();
    for (const record of classes) {
        const key = dayKey(record.startsAt);
        const list = classesByDay.get(key) ?? [];
        list.push(record);
        classesByDay.set(key, list);
    }
    const schedulerDays = Array.from({ length: 7 }, (_, index) => {
        const date = new Date(today);
        date.setDate(date.getDate() + index);
        return {
            date,
            isToday: index === 0,
            classes: classesByDay.get(dayKey(date)) ?? [],
        };
    });

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Class scheduling",
                navActive: "/staff",
                sessionUser: ctx.sessionUser,
                showStaffNav: true,
            },
            data: {
                classes,
                guilds: guilds.map(({ id, name }) => ({ id, name })),
                schedulerDays,
                weekClassCount: schedulerDays.reduce(
                    (count, day) => count + day.classes.length,
                    0,
                ),
                liveCount: classes.filter((record) => record.status === "LIVE")
                    .length,
                upcomingCount: classes.filter(
                    (record) =>
                        record.status === "SCHEDULED" &&
                        new Date(record.startsAt).getTime() >= now.getTime(),
                ).length,
                publicCount: classes.filter(
                    (record) => record.visibility === "PUBLIC",
                ).length,
            },
        },
    };
};
