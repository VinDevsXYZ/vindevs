import type { Request, Response } from "express";
import Configuration from "@/Configuration";
import { Prisma } from "@utils/prisma";
import { container } from "@sapphire/framework";

type DonationRoleDefinition = {
    threshold: number;
    roleId: string;
};

const parseDonationRoleMap = (value: string | null): DonationRoleDefinition[] => {
    if (!value) return [];

    try {
        const parsed = JSON.parse(value) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return [];
        }

        const entries = Object.entries(parsed as Record<string, unknown>)
            .map(([thresholdRaw, roleIdRaw]) => {
                const threshold = Number.parseInt(thresholdRaw, 10);
                const roleId = String(roleIdRaw ?? "").trim();
                if (!Number.isFinite(threshold) || threshold <= 0 || !roleId) {
                    return null;
                }
                return { threshold, roleId };
            })
            .filter((entry): entry is DonationRoleDefinition => Boolean(entry))
            .sort((a, b) => a.threshold - b.threshold);

        return entries;
    } catch {
        return [];
    }
};

const resolveDiscordTag = (user: {
    username: string;
    discriminator?: string;
}) => {
    if (user.discriminator && user.discriminator !== "0") {
        return `${user.username}#${user.discriminator}`;
    }
    return `@${user.username}`;
};

const readBearerToken = (header: string | undefined) => {
    if (!header) return null;
    const [scheme, token] = header.split(" ");
    if (!scheme || !token) return null;
    if (scheme.toLowerCase() !== "bearer") return null;
    return token.trim() || null;
};

const donationRoleMap = parseDonationRoleMap(
    Configuration.thirdParty.robloxDonations.roleMap
);
const RECEIPT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const processedReceiptCache = new Map<string, number>();

const pruneReceiptCache = () => {
    const now = Date.now();
    for (const [receiptId, expiresAt] of processedReceiptCache.entries()) {
        if (expiresAt <= now) {
            processedReceiptCache.delete(receiptId);
        }
    }
};

const fetchRobloxAvatar = async (robloxUserId: number) => {
    try {
        const response = await fetch(
            `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(
                String(robloxUserId)
            )}&size=420x420&format=Png&isCircular=true`
        );
        if (!response.ok) return null;
        const payload = (await response.json().catch(() => null)) as
            | { data?: Array<{ imageUrl?: string | null }> }
            | null;
        const imageUrl = payload?.data?.[0]?.imageUrl;
        return typeof imageUrl === "string" && imageUrl.length ? imageUrl : null;
    } catch {
        return null;
    }
};

const assignDonationRoles = async ({
    discordId,
    total,
    previousTotal,
}: {
    discordId: string;
    total: number;
    previousTotal: number;
}) => {
    const guildId = Configuration.thirdParty.robloxDonations.roleGuildId;
    const qualified = donationRoleMap.filter((entry) => total >= entry.threshold);
    const crossed = donationRoleMap.filter(
        (entry) => previousTotal < entry.threshold && total >= entry.threshold
    );

    const result = {
        qualifiedRoleIds: qualified.map((entry) => entry.roleId),
        crossedRoleIds: crossed.map((entry) => entry.roleId),
        grantedRoleIds: [] as string[],
        missingRoleIds: [] as string[],
        guildFound: false,
        memberFound: false,
    };

    if (!guildId || !qualified.length) {
        return result;
    }

    const guild =
        container.client.guilds.cache.get(guildId) ??
        (await container.client.guilds.fetch(guildId).catch(() => null));
    if (!guild) {
        return result;
    }
    result.guildFound = true;

    const member =
        guild.members.cache.get(discordId) ??
        (await guild.members.fetch(discordId).catch(() => null));
    if (!member) {
        return result;
    }
    result.memberFound = true;

    for (const entry of qualified) {
        const role =
            guild.roles.cache.get(entry.roleId) ??
            (await guild.roles.fetch(entry.roleId).catch(() => null));
        if (!role) {
            result.missingRoleIds.push(entry.roleId);
            continue;
        }
        if (member.roles.cache.has(role.id)) continue;

        try {
            await member.roles.add(role);
            result.grantedRoleIds.push(role.id);
        } catch (error) {
            console.error(
                "Failed to grant Roblox donation role:",
                {
                    guildId,
                    discordId,
                    roleId: role.id,
                },
                error
            );
        }
    }

    return result;
};

