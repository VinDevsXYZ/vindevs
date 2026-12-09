import { type Message } from "discord.js";
import { container } from "@sapphire/framework";
import { getAllGuilds } from "@/services/GuildService";
import { getStaffServer } from "@/services/StaffServerService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { fetchRobloxUser } from "@/services/ProfileService/functions/Profiles/fetchRobloxUser";
import type { RoleSyncResult } from "@/services/ProfileService/Link/modules/UpdateRoles";
import {
    buildProfileCards,
    field,
} from "@/services/MessageService/Cards/buildProfileCards";
import Colours from "@utils/Colours";

type VerificationLogInput = {
    discordId: string;
    robloxId: string;
    robloxUsername?: string | null;
    robloxDisplayName?: string | null;
    guildIds?: string[] | null;
    source?: string | null;
    roleSyncResults?: RoleSyncResult[] | null;
};

export type HistoricalVerificationRecord = {
    discordId: string;
    discordUsername?: string | null;
    robloxId: string;
    robloxUsername?: string | null;
    robloxDisplayName?: string | null;
    source: string;
};

const uniqueStrings = (values: Array<string | null | undefined>) =>
    Array.from(
        new Set(
            values
                .map((value) => String(value ?? "").trim())
                .filter((value) => value.length > 0)
        )
    );

