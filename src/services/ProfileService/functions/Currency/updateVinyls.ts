/* Configs */
import { Prisma } from "@utils/prisma";

/* Functions */
import { fetchProfile } from "../ProfileManager";

/**
 * Set an amount of Vinyls on a profile.
 * @param {number} amount The amount of Vinyls to set.
 * @param {string} userid The Discord ID to set the Vinyls to.
 * @returns
 */
export const updateVinyls = async function (amount: number, userid: string) {
    // Fetch Existing Profile Data
    const profileData = await fetchProfile(userid);

    // Update Vinyls
    return await Prisma.userProfile.update({
        where: {
            discordId: profileData.discordId,
        },
        data: {
            vinylsBalance: amount,
        },
    });
};
