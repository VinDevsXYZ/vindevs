import { Prisma } from "@/utils/prisma";
import { logPrismaError } from "@/utils/prisma";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import { notifyLeaveDecision } from "@/services/StaffOSService/notify";

export type LeaveStatus =
    | "pending"
    | "approved"
    | "rejected"
    | "info_requested";

export type LeaveDecision = "approve" | "reject" | "request_info";

const DECISION_STATUS: Record<LeaveDecision, LeaveStatus> = {
    approve: "approved",
    reject: "rejected",
    request_info: "info_requested",
};

export type SubmitLeaveInput = {
    userId: string;
    guildId: string;
    department?: string | null;
    reason: string;
    startDate: Date;
    endDate: Date;
    emergency?: boolean;
};

export const submitLeave = async (input: SubmitLeaveInput) => {
    const leave = await Prisma.staffLeave.create({
        data: {
            userId: input.userId,
            guildId: input.guildId,
            department: input.department ?? null,
            reason: input.reason,
            startDate: input.startDate,
            endDate: input.endDate,
            emergency: input.emergency ?? false,
            status: "pending",
        },
    });
    await writeStaffAudit({
        guildId: input.guildId,
        actorId: input.userId,
        action: "staff_leave.submit",
        targetId: input.userId,
        metadata: {
            leaveId: leave.id,
            emergency: leave.emergency,
            startDate: input.startDate.toISOString(),
            endDate: input.endDate.toISOString(),
        },
    });
    return leave;
};

export const reviewLeave = async (
    leaveId: string,
    reviewerId: string,
    decision: LeaveDecision,
    note?: string
) => {
    const leave = await Prisma.staffLeave.findUnique({
        where: { id: leaveId },
    });
    if (!leave) return null;

    const status = DECISION_STATUS[decision];
    const updated = await Prisma.staffLeave.update({
        where: { id: leaveId },
        data: {
            status,
            reviewedBy: reviewerId,
            reviewNote: note ?? null,
            reviewedAt: new Date(),
        },
    });

    if (decision === "approve") {
        await syncLeaveStatusForUser(leave.userId, leave.guildId);
    }

    await writeStaffAudit({
        guildId: leave.guildId,
        actorId: reviewerId,
        action: `staff_leave.${decision}`,
        targetId: leave.userId,
        metadata: { leaveId, note: note ?? null },
    });

    void notifyLeaveDecision(leave.userId, {
        decision,
        note: note ?? null,
        start: leave.startDate,
        end: leave.endDate,
    });

    return updated;
};

export const getLeave = (leaveId: string) =>
    Prisma.staffLeave.findUnique({ where: { id: leaveId } });

export const listPendingLeaves = (guildId: string) =>
    Prisma.staffLeave.findMany({
        where: { guildId, status: "pending" },
        orderBy: { createdAt: "asc" },
    });

export const listLeaves = (
    guildId: string,
    options?: { status?: LeaveStatus; limit?: number }
) =>
    Prisma.staffLeave.findMany({
        where: { guildId, ...(options?.status ? { status: options.status } : {}) },
        orderBy: { createdAt: "desc" },
        take: Math.min(Math.max(options?.limit ?? 100, 1), 300),
    });

export const getUserLeaves = (userId: string, guildId: string) =>
    Prisma.staffLeave.findMany({
        where: { userId, guildId },
        orderBy: { createdAt: "desc" },
    });

/**
 * True if the staffer has an APPROVED leave overlapping the given window,
 * used to suppress missed-quota punishment for cycles the staffer was away.
 */
export const hasApprovedLeaveCovering = async (
    userId: string,
    guildId: string,
    window: { start: Date; end: Date }
): Promise<boolean> => {
    const leaves = await Prisma.staffLeave.findMany({
        where: { userId, guildId, status: "approved" },
        select: { startDate: true, endDate: true },
    });
    return leaves.some(
        (leave) => leave.startDate < window.end && leave.endDate > window.start
    );
};

export type LeaveStatusValue = "active" | "on_leave" | "returning";

/**
 * Computes the live leave status from APPROVED leave windows, never trusts a
 * stored value (which goes stale once a leave window passes). This is the
 * source of truth for display; the stored StaffProfile.leaveStatus is only a
 * cache refreshed by {@link syncLeaveStatusForUser} / the daily sweep.
 */
export const computeLeaveStatus = async (
    userId: string,
    guildId: string,
    now: Date = new Date()
): Promise<LeaveStatusValue> => {
    const soon = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
    const approved = await Prisma.staffLeave
        .findMany({
            where: { userId, guildId, status: "approved" },
            select: { startDate: true, endDate: true },
        })
        .catch(() => [] as { startDate: Date; endDate: Date }[]);

    let status: LeaveStatusValue = "active";
    for (const leave of approved) {
        if (leave.startDate <= now && leave.endDate > now) {
            return "on_leave";
        }
        if (leave.endDate > now && leave.endDate <= soon) {
            status = "returning";
        }
    }
    return status;
};

/** Derive and persist the StaffProfile.leaveStatus cache from approved leaves. */
export const syncLeaveStatusForUser = async (
    userId: string,
    guildId: string
): Promise<void> => {
    try {
        const status = await computeLeaveStatus(userId, guildId);
        await Prisma.staffProfile.upsert({
            where: { userId_guildId: { userId, guildId } },
            create: { userId, guildId, leaveStatus: status },
            update: { leaveStatus: status },
        });
    } catch (error) {
        logPrismaError("StaffOSService.syncLeaveStatusForUser", error);
    }
};

/** Sweep: refresh leave status for everyone with an approved leave. */
export const refreshLeaveStatuses = async (): Promise<number> => {
    try {
        const approved = await Prisma.staffLeave.findMany({
            where: { status: "approved" },
            select: { userId: true, guildId: true },
        });
        const seen = new Set<string>();
        for (const leave of approved) {
            const key = `${leave.userId}:${leave.guildId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            await syncLeaveStatusForUser(leave.userId, leave.guildId);
        }
        return seen.size;
    } catch (error) {
        logPrismaError("StaffOSService.refreshLeaveStatuses", error);
        return 0;
    }
};
