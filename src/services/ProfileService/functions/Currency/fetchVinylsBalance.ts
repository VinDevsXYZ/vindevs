/* Functions */
import formatNumber from "format-number";
import { fetchProfile } from "../ProfileManager";

export const fetchVinylsBalance = async function (userid: string) {
    const profileData = await fetchProfile(userid);

    const numberFormatter = formatNumber();
    return numberFormatter(profileData.vinylsBalance);
};
