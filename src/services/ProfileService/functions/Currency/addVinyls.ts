/* Functions */
import { fetchProfile, updateVinyls } from "../ProfileManager";

/**
 * Will add a certain amount of Vinyls to the original balance.
 * @param {string} amount The amount of Vinyls to add to the original amount.
 * @param {string} userid The Discord ID to add the Vinyls to.
 * @returns
 */
export const addVinyls = async function (amount: number, userid: string) {
    const profileData = await fetchProfile(userid);
    return await updateVinyls(profileData.vinylsBalance + amount, userid);
};