const postDonationWebhook = async ({
    robloxUserId,
    robloxUsername,
    robloxDisplayName,
    amount,
    total,
    previousTotal,
    donatedAtUnix,
    receiptId,
    linkedDiscordId,
    linkedDiscordTag,
    linkedDiscordAvatarUrl,
    robloxAvatarUrl,
    roleResult,
}: {
    robloxUserId: number;
    robloxUsername: string;
    robloxDisplayName: string;
    amount: number;
    total: number;
    previousTotal: number;
    donatedAtUnix: number;
    receiptId: string;
    linkedDiscordId: string | null;
    linkedDiscordTag: string | null;
    linkedDiscordAvatarUrl: string | null;
    robloxAvatarUrl: string | null;
    roleResult: Awaited<ReturnType<typeof assignDonationRoles>>;
}) => {
    const webhookUrl = Configuration.thirdParty.robloxDonations.discordWebhookUrl;
    if (!webhookUrl) {
        throw new Error("ROBLOX_DONATION_DISCORD_WEBHOOK_URL is not configured.");
    }

    const mentionRoles = (roleIds: string[]) =>
        roleIds.length ? roleIds.map((id) => `<@&${id}>`).join(", ") : "None";
    const donationTime = `<t:${donatedAtUnix}:F> (<t:${donatedAtUnix}:R>)`;

    const roleLines: string[] = [];
    if (roleResult.crossedRoleIds.length) {
        roleLines.push(`Unlocked: ${mentionRoles(roleResult.crossedRoleIds)}`);
    }
    if (roleResult.grantedRoleIds.length) {
        roleLines.push(`Granted now: ${mentionRoles(roleResult.grantedRoleIds)}`);
    }
    if (roleResult.qualifiedRoleIds.length && !roleResult.grantedRoleIds.length) {
        roleLines.push(`Already qualified: ${mentionRoles(roleResult.qualifiedRoleIds)}`);
    }
    if (!roleResult.qualifiedRoleIds.length) {
        roleLines.push("No donation role threshold reached yet.");
    }
    if (linkedDiscordId && !roleResult.memberFound) {
        roleLines.push("Linked Discord account is not in the configured guild.");
    }
    if (roleResult.missingRoleIds.length) {
        roleLines.push(`Missing role IDs: ${roleResult.missingRoleIds.join(", ")}`);
    }

    const discordProfile =
        linkedDiscordId && linkedDiscordTag
            ? `<@${linkedDiscordId}> (${linkedDiscordTag})\nhttps://discord.com/users/${linkedDiscordId}`
            : linkedDiscordId
            ? `<@${linkedDiscordId}>\nhttps://discord.com/users/${linkedDiscordId}`
            : "No linked Discord profile found in VinDevs.";

    const embedColor =
        amount >= 10_000
            ? 0xffbf00
            : amount >= 1_000
            ? 0xff8f40
            : amount >= 250
            ? 0x5fe3c5
            : 0x5865f2;

    const payload = {
        username: "VinDevs Donations",
        avatar_url: linkedDiscordAvatarUrl ?? undefined,
        allowed_mentions: {
            parse: ["users", "roles"],
        },
        embeds: [
            {
                title: "New Roblox Donation Received",
                description: `Thanks **${robloxDisplayName}** (@${robloxUsername}) for donating **R$${amount.toLocaleString(
                    "en-US"
                )}**.`,
                color: embedColor,
                url: `https://www.roblox.com/users/${robloxUserId}/profile`,
                thumbnail: robloxAvatarUrl ? { url: robloxAvatarUrl } : undefined,
                fields: [
                    {
                        name: "Roblox",
                        value: `${robloxDisplayName} (@${robloxUsername})\nID: \`${robloxUserId}\`\nhttps://www.roblox.com/users/${robloxUserId}/profile`,
                        inline: false,
                    },
                    {
                        name: "Linked Discord",
                        value: discordProfile,
                        inline: false,
                    },
                    {
                        name: "Donation",
                        value: `Amount: **R$${amount.toLocaleString(
                            "en-US"
                        )}**\nPrevious total: **R$${previousTotal.toLocaleString(
                            "en-US"
                        )}**\nNew total: **R$${total.toLocaleString("en-US")}**`,
                        inline: false,
                    },
                    {
                        name: "Role Automation",
                        value: roleLines.join("\n"),
                        inline: false,
                    },
                    {
                        name: "Donation Time",
                        value: donationTime,
                        inline: false,
                    },
                ],
                footer: {
                    text: `Receipt: ${receiptId || "N/A"} | RobloxUserId:${robloxUserId}`,
                },
                timestamp: new Date(donatedAtUnix * 1000).toISOString(),
            },
        ],
    };

    const response = await fetch(webhookUrl, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
    });

    if (!response.ok) {
        const reason = await response.text().catch(() => "unknown");
        throw new Error(`Donation webhook request failed (${response.status}): ${reason}`);
    }
};

