/* Dependencies */
import { decodeRobloxIdToken, getRobloxAuthObject } from "../authClient";

/**
 * Will verify an auth session, and return profile data.
 * @param {string} returned_code The authentication code that's returned from the authorization link.
 * @param {string} stored_code The authentication code that's stored in the database to compare.
 */
export const VerifyAuthSession = async (
    returned_code: string,
    stored_code: string
) => {
    try {
        const RobloxAuthObject = await getRobloxAuthObject();
        const fetchTokens = await RobloxAuthObject.validateAuthorizationCode(
            returned_code,
            stored_code
        );

        const idToken = fetchTokens.idToken();
        const decodeClaims = (await decodeRobloxIdToken(idToken)) as DecodedClaims;

        const mappedProfile: UserInfo = {
            id: decodeClaims.sub,

            username: decodeClaims.preferred_username,
            display_name: decodeClaims.name,
        };

        return mappedProfile;
    } catch (e) {
        console.log("Failed to verify auth session: " + e);
        return null;
    }
};

/* Type Definitions */
export type DecodedClaims = {
    sub: string;
    name: string;
    nickname: string;
    preferred_username: string;
    created_at: number;
    profile: string;
    picture: string;
};
export type UserInfo = {
    id: string;

    username: string;
    display_name: string;
};
