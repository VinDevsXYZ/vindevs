/* Dependencies */
import {
    SectionBuilder,
    TextDisplayBuilder,
    ThumbnailBuilder,
} from "discord.js";

/* Functions */
import {
    fetchDiscordUser,
    fetchUserProfile,
    fetchRobloxProfile,
} from "..";

/**
 * Generates User information display.
 * @param userId The Discord User's ID.
 * @returns
 */
export const generateUserDisplay = async (
    userId: string,
    config?: {
        titleOverride?: string;
        thumbnailOverride?: string;
    }
) => {
    // Fetch Profiles
    const selectedUser = await fetchDiscordUser(userId);
    const fetchUser = await fetchUserProfile(userId, {
        includeInfractions: true,
    });
    const fetchRobloxUser = await fetchRobloxProfile(fetchUser.robloxId!);

    // Create Texts
    const titleText = new TextDisplayBuilder().setContent(
        config?.titleOverride
            ? `## ${config.titleOverride}`
            : "## User Information"
    );

    // Create Displays
    const robloxDisplay = new TextDisplayBuilder().setContent(
        [
            "**Roblox Account**",
            fetchRobloxUser
                ? `${fetchRobloxUser.name} (${fetchRobloxUser.id})`
                : "`<No Account Linked>`",
        ].join("\n")
    );
    const discordDisplay = new TextDisplayBuilder().setContent(
        [
            "**Discord Account**",
            `${selectedUser!.username} (${selectedUser!.id})`,
        ].join("\n")
    );

    // Create Section
    const userSection = new SectionBuilder()
        .addTextDisplayComponents(titleText, robloxDisplay, discordDisplay)
        .setThumbnailAccessory(
            new ThumbnailBuilder({
                description: "User Profile",
                media: {
                    url:
                        config?.thumbnailOverride ??
                        selectedUser!.displayAvatarURL(),
                },
            })
        );

    // Return Section
    return userSection;
};
