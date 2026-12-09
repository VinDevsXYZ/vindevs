/**
 * /profile/premium-management — the private voice room and its access lists.
 *
 * Both lists are filtered to guilds the SESSION is actually in before they
 * reach the model. A premium voice host, or a room, in a guild the reader has
 * no membership of is not theirs to see named, and a template that merely
 * declined to list it would still have shipped the name.
 */

export type PremiumVoiceHostOption = {
    id: string;
    name: string;
    bitrateKbps: number;
};

export type PremiumVoiceRoomOption = {
    id: string;
    guildId: string;
    ownerId: string;
    name: string;
    archivedAt: string | null;
    /** "Room name (Guild) - You", already assembled. */
    label: string;
    isOwner: boolean;
};

export type PremiumManagementViewData = {
    premium: {
        active: boolean;
        /** ISO, for the shell's experience chrome. */
        expiresAt: string | null;
        /** Human label for the page itself. */
        expiryLabel: string;
    };
    balances: { vinyls: number; vinTokens: number };
    hosts: PremiumVoiceHostOption[];
    rooms: PremiumVoiceRoomOption[];
    defaultBitrateKbps: number;
    /** "Guild A, Guild B", or "Not configured". */
    voiceHostLabel: string;
    joinVinDevsHref: string;
};
