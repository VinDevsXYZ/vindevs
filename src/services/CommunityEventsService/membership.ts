/**
 * Who is allowed to take part.
 *
 * Voting and giveaway entry both gate on the same three facts, so they are
 * resolved once here rather than re-derived (and drifted) in two places.
 */

import { Prisma } from "@/utils/prisma";
import { isPremiumActive } from "@/services/PremiumService";
import { resolveStaffAccessSnapshot, hasAnyDepartment } from "@/services/StaffService/permissions";

export type CeMembership = {
    userId: string;
    /** A linked Roblox account is what "verified member" means on VinDevs. */
    isVerified: boolean;
    isPremium: boolean;
    isStaff: boolean;
};

export const resolveMembership = async (userId: string): Promise<CeMembership> => {
    const [profile, staffAccess] = await Promise.all([
        Prisma.userProfile
            .findUnique({
                where: { discordId: userId },
                select: {
                    robloxId: true,
                    premiumAccess: true,
                    premiumTier: true,
                    premiumExpiresAt: true,
                },
            })
            .catch(() => null),
        resolveStaffAccessSnapshot(userId).catch(() => null),
    ]);

    return {
        userId,
        isVerified: Boolean(profile?.robloxId),
        isPremium: isPremiumActive(profile as never),
        isStaff: staffAccess ? hasAnyDepartment(staffAccess) : false,
    };
};
