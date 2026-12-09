import {
    getClass,
    isClassHost,
    resolveClassAttendeeSnapshot,
    summarizeClassRatings,
    type ClassAttendeeSnapshot,
    type ClassRatingSummary,
    type ClassSessionRecord,
} from "@/services/ClassScheduleService";
import type { ViewLoader } from "../../_types";

type ClassHealth = { status?: string; message?: string };

export type StaffClassHostData = {
    classRecord: Pick<
        ClassSessionRecord,
        | "id"
        | "status"
        | "title"
        | "startsAt"
        | "topic"
        | "hostName"
        | "hostId"
        | "visibility"
        | "locationKind"
        | "locationRef"
        | "capacity"
        | "trialStatus"
        | "notes"
    >;
    trialStreamUrl: string | null;
    attendeeSnapshot: Pick<
        ClassAttendeeSnapshot,
        "total" | "source" | "attendees"
    > | null;
    ratingSummary: Pick<ClassRatingSummary, "average" | "count"> | null;
    streamHealth: ClassHealth | null;
    audioHealth: ClassHealth | null;
};

const readHealth = (value: unknown): ClassHealth | null => {
    if (!value || typeof value !== "object") return null;
    const { status, message } = value as ClassHealth;
    return { status, message };
};

export const load: ViewLoader<StaffClassHostData> = async (ctx) => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: "/login/start?next=/staff/classes",
        };
    }
    if (!(await isClassHost(ctx.session.user.id))) {
        return { kind: "redirect", location: "/staff" };
    }
    const id = typeof ctx.query.id === "string" ? ctx.query.id : "";
    const record = id ? await getClass(id) : null;
    if (!record) return { kind: "redirect", location: "/staff/classes" };

    const attendeeSnapshot =
        record.status === "LIVE"
            ? await resolveClassAttendeeSnapshot(record).catch(() => null)
            : ((record.attendeeSnapshot as ClassAttendeeSnapshot | null) ??
              null);
    const ratingSummary =
        record.status === "COMPLETED"
            ? await summarizeClassRatings(record.id).catch(() => null)
            : ((record.ratingSummary as ClassRatingSummary | null) ?? null);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: `Hosting: ${record.title}`,
                navActive: "/staff",
                sessionUser: ctx.sessionUser,
                showStaffNav: true,
            },
            data: {
                classRecord: {
                    id: record.id,
                    status: record.status,
                    title: record.title,
                    startsAt: record.startsAt,
                    topic: record.topic,
                    hostName: record.hostName,
                    hostId: record.hostId,
                    visibility: record.visibility,
                    locationKind: record.locationKind,
                    locationRef: record.locationRef,
                    capacity: record.capacity,
                    trialStatus: record.trialStatus,
                    notes: record.notes,
                },
                trialStreamUrl:
                    record.status === "LIVE" ? record.trialStreamUrl : null,
                attendeeSnapshot: attendeeSnapshot && {
                    total: attendeeSnapshot.total,
                    source: attendeeSnapshot.source,
                    attendees: attendeeSnapshot.attendees,
                },
                ratingSummary: ratingSummary && {
                    average: ratingSummary.average,
                    count: ratingSummary.count,
                },
                streamHealth: readHealth(record.streamHealth),
                audioHealth: readHealth(record.audioHealth),
            },
        },
    };
};
