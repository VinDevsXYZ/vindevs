import { ButtonStyle, MessageFlags } from "discord.js";
// Builders must all come from the same module instance: the standalone
// @discordjs/builders ContainerBuilder rejects discord.js' ActionRowBuilder
// subclass when nesting rows inside a container.
import {
    ActionRowBuilder,
    ButtonBuilder,
    ContainerBuilder,
    SeparatorBuilder,
    TextDisplayBuilder,
} from "@discordjs/builders";
import Configuration from "@/Configuration";
import Colours from "@/utils/Colours";
import {
    normalizeV2Text,
    safeDiscordButtonUrl,
} from "@/utils/discordComponentsV2";

/** First line of the retired plain-text notification DMs; the on-ready
 *  migration uses it to find messages that still need the V2 redesign. */
export const LEGACY_DM_PREFIX = "You have a new VinDevs notification:";

const PREMIUM_UPSELL_SENTENCE =
    "Purchase Premium to see exactly who viewed it and turn visit alerts into leads.";

export type NotificationDmInput = {
    kind: string;
    title: string;
    body: string;
    targetHref?: string | null;
    locked?: boolean;
};

const ACCENT_BY_KIND: Record<string, number> = {
    HELP_WARN: Colours.Brand.Warn,
    HELP_MUTE: Colours.Brand.Warn,
    HELP_BAN: Colours.Brand.Danger,
    HELP_CLEAR: Colours.Brand.Success,
    CASE_DISPUTE_OPENED: Colours.Brand.Danger,
    CASE_REVISION_REQUESTED: Colours.Brand.Warn,
    CASE_ROBUX_REJECTED: Colours.Brand.Warn,
    CASE_ROBUX_APPROVED: Colours.Brand.Success,
    CASE_CONTRACT_SIGNED: Colours.Brand.Success,
    CASE_DELIVERY_APPROVED: Colours.Brand.Success,
    CASE_OFFER_ACCEPTED: Colours.Brand.Success,
    CASE_OFFER_DECLINED: Colours.Brand.Warn,
    CASE_OFFER_EXPIRING: Colours.Brand.Warn,
    CASE_OFFER_EXPIRED: Colours.Brand.Warn,
    CASE_DEAL_COMPLETED: Colours.Brand.Success,
    COMMUNITY_IMPROVEMENT_ACCEPTED: Colours.Brand.Success,
    COMMUNITY_IMPROVEMENT_IMPLEMENTED: Colours.Brand.Success,
    COMMUNITY_IMPROVEMENT_REWARDED: Colours.Brand.Success,
    COMMUNITY_IMPROVEMENT_REJECTED: Colours.Brand.Warn,
    MARKETPLACE_POST_REMOVED: Colours.Brand.Warn,
    CASE_INACTIVITY_WARNING: Colours.Brand.Warn,
    DOC_ACTIVITY: Colours.Brand.Mint,
};

const OPEN_LABEL_BY_KIND: Record<string, string> = {
    PROFILE_VIEW: "Open your profile",
    MARKETPLACE_VIEW: "Open your listing",
    MARKETPLACE_LISTING_UPDATED: "Open your listing",
    CASE_MESSAGE: "Open the case",
    CASE_SIGNATURE_REQUEST: "Open the case",
    CASE_CONTRACT_SIGNED: "Open the case",
    CASE_USER_ADDED: "Open the case",
    CASE_OFFER_RECEIVED: "Review the offer",
    CASE_OFFER_ACCEPTED: "Open the deal",
    CASE_OFFER_DECLINED: "See similar developers",
    CASE_OFFER_CANCELLED: "Open the deal",
    CASE_OFFER_EXPIRING: "Review the offer",
    CASE_OFFER_EXPIRED: "See similar developers",
    CASE_DEAL_COMPLETED: "Open the deal",
    CASE_PAYMENT_REQUESTED: "Open the case",
    CASE_PAYMENT_UPDATED: "Open the case",
    CASE_ROBUX_APPROVED: "Open the case",
    CASE_ROBUX_REJECTED: "Open the case",
    CASE_DELIVERY_UPLOADED: "Open the case",
    CASE_REVISION_REQUESTED: "Open the case",
    CASE_DELIVERY_APPROVED: "Open the case",
    CASE_DISPUTE_OPENED: "Open the case",
    CASE_ADMIN_DECISION: "Open the case",
    MARKETPLACE_POST_REMOVED: "Open the listing builder",
    CASE_INACTIVITY_WARNING: "Open the workspace",
    DOC_ACTIVITY: "Open document",
};

