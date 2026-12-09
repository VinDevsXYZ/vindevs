/* Configs */
import { Prisma } from "@/utils/prisma";

/**
 * Will fetch a user's profile, and create one if non-existent.
 * @param {string} userId The Discord ID of the user.
 * @param {  }
 * @returns
 */
export const fetchUserProfile = async function (
    userId: string,
    additionalOptions?: additionalOptionsType
) {
    // Include Options
    const includeOptions: includeOptionsType = {
        vouchesGiven: additionalOptions?.includeVouches,
        vouchesReceived: additionalOptions?.includeVouches,
        infractionsReceived: additionalOptions?.includeInfractions,
        linkingSessions: additionalOptions?.includeLinkingSessions,
    };

    // Read-first: only write when the row is missing or needs legacy migration.
    let profileData = await Prisma.userProfile.findUnique({
        where: {
            discordId: userId,
        },
        include: {
            ...includeOptions,
        },
    });

    if (!profileData) {
        try {
            profileData = await Prisma.userProfile.create({
                data: {
                    discordId: userId,
                },
                include: {
                    ...includeOptions,
                },
            });
        } catch (error) {
            // Lost a concurrent-create race; re-read the winner's row.
            profileData = await Prisma.userProfile.findUnique({
                where: {
                    discordId: userId,
                },
                include: {
                    ...includeOptions,
                },
            });

            if (!profileData) {
                throw error;
            }
        }
    }

    const hasTokenBalance = typeof (profileData as any).vinTokensBalance === "number";
    if (!hasTokenBalance) {
        const legacyBalance =
            typeof (profileData as any).vinylsBalance === "number"
                ? (profileData as any).vinylsBalance
                : 0;
        profileData = await Prisma.userProfile.update({
            where: { discordId: userId },
            data: {
                vinTokensBalance: legacyBalance,
                vinylsBalance: 0,
            },
            include: {
                ...includeOptions,
            },
        });
    }

    // Return Profile Data
    return profileData;
};

type additionalOptionsType = {
    includeInfractions?: boolean;
    includeLinkingSessions?: boolean;
    includeVouches?: boolean;
};
type includeOptionsType = {
    vouchesGiven?: boolean;
    vouchesReceived?: boolean;
    infractionsAuthored?: boolean;
    infractionsReceived?: boolean;
    linkingSessions?: boolean;
};
