import { container } from "@sapphire/framework";

import { LIMITS } from "./definitions";

/**
 * Discord invite handling for network applications.
 *
 * A network application REQUIRES a working invite, for three reasons:
 *
 *   1. It is the only cheap proof the community actually exists. Anyone can
 *      type a server name; resolving an invite returns Discord's own record of
 *      the guild id, name and approximate member count.
 *   2. It is how a reviewer looks at the community before deciding.
 *   3. It is what the public directory renders as "Join".
 *
 * The resolved facts are FROZEN onto the application row at submit time, so a
 * reviewer sees what was true when it was submitted even if the invite is
 * later revoked. The member row keeps a live-ish copy that a sweep re-checks,
 * because invites expire and get deleted.
 *
 * Validation is best-effort by design: if the Discord client is not ready we
 * record `unavailable` rather than rejecting a legitimate application because
 * the bot happened to be reconnecting.
 */

export type InviteCheck = {
    ok: boolean;
    /** Bare invite code, e.g. "vindevs". */
    code: string | null;
    /** Canonical https://discord.gg/<code> form. */
    url: string | null;
    guildId: string | null;
    guildName: string | null;
    memberCount: number | null;
    /** Discord's own "Verified" badge on the server. */
    isVerified: boolean;
    /** Discord's own "Partnered" badge on the server. Not a VinDevs status. */
    isPartnered: boolean;
    iconUrl: string | null;
    bannerUrl: string | null;
    /** Human-readable failure, or null when ok. */
    error: string | null;
    /** True when we could not reach Discord at all (not the applicant's fault). */
    unavailable: boolean;
    checkedAt: Date;
};

const INVITE_HOSTS = new Set([
    "discord.gg",
    "www.discord.gg",
    "discord.com",
    "www.discord.com",
    "discordapp.com",
    "www.discordapp.com",
    "ptb.discord.com",
    "canary.discord.com",
]);

/** Discord invite codes are alphanumeric plus - and _. */
const CODE_PATTERN = /^[a-zA-Z0-9-_]{2,64}$/;

/**
 * Pull the bare code out of anything a person might paste: a full URL, a
 * `discord.gg/x` fragment, or the code on its own.
 *
 * Returns null rather than guessing when the host is not Discord, an invite
 * field that silently accepts `evil.example/discord.gg/x` is a phishing vector
 * on a page whose whole job is to send people to a server.
 */
export const parseInviteCode = (raw: string): string | null => {
    const value = raw.trim().slice(0, LIMITS.inviteUrl);
    if (!value) return null;

    // Bare code.
    if (!value.includes("/") && !value.includes(":") && !value.includes(".")) {
        return CODE_PATTERN.test(value) ? value : null;
    }

    let url: URL;
    try {
        url = new URL(value.includes("://") ? value : `https://${value}`);
    } catch {
        return null;
    }

    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (!INVITE_HOSTS.has(url.hostname.toLowerCase())) return null;

    const segments = url.pathname.split("/").filter(Boolean);
    // discord.gg/<code>  |  discord.com/invite/<code>
    const code =
        segments.length === 1
            ? segments[0]
            : segments[0]?.toLowerCase() === "invite"
              ? segments[1]
              : null;

    if (!code || !CODE_PATTERN.test(code)) return null;
    return code;
};

export const inviteUrlFromCode = (code: string) => `https://discord.gg/${code}`;

const failed = (error: string, code: string | null = null): InviteCheck => ({
    ok: false,
    code,
    url: code ? inviteUrlFromCode(code) : null,
    guildId: null,
    guildName: null,
    memberCount: null,
    isVerified: false,
    isPartnered: false,
    iconUrl: null,
    bannerUrl: null,
    error,
    unavailable: false,
    checkedAt: new Date(),
});

/**
 * Resolve an invite against Discord.
 *
 * Never throws: every failure path returns an InviteCheck with `ok: false` and
 * a message a person can act on.
 */
export const checkInvite = async (raw: string): Promise<InviteCheck> => {
    const code = parseInviteCode(raw);
    if (!code) {
        return failed(
            "That is not a Discord invite. Paste a discord.gg link, or the invite code on its own.",
        );
    }

    const client = container.client;
    if (!client?.isReady?.()) {
        return {
            ...failed("Could not reach Discord to check the invite.", code),
            unavailable: true,
        };
    }

    const invite = await client.fetchInvite(code).catch(() => null);
    if (!invite) {
        return failed(
            "Discord did not recognise that invite. It may have expired, been revoked, or be limited to a number of uses.",
            code,
        );
    }
    if (!invite.guild) {
        return failed(
            "That invite points at a group DM rather than a server.",
            code,
        );
    }

    return {
        ok: true,
        code,
        url: invite.url ?? inviteUrlFromCode(code),
        guildId: invite.guild.id,
        guildName: invite.guild.name,
        memberCount: invite.memberCount ?? null,
        isVerified: Boolean(invite.guild.verified),
        isPartnered: Boolean(invite.guild.partnered),
        iconUrl: invite.guild.iconURL({ size: 256 }) ?? null,
        bannerUrl:
            invite.guild.bannerURL({ size: 1024 }) ??
            invite.guild.splashURL({ size: 1024 }) ??
            null,
        error: null,
        unavailable: false,
        checkedAt: new Date(),
    };
};

/**
 * NO MINIMUM MEMBER COUNT.
 *
 * The legacy Discord partnership modal rejected anything under 1,000 members
 * before a human ever saw it. The network is explicitly built the other way:
 * "There is no requirement for a Guild to be large. A small but legitimate
 * development community should be able to participate." Member count is
 * recorded and shown to the reviewer as context; it is never a gate.
 */
export const MEMBER_COUNT_IS_NOT_A_GATE = true;
