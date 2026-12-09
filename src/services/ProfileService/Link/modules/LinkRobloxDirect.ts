/* Dependencies */
import { Prisma } from "@/utils/prisma";
import { logMessage } from "@utils/logger";

/* Functions */
import { UpdateRoles } from "./UpdateRoles";
import { queueVerificationLogBroadcast } from "@/services/VerificationLogService";

export type DirectLinkStatus =
    | "linked"
    | "updated"
    | "already-linked"
    | "invalid"
    | "failed";

export type DirectLinkResult = {
    discordId: string;
    robloxId: string;
    status: DirectLinkStatus;
    previousRobloxId?: string | null;
};

const isSnowflake = (value: string) => /^\d{15,20}$/.test(value);
const isRobloxId = (value: string) => /^\d{1,20}$/.test(value) && value !== "0";

/**
 * Persists a Discord↔Roblox link WITHOUT requiring a pending OAuth linking
 * session (unlike {@link UpdateAuthStatus}). This is the entry point for
 * importers/scrapers, e.g. reading a RoVer verification log, that already
 * know the verified Roblox id.
 *
 * Mirrors the durable write in the disaster-recovery flow: it upserts
 * `UserProfile.robloxId`, appends to `previousRobloxIds`, then (by default)
 * refreshes roles across every registered guild and broadcasts a verification
 * log, exactly like the live OAuth callback does.
 */
export const linkRobloxAccountDirect = async (
    discordId: string,
    robloxId: string,
    options?: {
        robloxUsername?: string | null;
        robloxDisplayName?: string | null;
        source?: string | null;
        /** Refresh roles across all registered guilds (default: true). */
        syncRoles?: boolean;
        /** Send a verification log card (default: true). */
        broadcast?: boolean;
        /** Restrict the broadcast to specific guilds; defaults to synced guilds. */
        guildIds?: string[] | null;
    }
): Promise<DirectLinkResult> => {
    const cleanDiscordId = String(discordId ?? "").trim();
    const cleanRobloxId = String(robloxId ?? "").trim();

    if (!isSnowflake(cleanDiscordId) || !isRobloxId(cleanRobloxId)) {
        return {
            discordId: cleanDiscordId,
            robloxId: cleanRobloxId,
            status: "invalid",
        };
    }

    try {
        const current = await Prisma.userProfile.findUnique({
            where: { discordId: cleanDiscordId },
            select: { robloxId: true, previousRobloxIds: true },
        });

        const previousRobloxIds = Array.isArray(current?.previousRobloxIds)
            ? current!.previousRobloxIds
            : [];

        // Nothing to change: the exact link already exists. Skip the write and
        // the broadcast so re-scanning a channel doesn't spam verification logs,
        // but still allow an optional role top-up.
        if (current?.robloxId === cleanRobloxId) {
            if (options?.syncRoles !== false) {
                void UpdateRoles(cleanDiscordId, undefined, {
                    allowDuringFailover: true,
                    profile: { robloxId: cleanRobloxId },
                });
            }
            return {
                discordId: cleanDiscordId,
                robloxId: cleanRobloxId,
                status: "already-linked",
                previousRobloxId: current?.robloxId ?? null,
            };
        }

        const updateData: {
            robloxId: string;
            previousRobloxIds?: { push: string };
        } = { robloxId: cleanRobloxId };
        if (current && !previousRobloxIds.includes(cleanRobloxId)) {
            updateData.previousRobloxIds = { push: cleanRobloxId };
        }

        await Prisma.userProfile.upsert({
            where: { discordId: cleanDiscordId },
            create: {
                discordId: cleanDiscordId,
                robloxId: cleanRobloxId,
                previousRobloxIds: [cleanRobloxId],
            },
            update: updateData,
        });

        logMessage(
            `Roblox account linked via import: ${cleanDiscordId} | ${cleanRobloxId} (${options?.source ?? "import"})`,
            "bot"
        );

        const roleSyncResults =
            options?.syncRoles !== false
                ? await UpdateRoles(cleanDiscordId, undefined, {
                      allowDuringFailover: true,
                      profile: { robloxId: cleanRobloxId },
                  }).catch(() => null)
                : null;

        if (options?.broadcast !== false) {
            void queueVerificationLogBroadcast({
                discordId: cleanDiscordId,
                robloxId: cleanRobloxId,
                robloxUsername: options?.robloxUsername ?? null,
                robloxDisplayName: options?.robloxDisplayName ?? null,
                source: options?.source ?? "RoVer import",
                guildIds:
                    options?.guildIds ??
                    roleSyncResults?.map((entry) => entry.guildId) ??
                    null,
                roleSyncResults,
            });
        }

        return {
            discordId: cleanDiscordId,
            robloxId: cleanRobloxId,
            status: current?.robloxId ? "updated" : "linked",
            previousRobloxId: current?.robloxId ?? null,
        };
    } catch (error) {
        console.error(
            `Failed to link Roblox account for ${cleanDiscordId}:`,
            error
        );
        return {
            discordId: cleanDiscordId,
            robloxId: cleanRobloxId,
            status: "failed",
        };
    }
};