const normalizeText = (value: unknown) =>
    String(value ?? "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();

const stripFormatting = (value: unknown) =>
    String(value ?? "")
        .replace(/[`*_~]/g, "")
        .replace(/<@!?(\d{15,20})>/g, "$1")
        .trim();

const findFieldValue = (
    message: Message,
    fieldMatchers: string[]
) => {
    for (const embed of message.embeds) {
        const field = embed.fields.find((entry) => {
            const fieldName = normalizeText(entry.name);
            return fieldMatchers.some((matcher) => fieldName.includes(matcher));
        });
        if (field) {
            return field.value;
        }
    }
    return null;
};

// RoVer renders the linked account as a markdown link or a bare id; the
// canonical, collision-proof source of the Roblox id is the profile URL.
const extractRobloxIdFromProfileUrl = (value: string): string | null => {
    const match = value.match(
        /roblox\.com\/users\/(\d{1,20})/i
    );
    return match?.[1] ?? null;
};

const extractIds = (value: string, pattern: RegExp) =>
    Array.from(value.matchAll(pattern))
        .map((match) => match[1] ?? "")
        .filter((entry) => entry.length > 0);

const extractDiscordIds = (value: string) =>
    uniqueStrings(extractIds(value, /\b(\d{15,20})\b/g));

const extractRobloxIds = (value: string) =>
    uniqueStrings(extractIds(value, /\b(\d{4,20})\b/g));

const parseUsernameAfterSlash = (value: string | null | undefined) => {
    const cleaned = stripFormatting(value);
    if (!cleaned.length || /^not verified$/i.test(cleaned)) {
        return null;
    }

    const slashIndex = cleaned.indexOf("/");
    let candidate = slashIndex === -1 ? cleaned : cleaned.slice(slashIndex + 1).trim();
    if (!candidate.length || /^not verified/i.test(candidate)) {
        return null;
    }

    if (candidate.startsWith("@")) {
        candidate = candidate.slice(1).trim();
    }

    const parenIndex = candidate.indexOf("(");
    if (parenIndex > 0) {
        candidate = candidate.slice(0, parenIndex).trim();
    }

    return candidate.length ? candidate : null;
};

const parseTrailingDisplayName = (value: string | null | undefined) => {
    const cleaned = stripFormatting(value);
    const match = cleaned.match(/\(([^()]+)\)\s*$/);
    return match?.[1]?.trim() || null;
};

const extractRoverRecord = (
    message: Message
): HistoricalVerificationRecord | null => {
    const matchingEmbed = message.embeds.find((embed) => {
        const titleHaystack = normalizeText(
            `${embed.author?.name ?? ""} ${embed.title ?? ""}`.trim()
        );
        return (
            titleHaystack.includes("user updated") ||
            titleHaystack.includes("rover")
        );
    });
    if (!matchingEmbed?.fields?.length) {
        return null;
    }

    // Prefer the precisely-named fields, then fall back to looser labels
    // ("Discord"/"Roblox") that some RoVer configurations emit.
    const discordValue =
        findFieldValue(message, ["discord user", "discord account"]) ??
        findFieldValue(message, ["discord"]);
    const robloxValue =
        findFieldValue(message, [
            "roblox user",
            "roblox account",
            "new roblox account",
        ]) ?? findFieldValue(message, ["roblox"]);
    if (
        !discordValue ||
        !robloxValue ||
        /not verified|unverified|no account|none|—|–/i.test(robloxValue.trim())
    ) {
        return null;
    }

    const discordId = extractDiscordIds(stripFormatting(discordValue))[0] ?? null;
    // The profile URL is authoritative; only fall back to the first numeric
    // token when RoVer prints the id bare.
    const robloxId =
        extractRobloxIdFromProfileUrl(robloxValue) ??
        extractRobloxIds(stripFormatting(robloxValue))[0] ??
        null;
    if (!discordId || !robloxId) {
        return null;
    }

    const robloxUsername = parseUsernameAfterSlash(robloxValue);
    const robloxDisplayName = parseTrailingDisplayName(robloxValue);

    return {
        discordId,
        discordUsername: parseUsernameAfterSlash(discordValue),
        robloxId,
        robloxUsername,
        robloxDisplayName:
            robloxDisplayName && robloxDisplayName !== robloxUsername
                ? robloxDisplayName
                : null,
        source: "RoVer historical import",
    };
};

const extractVuukBotRecord = (
    message: Message
): HistoricalVerificationRecord | null => {
    const matchingEmbed = message.embeds.find((embed) => {
        const titleHaystack = normalizeText(
            [
                embed.author?.name ?? "",
                embed.title ?? "",
                embed.description ?? "",
            ].join(" ")
        );
        if (
            titleHaystack.includes("auth session") ||
            titleHaystack.includes("authentication session")
        ) {
            return false;
        }
        return (
            titleHaystack.includes("account linked") ||
            titleHaystack.includes("verification completed") ||
            titleHaystack.includes("account verified") ||
            titleHaystack.includes("linked a new roblox account")
        );
    });
    if (!matchingEmbed?.fields?.length) {
        return null;
    }

    const robloxUsername = stripFormatting(
        findFieldValue(message, ["username", "roblox username"])
    );
    const robloxIdValue = stripFormatting(
        findFieldValue(message, ["user id", "roblox id"])
    );
    const footerText = stripFormatting(matchingEmbed.footer?.text ?? "");
    const discordId =
        extractDiscordIds(`${footerText}\n${stripFormatting(message.content)}`)[0] ??
        null;
    const robloxId = extractRobloxIds(robloxIdValue)[0] ?? null;

    if (!discordId || !robloxId || !robloxUsername.length) {
        return null;
    }

    return {
        discordId,
        discordUsername: footerText
            .replace(/\(\d{15,20}\)/g, "")
            .trim() || null,
        robloxId,
        robloxUsername,
        robloxDisplayName: null,
        source: "VuukBot historical import",
    };
};

export const extractHistoricalVerificationRecord = (
    message: Message
): HistoricalVerificationRecord | null =>
    extractVuukBotRecord(message) ?? extractRoverRecord(message);

export const queueVerificationLogBroadcast = async (
    input: VerificationLogInput
) => {
    if (!input.discordId || !input.robloxId) return;

    const client = container.client;
    const [user, guilds, robloxProfile] = await Promise.all([
        client.users.fetch(input.discordId).catch(() => null),
        getAllGuilds(),
        input.robloxUsername
            ? Promise.resolve({
                  username: input.robloxUsername,
                  displayName: input.robloxDisplayName ?? input.robloxUsername,
              })
            : fetchRobloxUser(input.robloxId).then((profile: any) =>
                  profile
                      ? {
                            username:
                                profile.username ??
                                profile.name ??
                                input.robloxUsername ??
                                null,
                            displayName:
                                profile.displayName ??
                                profile.display_name ??
                                input.robloxDisplayName ??
                                profile.username ??
                                null,
                        }
                      : null
              ),
    ]);

    const targetGuildIds = new Set(
        uniqueStrings(input.guildIds ?? []).length
            ? uniqueStrings(input.guildIds ?? [])
            : guilds.map((guild) => guild.id)
    );

    const staffServer = await getStaffServer().catch(() => null);
    if (staffServer?.active) {
        // Central mode: one staff-server send instead of the per-guild
        // fan-out. Per-guild member-presence gating no longer applies, so the
        // card lists which registered guilds the member belongs to instead.
        try {
            const memberGuildLines: string[] = [];
            let memberAvatarUrl: string | undefined;
            const roleSyncLines: string[] = [];
            for (const guildRecord of guilds) {
                const guild =
                    client.guilds.cache.get(guildRecord.id) ??
                    (await client.guilds
                        .fetch(guildRecord.id)
                        .catch(() => null));
                if (!guild) continue;

                const member =
                    guild.members.cache.get(input.discordId) ??
                    (await guild.members
                        .fetch(input.discordId)
                        .catch(() => null));
                if (!member) continue;

                memberGuildLines.push(`${guild.name} (${guild.id})`);
                memberAvatarUrl =
                    memberAvatarUrl ?? member.user.displayAvatarURL();

                const roleSync = input.roleSyncResults?.find(
                    (entry) => entry.guildId === guildRecord.id
                );
                if (roleSync?.addedRoles?.length) {
                    roleSyncLines.push(
                        `${guild.name}: +${roleSync.addedRoles.join(", ")}`
                    );
                }
                if (roleSync?.removedRoles?.length) {
                    roleSyncLines.push(
                        `${guild.name}: -${roleSync.removedRoles.join(", ")}`
                    );
                }
            }

            const username = user?.username ?? input.discordId;
            const bodyFields = [
                "A Roblox account was linked successfully through the VinDevs verification flow.",
                field("Discord User", `${input.discordId} / ${username}`),
                field(
                    "Roblox User",
                    `${input.robloxId} / ${
                        robloxProfile?.username ??
                        input.robloxUsername ??
                        "Unknown"
                    }${
                        robloxProfile?.displayName &&
                        robloxProfile.displayName !== robloxProfile.username
                            ? ` (${robloxProfile.displayName})`
                            : ""
                    }`
                ),
                field("Origin", input.source?.trim() || "Automatic"),
                field(
                    "Member Of",
                    memberGuildLines.length
                        ? memberGuildLines.join("\n")
                        : "Not a member of any registered guild."
                ),
            ];
            if (roleSyncLines.length) {
                bodyFields.push(field("Role Sync", roleSyncLines.join("\n")));
            }

            const cards = buildProfileCards({
                accentColor: Colours.Orange.Gold,
                title: "Verification Completed",
                thumbnailUrl: memberAvatarUrl ?? user?.displayAvatarURL(),
                thumbnailDescription: "User Profile",
                body: bodyFields,
                footer: `${username} (${input.discordId})`,
            });

            const explicitGuildIds = uniqueStrings(input.guildIds ?? []);
            const central = await sendStaffLog(
                "verification",
                { components: cards, flags: ["IsComponentsV2"] },
                {
                    sourceGuildId:
                        explicitGuildIds.length === 1
                            ? explicitGuildIds[0]
                            : null,
                }
            );
            if (central.delivered) {
                return;
            }
        } catch (error) {
            console.error(
                `Failed to send central verification log for ${input.discordId}:`,
                error
            );
        }
    }

    for (const guildRecord of guilds) {
        if (!targetGuildIds.has(guildRecord.id)) continue;
        const logChannelId = guildRecord.channelDirectory?.verificationLogs;
        if (!logChannelId) continue;

        try {
            const guild =
                client.guilds.cache.get(guildRecord.id) ??
                (await client.guilds.fetch(guildRecord.id).catch(() => null));
            if (!guild) continue;

            const member =
                guild.members.cache.get(input.discordId) ??
                (await guild.members.fetch(input.discordId).catch(() => null));
            if (!member) continue;

            const channel =
                guild.channels.cache.get(logChannelId) ??
                (await guild.channels.fetch(logChannelId).catch(() => null));
            if (!channel || !channel.isTextBased() || !("send" in channel)) {
                continue;
            }
            const sendableChannel = channel as {
                send: (input: {
                    components: unknown[];
                    flags: ["IsComponentsV2"];
                }) => Promise<unknown>;
            };
            const roleSync = input.roleSyncResults?.find(
                (entry) => entry.guildId === guildRecord.id
            );

            const bodyFields = [
                "A Roblox account was linked successfully through the VinDevs verification flow.",
                field(
                    "Discord User",
                    `${input.discordId} / ${
                        user?.username ?? member.user.username
                    }`
                ),
                field(
                    "Roblox User",
                    `${input.robloxId} / ${
                        robloxProfile?.username ??
                        input.robloxUsername ??
                        "Unknown"
                    }${
                        robloxProfile?.displayName &&
                        robloxProfile.displayName !== robloxProfile.username
                            ? ` (${robloxProfile.displayName})`
                            : ""
                    }`
                ),
                field("Origin", input.source?.trim() || "Automatic"),
            ];
            if (roleSync?.addedRoles?.length) {
                bodyFields.push(
                    field("Added Roles", roleSync.addedRoles.join(", "))
                );
            }
            if (roleSync?.removedRoles?.length) {
                bodyFields.push(
                    field("Removed Roles", roleSync.removedRoles.join(", "))
                );
            }

            const cards = buildProfileCards({
                accentColor: Colours.Orange.Gold,
                title: "Verification Completed",
                thumbnailUrl: member.user.displayAvatarURL(),
                thumbnailDescription: "User Profile",
                body: bodyFields,
                footer: `${member.user.username} (${member.id})`,
            });

            await sendableChannel.send({
                components: cards,
                flags: ["IsComponentsV2"],
            });
        } catch (error) {
            console.error(
                `Failed to send verification log for ${input.discordId} in ${guildRecord.id}:`,
                error
            );
        }
    }
};
