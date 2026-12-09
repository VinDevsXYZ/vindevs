/* Configs */
import Colours from "@utils/Colours";

// Dependencies
import { container } from "@sapphire/framework";
import type { UserProfile } from "@/../generated/prisma";
import {
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
    type MessageActionRowComponentBuilder,
} from "discord.js";

// Functions
import {
    fetchProfile,
    fetchRobloxThumbnail,
    fetchRobloxUser,
    peekRobloxUser,
} from "@services/ProfileService/functions/ProfileManager";
import {
    buildProfileCards,
    field,
} from "@/services/MessageService/Cards/buildProfileCards";

export default async function (
    discord_id: string,
    config?: {
        titleOverride?: string;
        colorOverride?: number;
        buttonsEnabled?: boolean;
        prioritizeDiscordProfile?: boolean;
        profile?: Pick<UserProfile, "robloxId"> | null;
        additionalRows?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
    }
) {
    try {
        // Client
        const Client = container.client;

        const [fetchUser, getProfile] = await Promise.all([
            Client.users.cache.get(discord_id) ?? Client.users.fetch(discord_id),
            config?.profile
                ? Promise.resolve(config.profile)
                : fetchProfile(discord_id),
        ]);

        const cachedRobloxProfile =
            getProfile.robloxId != null
                ? await peekRobloxUser(String(getProfile.robloxId))
                : null;
        const getRobloxProfile =
            config?.prioritizeDiscordProfile === true
                ? cachedRobloxProfile
                : await fetchRobloxUser(getProfile.robloxId);
        const thumbnailHeadshot =
            config?.prioritizeDiscordProfile || !getRobloxProfile?.id
                ? null
                : await fetchRobloxThumbnail(String(getRobloxProfile.id));
        const robloxAccountLabel = getProfile?.robloxId
            ? getRobloxProfile
                ? `${getRobloxProfile.name} (${getRobloxProfile.id})`
                : `Roblox ID ${getProfile.robloxId}`
            : "`<No Account Linked>`";

        // Body Fields
        const bodyFields = [
            field("Roblox Account", robloxAccountLabel),
            field("Discord Account", `${fetchUser.username} (${fetchUser.id})`),
        ];

        // Controls
        const controlRows: ActionRowBuilder<MessageActionRowComponentBuilder>[] =
            [];
        if (config?.buttonsEnabled) {
            const robloxVisitButton = new ButtonBuilder()
                .setLabel("Visit Roblox Profile")
                .setURL(
                    `https://www.roblox.com/users/${
                        getRobloxProfile?.id ?? "1"
                    }/profile`
                )
                .setDisabled(!getProfile?.robloxId)
                .setStyle(ButtonStyle.Link);
            const discordVisitButton = new ButtonBuilder()
                .setLabel("Visit Discord Profile")
                .setURL(`https://discord.com/users/${fetchUser.id}`)
                .setStyle(ButtonStyle.Link);

            controlRows.push(
                new ActionRowBuilder<ButtonBuilder>().addComponents(
                    robloxVisitButton,
                    discordVisitButton
                ) as ActionRowBuilder<MessageActionRowComponentBuilder>
            );
        }
        if (config?.additionalRows?.length) {
            controlRows.push(...config.additionalRows);
        }

        // Build Cards
        return buildProfileCards({
            accentColor: config?.colorOverride ?? Colours.Orange.Gold,
            title: config?.titleOverride ?? "User Information",
            thumbnailUrl:
                thumbnailHeadshot && !config?.prioritizeDiscordProfile
                    ? thumbnailHeadshot
                    : fetchUser.displayAvatarURL(),
            thumbnailDescription: "User Profile",
            body: bodyFields,
            controls: controlRows,
        });
    } catch (e) {
        console.error("Failed to generate link container: ", e);
        return null;
    }
}