const absoluteWebUrl = (href: string | null | undefined) => {
    if (!href?.trim()) return null;
    try {
        return safeDiscordButtonUrl(
            new URL(href, Configuration.webApp.baseUrl).toString(),
        );
    } catch {
        return null;
    }
};

export const buildNotificationDmComponents = (input: NotificationDmInput) => {
    const locked = Boolean(input.locked);
    // Gold is reserved for premium surfaces; locked view alerts are exactly
    // that, the card itself is the upsell.
    const accentColor = locked
        ? Colours.Brand.Gold
        : (ACCENT_BY_KIND[input.kind] ?? Colours.Brand.Mint);

    const displayBody = input.body
        .replace(PREMIUM_UPSELL_SENTENCE, "")
        .trim();

    const container = new ContainerBuilder()
        .setAccentColor(accentColor)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                normalizeV2Text(
                    [`### ${input.title}`, displayBody]
                        .filter(Boolean)
                        .join("\n"),
                ),
            ),
        )
        .addSeparatorComponents(new SeparatorBuilder())
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                normalizeV2Text(
                    locked
                        ? "-# Premium members see exactly who it was, and turn visit alerts into leads."
                        : "-# VinDevs - Notifications, manage your alerts from your VinDevs profile.",
                ),
            ),
        );

    const buttons: ButtonBuilder[] = [];
    const targetUrl = absoluteWebUrl(input.targetHref);
    if (targetUrl) {
        buttons.push(
            new ButtonBuilder()
                .setStyle(ButtonStyle.Link)
                .setLabel(OPEN_LABEL_BY_KIND[input.kind] ?? "Open on VinDevs")
                .setURL(targetUrl),
        );
    }
    if (locked) {
        const premiumUrl = absoluteWebUrl("/premium");
        if (premiumUrl) {
            buttons.push(
                new ButtonBuilder()
                    .setStyle(ButtonStyle.Link)
                    .setLabel("Unlock with Premium")
                    .setURL(premiumUrl),
            );
        }
    }
    if (buttons.length) {
        container.addActionRowComponents(
            new ActionRowBuilder<ButtonBuilder>().addComponents(buttons),
        );
    }

    return [container];
};

export const buildNotificationDmPayload = (input: NotificationDmInput) => ({
    content: undefined,
    embeds: [],
    components: buildNotificationDmComponents(input),
    flags: MessageFlags.IsComponentsV2 as const,
});

/** Edit payload that converts a legacy plain-text DM in place: Discord only
 *  accepts the IsComponentsV2 flag on edit when content/embeds are cleared
 *  in the same request. */
export const buildNotificationDmEdit = (input: NotificationDmInput) => ({
    content: null,
    embeds: [],
    components: buildNotificationDmComponents(input),
    flags: MessageFlags.IsComponentsV2 as const,
});

export type ParsedLegacyNotificationDm = {
    title: string;
    body: string;
    targetHref: string | null;
    locked: boolean;
};

/** Recovers { title, body, targetHref } from the retired plain-text DM
 *  format: header line, optional body line(s), optional trailing href. */
export const parseLegacyNotificationDm = (
    content: string,
): ParsedLegacyNotificationDm | null => {
    if (!content?.startsWith(LEGACY_DM_PREFIX)) return null;
    const lines = content
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    const header = lines.shift() ?? "";
    const headerMatch = header.match(
        /^You have a new VinDevs notification: (.*)\. Check it out on VinDevs\.$/,
    );
    const title =
        headerMatch?.[1]?.trim() ||
        header.slice(LEGACY_DM_PREFIX.length).trim();
    if (!title) return null;

    let targetHref: string | null = null;
    const lastLine = lines.at(-1);
    if (lastLine && /^(\/|https?:\/\/)\S+$/.test(lastLine)) {
        targetHref = lines.pop() ?? null;
    }

    const body = lines.join("\n");
    return {
        title,
        body,
        targetHref,
        locked: body.includes("Purchase Premium"),
    };
};

/** Best-effort kind for legacy DMs that no longer match a stored row. */
export const inferKindFromLegacyTitle = (title: string) => {
    if (title === "Someone viewed your profile") return "PROFILE_VIEW";
    if (title === "Someone viewed your marketplace post") {
        return "MARKETPLACE_VIEW";
    }
    return "GENERIC";
};
