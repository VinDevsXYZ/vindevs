// View model for /profile/premium-management — the private voice room.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// BOTH LISTS ARE FILTERED TO THE SESSION'S GUILDS before they enter the model.
// `getPremiumVoiceHosts` returns every configured host and
// `listPremiumVoiceRoomsForUser` can return a room in a guild the reader has
// since left; naming either one to someone with no membership leaks a guild
// name and a room name. The old page filtered in the same place, and this is
// the note that keeps it there rather than drifting into a template.

import Configuration from "@/Configuration";
import { getExperienceSnapshot } from "@/services/ExperienceService";
import { getPremiumVoiceHosts } from "@/services/GuildService";
import { listPremiumVoiceRoomsForUser } from "@/services/PremiumService";
import type {
    PremiumManagementViewData,
    PremiumVoiceHostOption,
    PremiumVoiceRoomOption,
} from "@contracts/premium-management";
import type { ViewContext, ViewResult } from "../_types";

const DEFAULT_BITRATE_KBPS = 64;

const formatDate = (value: Date | string | null) => {
    if (!value) return "Not scheduled";
    const parsed = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(parsed.getTime())) return "Not scheduled";
    return parsed.toLocaleDateString("en-US");
};

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<PremiumManagementViewData>> => {
    if (!ctx.session)
        return {
            kind: "redirect",
            location: "/login/start?next=/profile/premium-management",
        };

    const { session } = ctx;
    const userId = session.user.id;
    const [experience, voiceHosts, voiceRooms] = await Promise.all([
        getExperienceSnapshot(userId).catch(() => null),
        getPremiumVoiceHosts().catch(() => []),
        listPremiumVoiceRoomsForUser(userId).catch(() => []),
    ]);

    // The snapshot predates premium living on it, so these reads are not on its
    // published type.
    const premium = (
        experience as {
            premium?: {
                active?: boolean;
                expiresAt?: string | null;
                premiumExpiresAt?: string | null;
            };
        } | null
    )?.premium;
    const premiumExpiresAt =
        premium?.expiresAt ?? premium?.premiumExpiresAt ?? null;

    const sessionGuildIds = new Set(
        (session.guilds ?? []).map((guild) => guild.id),
    );
    const guildNames = new Map(
        (session.guilds ?? []).map((guild) => [guild.id, guild.name]),
    );

    const hosts: PremiumVoiceHostOption[] = voiceHosts
        .filter((host) => sessionGuildIds.has(host.guildId))
        .map((host) => ({
            id: host.guildId,
            name: host.name,
            bitrateKbps: Number.isFinite(host.bitrate as number)
                ? Math.round(Number(host.bitrate) / 1000)
                : DEFAULT_BITRATE_KBPS,
        }));

    const rooms: PremiumVoiceRoomOption[] = voiceRooms
        .filter((room) => sessionGuildIds.has(room.guildId))
        .map((room) => {
            const guildName = guildNames.get(room.guildId) ?? room.guildId;
            const isOwner = room.ownerId === userId;
            return {
                id: room.id,
                guildId: room.guildId,
                ownerId: room.ownerId,
                name: room.name,
                archivedAt: room.archivedAt
                    ? new Date(room.archivedAt).toISOString()
                    : null,
                label: `${room.name} (${guildName})${isOwner ? " - You" : ""}`,
                isOwner,
            };
        });

    return {
        kind: "view",
        envelope: {
            shell: {
                // Profile carries its own section nav and tab bar; the
                // marketing footer repeated the header's destinations a third
                // time.
                chrome: "app",
                title: "Premium management",
                navActive: "/profile",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                premium: {
                    active: Boolean(premium?.active),
                    expiresAt: premiumExpiresAt
                        ? new Date(premiumExpiresAt).toISOString()
                        : null,
                    expiryLabel: formatDate(premiumExpiresAt),
                },
                balances: {
                    vinyls: experience?.vinyls ?? 0,
                    vinTokens: experience?.vinTokens ?? 0,
                },
                hosts,
                rooms,
                defaultBitrateKbps:
                    hosts[0]?.bitrateKbps ?? DEFAULT_BITRATE_KBPS,
                voiceHostLabel: hosts.length
                    ? hosts.map((host) => host.name).join(", ")
                    : "Not configured",
                joinVinDevsHref:
                    Configuration.discordApp.invites.vinDevs ?? "/join/vindevs",
            },
        },
    };
};

export default load;
