/* Dependencies */
import { Prisma } from "@utils/prisma";
import { pseudonymizeIdentifier } from "@/community/privacy";

/* Functions */
import { logMessage } from "@utils/logger";

/**
 * Will fetch an existing authentication session stored in the database.
 * @param {string} discord_id The Discord ID User to set the authentication data to.
 * @param {string} roblox_id The Roblox ID to set in the Discord User's profile.
 * @param {string} ip_address The IP Address to link.
 */
export const UpdateAuthStatus = async (
    discord_id: string,
    roblox_id: string,
    ip_address: string,
    state_id?: string,
) => {
    const ipData = pseudonymizeIdentifier(ip_address);
    const ipHash = ipData.hash || ip_address;

    // Update Link Status & Data
    const updatedLink = await Prisma.linkingSession.updateMany({
        where: {
            ...(state_id
                ? {
                      stateId: state_id,
                  }
                : {
                      discordId: discord_id,
                      stateStatus: "Waiting",
                  }),
        },
        data: {
            robloxId: roblox_id,
            stateStatus: "Complete",
        },
    });
    if (updatedLink.count < 1) {
        throw new Error(
            "No pending linking session matched the returned Roblox state.",
        );
    }

    // Get User Profile
    const currentProfile = await Prisma.userProfile.findUnique({
        where: {
            discordId: discord_id,
        },
        select: {
            previousRobloxIds: true,
            previousIpAddresses: true,
            ipAddressEncrypted: true,
            previousIpAddressEncrypted: true,
        },
    });

    // Prepare Update Data
    const updateData: any = {
        robloxId: roblox_id,
        ipAddress: ipHash,
        ipAddressEncrypted: ipData.encrypted || null,
    };

    // Push: roblox_id
    const previousRobloxIds = Array.isArray(currentProfile?.previousRobloxIds)
        ? currentProfile.previousRobloxIds
        : [];
    const previousIpAddresses = Array.isArray(
        currentProfile?.previousIpAddresses,
    )
        ? currentProfile.previousIpAddresses
        : [];

    if (currentProfile && !previousRobloxIds.includes(roblox_id)) {
        updateData.previousRobloxIds = {
            push: roblox_id,
        };
    }

    // Push: ip_address
    if (currentProfile && ipHash && !previousIpAddresses.includes(ipHash)) {
        const previousEncrypted = currentProfile.ipAddressEncrypted ?? "";
        updateData.previousIpAddresses = {
            push: ipHash,
        };
        if (previousEncrypted) {
            updateData.previousIpAddressEncrypted = {
                push: previousEncrypted,
            };
        }
    }

    // Update or create the Discord profile so verification cannot drop into a zeroed placeholder row.
    const updatedProfile = await Prisma.userProfile.upsert({
        where: {
            discordId: discord_id,
        },
        create: {
            discordId: discord_id,
            robloxId: roblox_id,
            ipAddress: ipHash,
            ipAddressEncrypted: ipData.encrypted || null,
            previousRobloxIds: [roblox_id],
            previousIpAddresses: ipHash ? [ipHash] : [],
        },
        update: updateData,
    });

    // Log Passthrough
    logMessage(`Roblox Account Set: ${discord_id} | ${roblox_id}`, "bot");

    // Return Database Entries
    return {
        updatedLink,
        updatedProfile,
    };
};
