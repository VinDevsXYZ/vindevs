/* Dependencies */
import { type Message } from "discord.js";
import ms from "ms";
import { type Infraction } from "../types";

export type ParsedDynoModlog = {
    caseNumber: string | null;
    /** Raw action word from the Dyno embed, e.g. "Warn", "Softban". */
    action: string;
    /** Mapped infraction type, or null when the action isn't a stored type. */
    infractionType: Infraction | null;
    recipientId: string | null;
    /** Moderator snowflake when Dyno rendered a real mention, else null. */
    moderatorId: string | null;
    /** Human-readable moderator label ("Stunny | UTC +3") when no snowflake. */
    moderatorLabel: string | null;
    reason: string | null;
    lengthText: string | null;
    durationMs: number | null;
    issuedTimestampMs: number;
    /** True for Unban/Unmute, a reversal of a prior infraction, not a new one. */
    isReversal: boolean;
};

const ACTION_TYPE_MAP: Record<string, Infraction> = {
    warn: "WARN",
    warning: "WARN",
    mute: "MUTE",
    tempmute: "MUTE",
    ban: "BAN",
    tempban: "BAN",
    forceban: "BAN",
    softban: "SOFTBAN",
    kick: "KICK",
};

const REVERSAL_ACTIONS = new Set(["unban", "unmute"]);

const stripFormatting = (value: unknown) =>
    String(value ?? "")
        .replace(/[`*_~]/g, "")
        .trim();

const firstMention = (value: string): string | null => {
    const match = value.match(/<@!?(\d{15,20})>/);
    return match?.[1] ?? null;
};

const firstSnowflake = (value: string): string | null => {
    const match = value.match(/\b(\d{15,20})\b/);
    return match?.[1] ?? null;
};

const findField = (message: Message, matchers: string[]): string | null => {
    for (const embed of message.embeds) {
        const field = embed.fields.find((entry) => {
            const name = entry.name?.toLowerCase().trim() ?? "";
            return matchers.some((matcher) => name.includes(matcher));
        });
        if (field) return field.value;
    }
    return null;
};

const safeMs = (value: string): number | null => {
    const trimmed = value.trim();
    if (!trimmed || /permanent|indefinite|forever|never/i.test(trimmed)) {
        return null;
    }
    try {
        const parsed = ms(trimmed as ms.StringValue);
        return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0
            ? parsed
            : null;
    } catch {
        return null;
    }
};

// Pulls "Case 12197 | Warn | steadvb" from the embed author or title.
const readCaseHeader = (
    message: Message
): { caseNumber: string | null; action: string | null } => {
    for (const embed of message.embeds) {
        const haystacks = [embed.author?.name, embed.title].filter(
            (value): value is string => Boolean(value)
        );
        for (const haystack of haystacks) {
            const match = haystack.match(
                /case\s+(\d+)\s*\|\s*([A-Za-z]+)/i
            );
            if (match) {
                return { caseNumber: match[1], action: match[2] };
            }
        }
    }
    return { caseNumber: null, action: null };
};

/**
 * Deconstructs a Dyno moderation-log embed into a structured infraction.
 * Returns null when the message is not a recognizable Dyno modlog.
 */
export const parseDynoModlog = (
    message: Message
): ParsedDynoModlog | null => {
    const header = readCaseHeader(message);
    if (!header.action) return null;

    const action = header.action.toLowerCase();
    const isReversal = REVERSAL_ACTIONS.has(action);
    const infractionType = ACTION_TYPE_MAP[action] ?? null;

    // Recipient: prefer the footer "ID: <id>", then the User field mention.
    let recipientId: string | null = null;
    for (const embed of message.embeds) {
        const footer = embed.footer?.text ?? "";
        const footerMatch = footer.match(/id:?\s*(\d{15,20})/i);
        if (footerMatch) {
            recipientId = footerMatch[1];
            break;
        }
    }
    if (!recipientId) {
        const userField = findField(message, ["user"]);
        if (userField) {
            recipientId =
                firstMention(userField) ?? firstSnowflake(userField);
        }
    }

    // Moderator: a real mention gives us a snowflake; otherwise keep the label.
    const moderatorField = findField(message, ["moderator", "responsible"]);
    const moderatorId = moderatorField ? firstMention(moderatorField) : null;
    const moderatorLabel = moderatorField
        ? stripFormatting(moderatorField.replace(/<@!?\d{15,20}>/g, ""))
              .replace(/^@/, "")
              .trim() || null
        : null;

    const reasonField = findField(message, ["reason"]);
    const reason = reasonField
        ? stripFormatting(reasonField).replace(/^no reason.*/i, "") || null
        : null;

    const lengthField = findField(message, ["length", "duration"]);
    const lengthText = lengthField ? stripFormatting(lengthField) : null;
    const durationMs = lengthText ? safeMs(lengthText) : null;

    const embedTimestamp = message.embeds
        .map((embed) => (embed.timestamp ? Date.parse(embed.timestamp) : NaN))
        .find((value) => Number.isFinite(value));
    const issuedTimestampMs = Number.isFinite(embedTimestamp)
        ? (embedTimestamp as number)
        : message.createdTimestamp;

    return {
        caseNumber: header.caseNumber,
        action: header.action,
        infractionType,
        recipientId,
        moderatorId,
        moderatorLabel,
        reason: reason && reason.length ? reason : null,
        lengthText,
        durationMs,
        issuedTimestampMs,
        isReversal,
    };
};
