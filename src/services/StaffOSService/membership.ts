import { Prisma } from "@/utils/prisma";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import { ensureStaffProfile } from "@/services/StaffOSService/profile";
import { sendStaffEnrollmentInvites } from "@/services/StaffServerService/invites";
import { invalidateSessionStaffContext } from "@/services/StaffService/sessionContext";
import type {
    StaffDepartmentKey,
    StaffRankKey,
} from "@/services/StaffService/definitions";

export type EnrollStaffMemberInput = {
    userId: string;
    guildId: string;
    department: StaffDepartmentKey;
    rank?: StaffRankKey;
    actorId: string;
    source?: "native" | "application";
    reason?: string | null;
};

export const enrollStaffMember = async (input: EnrollStaffMemberInput) => {
    const rank = input.rank ?? "trial";
    await Prisma.userProfile.upsert({
        where: { discordId: input.userId },
        create: { discordId: input.userId },
        update: {},
    });

    const existing = await Prisma.staffDepartmentAssignment.findFirst({
        where: {
            userId: input.userId,
            department: input.department,
            OR: [{ guildId: input.guildId }, { guildId: null }],
        },
        orderBy: { joinedAt: "desc" },
    });

    const assignment = existing
        ? await Prisma.staffDepartmentAssignment.update({
              where: { id: existing.id },
              data: {
                  guildId: input.guildId,
                  rank,
                  joinedAt: existing.joinedAt ?? new Date(),
                  active: true,
                  source: input.source ?? "native",
              },
          })
        : await Prisma.staffDepartmentAssignment.create({
              data: {
                  userId: input.userId,
                  guildId: input.guildId,
                  department: input.department,
                  rank,
                  joinedAt: new Date(),
                  active: true,
                  source: input.source ?? "native",
              },
          });

    await ensureStaffProfile(input.userId, input.guildId);
    await Prisma.staffProfile.update({
        where: {
            userId_guildId: {
                userId: input.userId,
                guildId: input.guildId,
            },
        },
        data: { rankSince: new Date(), leaveStatus: "active" },
    });
    await writeStaffAudit({
        guildId: input.guildId,
        actorId: input.actorId,
        action: "staff_enroll.add",
        targetId: input.userId,
        metadata: {
            department: input.department,
            rank,
            source: input.source ?? "native",
            reason: input.reason ?? null,
        },
    });
    invalidateSessionStaffContext(input.userId);
    // Fire-and-forget: sendStaffEnrollmentInvites never throws, and invite
    // delivery must never delay or fail an enrollment.
    void sendStaffEnrollmentInvites({
        userId: input.userId,
        department: input.department,
        actorId: input.actorId,
        reason: "Staff enrollment",
    });
    return assignment;
};

export const removeStaffMember = async (input: {
    userId: string;
    guildId: string;
    department?: StaffDepartmentKey | null;
    actorId: string;
    reason: string;
}) => {
    const result = await Prisma.staffDepartmentAssignment.updateMany({
        where: {
            userId: input.userId,
            active: true,
            ...(input.department ? { department: input.department } : {}),
            OR: [{ guildId: input.guildId }, { guildId: null }],
        },
        data: { active: false },
    });
    if (result.count > 0) {
        await writeStaffAudit({
            guildId: input.guildId,
            actorId: input.actorId,
            action: "staff_enroll.remove",
            targetId: input.userId,
            metadata: {
                department: input.department ?? null,
                reason: input.reason,
                assignmentsRemoved: result.count,
            },
        });
        invalidateSessionStaffContext(input.userId);
    }
    return result;
};

export const changeStaffRank = async (input: {
    userId: string;
    guildId: string;
    department: StaffDepartmentKey;
    rank: StaffRankKey;
    actorId: string;
    reason?: string | null;
    action?: "staff_enroll.change_rank" | "staff_promotion.approve";
}) => {
    const assignment = await Prisma.staffDepartmentAssignment.findFirst({
        where: {
            userId: input.userId,
            department: input.department,
            active: true,
            OR: [{ guildId: input.guildId }, { guildId: null }],
        },
    });
    if (!assignment) return null;

    const updated = await Prisma.staffDepartmentAssignment.update({
        where: { id: assignment.id },
        data: { guildId: input.guildId, rank: input.rank, source: "native" },
    });
    await ensureStaffProfile(input.userId, input.guildId);
    await Prisma.staffProfile.update({
        where: {
            userId_guildId: {
                userId: input.userId,
                guildId: input.guildId,
            },
        },
        data: { rankSince: new Date(), lastPromotedAt: new Date() },
    });
    await writeStaffAudit({
        guildId: input.guildId,
        actorId: input.actorId,
        action: input.action ?? "staff_enroll.change_rank",
        targetId: input.userId,
        metadata: {
            department: input.department,
            from: assignment.rank,
            to: input.rank,
            reason: input.reason ?? null,
        },
    });
    invalidateSessionStaffContext(input.userId);
    return updated;
};
