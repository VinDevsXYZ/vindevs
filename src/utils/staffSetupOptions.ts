// The /staff/setup form's option lists and validation sets.
//
// Shared because the GET renders from them and the write validates against
// them, and Phase 2 of docs/frontend-rebuild-plan.md splits those two across
// files: src/actions/staff/saveStaffSetup.ts does the validating, the page (and
// later the Next.js form) does the rendering. One copy, so a value that renders
// as an option is always a value the write accepts.

import type { GuildChannelDirectory } from "@/services/GuildService";
import type { AutomodCategory } from "@/services/AutomodService/types";

export const CHANNEL_FIELD_DEFINITIONS: Array<{
    key: keyof GuildChannelDirectory;
    label: string;
    description: string;
}> = [
    {
        key: "altDetection",
        label: "Alt Detection Logs",
        description: "Alerts for cross-account detections.",
    },
    {
        key: "partnershipApplications",
        label: "Partnership Applications",
        description: "Incoming partnership requests.",
    },
    {
        key: "partnershipLogs",
        label: "Partnership Logs",
        description: "Internal partnership staff logs.",
    },
    {
        key: "verificationLogs",
        label: "Verification Logs",
        description: "Roblox/Discord verification audit trail.",
    },
    {
        key: "moderationLogs",
        label: "Moderation Logs",
        description: "Automated moderation actions & infractions.",
    },
    {
        key: "staffDiscussions",
        label: "Staff Discussion Thread",
        description: "Private staff discussion channel with DM mirroring.",
    },
    {
        key: "scamlogAlerts",
        label: "Scamlog Alerts",
        description: "Notifications for scamlog hits across the network.",
    },
    {
        key: "activitiesAnnouncements",
        label: "Activities Announcements",
        description: "Where giveaways and events should be posted.",
    },
    {
        key: "staffServerLogs",
        label: "Staff Server Logs",
        description: "Cross-server staff setup, enrollment, and appeal audit logs.",
    },
];

export const CHANNEL_KEYWORD_PRESETS: Record<keyof GuildChannelDirectory, string[]> = {
    altDetection: ["alt", "alts", "alt-detection"],
    partnershipApplications: ["partner", "application", "apply"],
    partnershipLogs: ["partner", "log", "partners"],
    verificationLogs: ["verify", "verification"],
    moderationLogs: ["mod", "moderation", "modlog"],
    staffDiscussions: ["staff", "discussion", "team"],
    scamlogAlerts: ["scam", "scamlog", "banlog", "alert"],
    activitiesAnnouncements: ["activity", "activities", "giveaway", "event", "announcements"],
    staffServerLogs: ["staff", "server", "setup", "appeal", "audit", "log"],
};

export const FIELD_CHANNEL_CREATE_NAMES: Record<string, string> = {
    staffChannelId: "staff-updates",
    scamLogChannelId: "scamlog-alerts",
    reviewChannelId: "marketplace-review",
    loggingChannelId: "marketplace-logs",
    assetsChannelId: "marketplace-assets",
};

export const AUTOMOD_MODE_OPTIONS: Array<[string, string]> = [
    ["off", "Off, nothing is scanned"],
    ["shadow", "Shadow, watch and report only (recommended)"],
    ["enforce", "Enforce, act on messages"],
];
export const AUTOMOD_MODE_VALUES = new Set(
    AUTOMOD_MODE_OPTIONS.map(([value]) => value)
);

export const AUTOMOD_LINK_MODE_OPTIONS: Array<[string, string]> = [
    ["off", "Off, links are never gated"],
    ["newcomers", "Newcomers, gate low-trust authors"],
    ["all", "All, gate everyone without an allow role"],
];
export const AUTOMOD_LINK_MODE_VALUES = new Set(
    AUTOMOD_LINK_MODE_OPTIONS.map(([value]) => value)
);

export const AUTOMOD_INVITE_OPTIONS: Array<[string, string]> = [
    ["off", "Off, no Discord invites"],
    ["partners", "Partners, only known partner servers"],
    ["all", "All, any invite is allowed"],
];
export const AUTOMOD_INVITE_VALUES = new Set(
    AUTOMOD_INVITE_OPTIONS.map(([value]) => value)
);

/**
 * Categories no operator gets to switch off.
 *
 * The markup renders these disabled, but a disabled input simply submits
 * nothing, so the POST path forces them back on rather than reading the form.
 * A hand-crafted request cannot disable them either.
 */
export const AUTOMOD_LOCKED_CATEGORIES = new Set<AutomodCategory>([
    "sexual_minor",
    "self_harm",
]);

