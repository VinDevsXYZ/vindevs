/* Configs */
import Colours from "@utils/Colours";
import Configuration from "@/Configuration";
import env from "@/utils/env";

/* Dependencies */
import { Prisma } from "@utils/prisma";
import { container } from "@sapphire/framework";
import { EmbedBuilder } from "discord.js";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";

/** ## Alt Detection System
 * Comprehensive system to detect potential alternative accounts based on shared data
 */

/** ## Create Sus Log
 * Will check the alts for a user and send a sus log.
 */
export const createSuslog = async (discord_id: string) => {
    try {
        const botClient = container.client;

        const altAccounts = await findPotentialAltAccounts(discord_id);
        if (altAccounts.totalMatches === 0) {
            return null;
        }

        const homeUserObject =
            botClient.users.cache.find((u) => u.id === discord_id) ||
            (await botClient.users.fetch(discord_id));

        const formattedAltAccounts = await Promise.all(
            altAccounts.potentialAlts.map(async (alt) => {
                const userObject =
                    botClient.users.cache.find((u) => u.id === alt.discordId) ||
                    (await botClient.users.fetch(alt.discordId));

                const formattedString = `~ ${userObject.username} (${userObject.id})`;
                return formattedString;
            })
        );

        const altEmbed = new EmbedBuilder()
            .setTitle(null)
            .setAuthor({
                name: `${homeUserObject.username} (${homeUserObject.id})`,
                iconURL: homeUserObject.displayAvatarURL(),
            })
            .setColor(Colours.Red.Candy_Apple)
            .setDescription("This user has been found to have alt accounts.")
            .addFields({
                name: "Discord Accounts",
                value: formattedAltAccounts.join("\n"),
            });

        const central = await sendStaffLog(
            "altDetection",
            { embeds: [altEmbed] },
            {
                sourceGuildId: Configuration.discordApp.servers.main ?? null,
            }
        );
        if (central.delivered) {
            return null;
        }

        const suslogChannelId = env.channels.susLogging;
        if (!suslogChannelId) {
            throw new Error("susLogging channel is not configured.");
        }
        const suslogChannel =
            botClient.channels.cache.find((c) => c.id === suslogChannelId) ||
            (await botClient.channels.fetch(suslogChannelId));
        if (!suslogChannel || !suslogChannel.isSendable()) {
            throw new Error("suslogChannel does not exist.");
        }

        return await suslogChannel.send({
            embeds: [altEmbed],
        });
    } catch (e) {
        console.error("Failed to create sus log: ", e);
        return null;
    }
};

/** ## Find Potential Alt Accounts
 * Finds all profiles that share any identifiers with the given profile
 * @param {string} discord_id The Discord ID to check for potential alts
 * @returns {Promise<AltDetectionResult>} Object containing potential alts and match details
 */
export const findPotentialAltAccounts = async (
    discord_id: string
): Promise<AltDetectionResult> => {
    try {
        // Get the target profile with all relevant data
        const targetProfile = await Prisma.userProfile.findUnique({
            where: { discordId: discord_id },
            select: {
                discordId: true,
                robloxId: true,
                ipAddress: true,
                previousRobloxIds: true,
                previousIpAddresses: true,
                userAgentHash: true,
                previousUserAgentHashes: true,
            },
        });

        if (!targetProfile) {
            return { potentialAlts: [], totalMatches: 0, matchDetails: [] };
        }

        // Collect all identifiers associated with this profile
        const allRobloxIds = [
            targetProfile.robloxId,
            ...(targetProfile.previousRobloxIds ?? []),
        ].filter((value): value is string => Boolean(value));
        const allIpAddresses = [
            targetProfile.ipAddress,
            ...(targetProfile.previousIpAddresses ?? []),
        ].filter((value): value is string => Boolean(value));

        // Find profiles that share any identifiers
        const potentialAlts = await Prisma.userProfile.findMany({
            where: {
                AND: [
                    { discordId: { not: discord_id } }, // Exclude the original profile
                    {
                        OR: [
                            { robloxId: { in: allRobloxIds } },
                            { ipAddress: { in: allIpAddresses } },
                            { previousRobloxIds: { hasSome: allRobloxIds } },
                            { previousIpAddresses: { hasSome: allIpAddresses } },
                        ],
                    },
                ],
            },
            select: {
                discordId: true,
                robloxId: true,
                ipAddress: true,
                previousRobloxIds: true,
                previousIpAddresses: true,
                userAgentHash: true,
                previousUserAgentHashes: true,
            },
        });

        // Analyze matches and calculate confidence scores
        const matchDetails = potentialAlts.map((profile) =>
            analyzeProfileMatch(
                targetProfile,
                profile,
                allRobloxIds,
                allIpAddresses
            )
        );

        // Sort by confidence score (highest first)
        matchDetails.sort((a, b) => b.confidenceScore - a.confidenceScore);

        return {
            potentialAlts,
            totalMatches: potentialAlts.length,
            matchDetails,
        };
    } catch (error) {
        console.error("Error in alt detection:", error);
        return { potentialAlts: [], totalMatches: 0, matchDetails: [] };
    }
};

/** ## Analyze Profile Match
 * Analyzes the similarity between two profiles and calculates a confidence score
 * @param {any} targetProfile The original profile
 * @param {any} suspectProfile The potentially related profile
 * @param {string[]} allRobloxIds All Roblox IDs associated with target
 * @param {string[]} allIpAddresses All IP addresses associated with target
 * @returns {ProfileMatchAnalysis} Detailed analysis of the match
 */
