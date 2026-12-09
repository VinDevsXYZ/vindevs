/* Functions */
import { fetchProfile, updateVinyls } from "../ProfileManager";

/**
 * Will remove a certain amount of Vinyls from the original balance.
 * @param {string} amount The amount of Vinyls to remove from the original amount.
 * @param {string} userid The Discord ID to remove the Vinyls from.
 * @param {boolean} check Optional: Whether to check if the user has enough Vinyls or not.
 * @returns
 */
export const removeVinyls = async function (
    amount: number,
    userid: string,
    check?: boolean
) {
    try {
        const profileData = await fetchProfile(userid);
        if (check && profileData.vinylsBalance < amount) {
            throw new Error("The user does not have enough Vinyls.");
        }

        return await updateVinyls(profileData.vinylsBalance - amount, userid);
    } catch (e) {
        console.error("Failed to remove Vinyls: " + e);
        return null;
    }
};
