// Discord permission reads shared by the view layer.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// /activities and /announcements both ask the same question — which of this
// person's servers will Discord let them post in — and both used to answer it
// with their own copy of the bitfield test. One copy, one answer: a change to
// what "may post here" means cannot now apply to one composer and not the
// other.

import { PermissionFlagsBits } from "discord.js";
import type { WebSession } from "@/services/AuthService/sessionStore";

export type ManageableGuild = {
    id: string;
    name: string;
};

/**
 * Manage Channels, read off the permission bitfield Discord put on the
 * session's guild list rather than anything we store.
 *
 * An unparseable bitfield resolves to false. A permission we cannot read is
 * not a permission we grant, and the composer would fail at send time anyway —
 * better to not offer the server than to offer it and refuse.
 */
export const hasManageChannels = (permissions?: string | null) => {
    if (!permissions) return false;
    try {
        const bitfield = BigInt(permissions);
        return (
            (bitfield & PermissionFlagsBits.ManageChannels) ===
            PermissionFlagsBits.ManageChannels
        );
    } catch {
        return false;
    }
};

/** The servers this session may post in. Empty when signed out. */
export const manageableGuilds = (
    session: WebSession | null,
): ManageableGuild[] =>
    session
        ? (session.guilds ?? [])
              .filter((guild) => hasManageChannels(guild.permissions))
              .map((guild) => ({ id: guild.id, name: guild.name }))
        : [];
