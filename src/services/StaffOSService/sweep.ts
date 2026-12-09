import { Prisma } from "@/utils/prisma";
import { logPrismaError } from "@/utils/prisma";
import { expireStrikes } from "@/services/StaffOSService/punishment";
import { refreshLeaveStatuses } from "@/services/StaffOSService/leave";
import { evaluateRewards } from "@/services/StaffOSService/quota";

/**
 * Daily maintenance for the Staff OS:
 *  - expire non-severe strikes past their window
 *  - recompute leave statuses (active / on_leave / returning)
 *  - settle outstanding quota rewards for active staff
 */
export const runStaffOsDailySweep = async (): Promise<{
    strikesExpired: number;
    leaveRefreshed: number;
    rewardsSettled: number;
}> => {
    const strikesExpired = await expireStrikes();
    const leaveRefreshed = await refreshLeaveStatuses();

    let rewardsSettled = 0;
    try {
        const assignments = await Prisma.staffDepartmentAssignment.findMany({
            where: { active: true },
            select: { userId: true, guildId: true },
        });
        const seen = new Set<string>();
        for (const assignment of assignments) {
            const guildId = assignment.guildId ?? "global";
            const key = `${assignment.userId}:${guildId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            try {
                const granted = await evaluateRewards(
                    assignment.userId,
                    guildId
                );
                rewardsSettled += granted.length;
            } catch (error) {
                logPrismaError("StaffOSService.sweep.evaluateRewards", error);
            }
        }
    } catch (error) {
        logPrismaError("StaffOSService.sweep", error);
    }

    return { strikesExpired, leaveRefreshed, rewardsSettled };
};