const analyzeProfileMatch = (
    targetProfile: any,
    suspectProfile: any,
    allRobloxIds: string[],
    allIpAddresses: string[]
): ProfileMatchAnalysis => {
    const matches: MatchType[] = [];
    let confidenceScore = 0;

    // Check current Roblox ID matches
    if (
        suspectProfile.robloxId &&
        allRobloxIds.includes(suspectProfile.robloxId)
    ) {
        matches.push({
            type: "current_roblox_id",
            value: suspectProfile.robloxId,
            weight: 8, // High weight for current ID match
        });
        confidenceScore += 8;
    }

    // Check current IP address matches
    if (
        suspectProfile.ipAddress &&
        allIpAddresses.includes(suspectProfile.ipAddress)
    ) {
        matches.push({
            type: "current_ip_address",
            value: suspectProfile.ipAddress,
            weight: 6, // Medium-high weight for current IP
        });
        confidenceScore += 6;
    }

    // Check previous Roblox ID matches
    const sharedPreviousRoblox = suspectProfile.previousRobloxIds.filter(
        (id: string) => allRobloxIds.includes(id)
    );
    sharedPreviousRoblox.forEach((id: string) => {
        matches.push({
            type: "previous_roblox_id",
            value: id,
            weight: 5, // Medium weight for historical data
        });
        confidenceScore += 5;
    });

    // Check previous IP address matches
    const sharedPreviousIps = suspectProfile.previousIpAddresses.filter(
        (ip: string) => allIpAddresses.includes(ip)
    );
    sharedPreviousIps.forEach((ip: string) => {
        matches.push({
            type: "previous_ip_address",
            value: ip,
            weight: 3, // Lower weight for historical IP data
        });
        confidenceScore += 3;
    });

    // Calculate risk level based on confidence score
    let riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    if (confidenceScore >= 12) riskLevel = "CRITICAL";
    else if (confidenceScore >= 8) riskLevel = "HIGH";
    else if (confidenceScore >= 5) riskLevel = "MEDIUM";
    else riskLevel = "LOW";

    return {
        suspectDiscordId: suspectProfile.discordId,
        matches,
        confidenceScore,
        riskLevel,
        matchCount: matches.length,
    };
};

/** ## Get Alt Detection Summary
 * Gets a summary of alt detection for multiple users
 * @param {string[]} discord_ids Array of Discord IDs to check
 * @returns {Promise<AltDetectionSummary>} Summary of all alt detections
 */
export const getAltDetectionSummary = async (
    discord_ids: string[]
): Promise<AltDetectionSummary> => {
    const results: { [key: string]: AltDetectionResult } = {};
    const allSuspects = new Set<string>();
    let totalConnections = 0;

    for (const discord_id of discord_ids) {
        const result = await findPotentialAltAccounts(discord_id);
        results[discord_id] = result;
        totalConnections += result.totalMatches;

        result.potentialAlts.forEach((alt) => allSuspects.add(alt.discordId));
    }

    return {
        results,
        totalSuspects: allSuspects.size,
        totalConnections,
        checkedProfiles: discord_ids.length,
    };
};

/** ## Check Cross-Account Links
 * Finds all interconnected profiles in a network of potential alts
 * @param {string} discord_id Starting Discord ID
 * @param {number} maxDepth Maximum depth to search (default: 2)
 * @returns {Promise<AltNetwork>} Network of connected accounts
 */
export const checkCrossAccountLinks = async (
    discord_id: string,
    maxDepth: number = 2
): Promise<AltNetwork> => {
    const visited = new Set<string>();
    const network: AltNetworkNode[] = [];
    const queue: { id: string; depth: number }[] = [
        { id: discord_id, depth: 0 },
    ];

    while (queue.length > 0) {
        const { id, depth } = queue.shift()!;

        if (visited.has(id) || depth > maxDepth) continue;
        visited.add(id);

        const altResult = await findPotentialAltAccounts(id);

        const node: AltNetworkNode = {
            discordId: id,
            depth,
            connections: altResult.matchDetails,
            isOriginal: id === discord_id,
        };

        network.push(node);

        // Add connected accounts to queue for next depth level
        if (depth < maxDepth) {
            altResult.potentialAlts.forEach((alt) => {
                if (!visited.has(alt.discordId)) {
                    queue.push({ id: alt.discordId, depth: depth + 1 });
                }
            });
        }
    }

    return {
        originalId: discord_id,
        network,
        totalAccounts: network.length,
        maxDepthReached: Math.max(...network.map((n) => n.depth)),
    };
};

/* Type Definitions for Alt Detection */
export type UserProfileAlt = {
    discordId: string;
    robloxId: string | null;
    ipAddress: string | null;
    previousRobloxIds: string[];
    previousIpAddresses: string[];
    userAgentHash?: string | null;
    previousUserAgentHashes?: string[];
};

export type MatchType = {
    type:
        | "current_roblox_id"
        | "current_ip_address"
        | "current_user_agent"
        | "previous_roblox_id"
        | "previous_ip_address"
        | "previous_user_agent";
    value: string;
    weight: number;
};

export type ProfileMatchAnalysis = {
    suspectDiscordId: string;
    matches: MatchType[];
    confidenceScore: number;
    riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    matchCount: number;
};

export type AltDetectionResult = {
    potentialAlts: UserProfileAlt[];
    totalMatches: number;
    matchDetails: ProfileMatchAnalysis[];
};

export type AltDetectionSummary = {
    results: { [key: string]: AltDetectionResult };
    totalSuspects: number;
    totalConnections: number;
    checkedProfiles: number;
};

export type AltNetworkNode = {
    discordId: string;
    depth: number;
    connections: ProfileMatchAnalysis[];
    isOriginal: boolean;
};

export type AltNetwork = {
    originalId: string;
    network: AltNetworkNode[];
    totalAccounts: number;
    maxDepthReached: number;
};