export async function POST(req: Request, res: Response) {
    const configuredToken = Configuration.thirdParty.robloxDonations.endpointSecret;
    if (!configuredToken) {
        return res.status(503).json({
            success: false,
            error: "Roblox donation integration is not configured.",
        });
    }

    const bearerToken = readBearerToken(req.headers.authorization);
    if (!bearerToken || bearerToken !== configuredToken) {
        return res.status(401).json({
            success: false,
            error: "Unauthorized Roblox donation request.",
        });
    }

    const robloxUserId = Number(req.body?.robloxUserId);
    const amount = Number(req.body?.amount);
    const total = Number(req.body?.total);
    const previousTotalRaw = Number(req.body?.previousTotal);
    const previousTotal = Number.isFinite(previousTotalRaw)
        ? Math.max(0, previousTotalRaw)
        : Math.max(0, total - amount);
    const donatedAtRaw = Number(req.body?.donatedAtUnix);
    const donatedAtUnix = Number.isFinite(donatedAtRaw) && donatedAtRaw > 0
        ? Math.floor(donatedAtRaw)
        : Math.floor(Date.now() / 1000);

    if (!Number.isFinite(robloxUserId) || robloxUserId <= 0) {
        return res.status(400).json({
            success: false,
            error: "Invalid robloxUserId.",
        });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({
            success: false,
            error: "Invalid donation amount.",
        });
    }
    if (!Number.isFinite(total) || total < amount) {
        return res.status(400).json({
            success: false,
            error: "Invalid donation total.",
        });
    }

    const robloxIdString = String(Math.floor(robloxUserId));
    const robloxUsernameRaw = String(req.body?.robloxUsername ?? "").trim();
    const robloxDisplayNameRaw = String(req.body?.robloxDisplayName ?? "").trim();
    const robloxUsername = robloxUsernameRaw || robloxIdString;
    const robloxDisplayName = robloxDisplayNameRaw || robloxUsername;
    const receiptId = String(req.body?.receiptId ?? "").trim();

    if (receiptId) {
        pruneReceiptCache();
        if (processedReceiptCache.has(receiptId)) {
            return res.json({
                success: true,
                duplicate: true,
            });
        }
    }

    try {
        const linkedProfile = await Prisma.userProfile.findFirst({
            where: {
                OR: [
                    { robloxId: robloxIdString },
                    { previousRobloxIds: { has: robloxIdString } },
                ],
            },
            select: {
                discordId: true,
            },
        });

        const linkedDiscordId = linkedProfile?.discordId ?? null;
        const linkedDiscordUser = linkedDiscordId
            ? container.client.users.cache.get(linkedDiscordId) ??
              (await container.client.users.fetch(linkedDiscordId).catch(() => null))
            : null;
        const linkedDiscordTag = linkedDiscordUser
            ? resolveDiscordTag({
                  username: linkedDiscordUser.username,
                  discriminator: linkedDiscordUser.discriminator,
              })
            : null;
        const linkedDiscordAvatarUrl = linkedDiscordUser
            ? linkedDiscordUser.displayAvatarURL({ size: 256 })
            : null;

        const roleResult = linkedDiscordId
            ? await assignDonationRoles({
                  discordId: linkedDiscordId,
                  total,
                  previousTotal,
              })
            : {
                  qualifiedRoleIds: [],
                  crossedRoleIds: [],
                  grantedRoleIds: [],
                  missingRoleIds: [],
                  guildFound: false,
                  memberFound: false,
              };

        const robloxAvatarUrl = await fetchRobloxAvatar(robloxUserId);

        await postDonationWebhook({
            robloxUserId,
            robloxUsername,
            robloxDisplayName,
            amount,
            total,
            previousTotal,
            donatedAtUnix,
            receiptId,
            linkedDiscordId,
            linkedDiscordTag,
            linkedDiscordAvatarUrl,
            robloxAvatarUrl,
            roleResult,
        });

        if (receiptId) {
            processedReceiptCache.set(receiptId, Date.now() + RECEIPT_CACHE_TTL_MS);
        }

        return res.json({
            success: true,
            linkedDiscordId,
            roleResult,
        });
    } catch (error) {
        console.error("Failed to process Roblox donation event:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to process donation event.",
        });
    }
}
