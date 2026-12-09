/* Dependencies */
import { Prisma } from "@utils/prisma";

/**
 * Will fetch an existing authentication session stored in the database.
 * @param {string} state The authentication state string that is specific to that session.
 * @param {boolean} waitingOnly Optional: Whether or not to find the session only if it's incomplete.
 */
export const FetchAuthSession = async (
    state: string,
    waitingOnly?: boolean
) => {
    try {
        return await Prisma.linkingSession.findFirst({
            where: {
                stateId: state,
                ...(waitingOnly && { stateStatus: "Waiting" }),
            },
        });
    } catch (e) {
        console.log("Error fetching auth session: " + e);
        return null;
    }
};
