/* Dependencies */
import { Prisma } from "@utils/prisma";

/* Functions */
import { logMessage } from "@utils/logger";

/**
 * Will remove the user's Roblox Account.
 */
export const Unlink = async (userId: string) => {
    const updatedEntry = await Prisma.userProfile.upsert({
        where: {
            discordId: userId,
        },
        create: {
            discordId: userId,
            robloxId: null,
        },
        update: {
            robloxId: null,
        },
    });

    await Prisma.linkingSession.deleteMany({
        where: {
            discordId: userId,
            stateStatus: "Waiting",
        },
    });

    // Log Passtrhough
    logMessage(`Unlinked user's Roblox account: ${userId}`, "bot");

    // Return Entry
    return updatedEntry;
};
