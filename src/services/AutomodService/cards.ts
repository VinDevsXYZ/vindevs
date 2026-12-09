/**
 * Staff-facing and offender-facing automod surfaces.
 *
 * Two audiences, two very different disclosure rules:
 *
 *  - Staff need enough to overturn a bad call in one glance: what fired, how
 *    hard, against whom, and what the bot actually did about it. They do NOT
 *    need the matched token, because review cards get screenshotted and pasted
 *    into general chat, and a published token is a published bypass.
 *  - The offender is told the category and how to appeal, and nothing else. The
 *    single fastest way to train a community to evade a filter is to tell each
 *    person exactly which word tripped it.
 *
 * Nothing here talks to Discord or the database, these are pure builders, so
 * the staff test bench can render a card for a replayed message.
 */

import Colours from "@/utils/Colours";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
} from "discord.js";
import {
    AUTOMOD_CATEGORY_LABELS,
    NO_CONTENT_CATEGORIES,
    actionRank,
    type AutomodAction,
    type AutomodAttachment,
    type AutomodCategory,
    type AutomodMessageInput,
    type DetectorSignal,
    type GuildAutomodConfig,
} from "./types";

/** Mirrors InfractionService's appeals deep link so an automod notice and a
 *  hand-issued infraction land the user on the same page. */
const APPEALS_URL = "https://www.vindevs.xyz/appeals";

/** Embed field values hard-cap at 1024 characters; the code fence, its two
 *  newlines and the ellipsis cost a handful more, so quoted content is cut well
 *  short of the limit rather than gambling on the exact overhead. */
const CONTENT_LIMIT = 900;
const ATTACHMENT_NAME_LIMIT = 120;
const MAX_ATTACHMENT_LINES = 5;

/** Past this many families a reviewer is reading noise, not evidence. */
const MAX_SIGNAL_FAMILIES = 8;

/** Discord rejects component custom ids longer than this. Decision ids are
 *  cuids (~25 chars) so the longest prefix below leaves ample room, but the
 *  guard keeps a future id scheme from silently breaking every button. */
const MAX_CUSTOM_ID_LENGTH = 100;

/**
 * Categories whose content is never echoed back to the person who posted it.
 *
 * `sexual_minor` is already covered by NO_CONTENT_CATEGORIES everywhere, but
 * re-sending someone their own slur or sexual message is re-victimising by
 * proxy when the DM is screenshotted, so hate and sexual content are withheld
 * from the DM too even when the guild opted into quoting.
 */
const DM_QUOTE_BLOCKED_CATEGORIES: readonly AutomodCategory[] = [
    "sexual",
    "sexual_minor",
    "hate",
];

const truncate = (value: string, max: number) =>
    value.length > max ? `${value.slice(0, max - 1)}…` : value;

/** Backticks split by zero-width spaces. Written as escapes on purpose: a
 *  literal U+200B is invisible in review, and the first tool that strips
 *  invisibles would silently reopen the code-fence breakout. */
const FENCE_BREAKER = "`\u200b`\u200b`";

/**
 * Fence user content for display.
 *
 * Truncate BEFORE fencing so the closing fence is never the thing that gets
 * cut, and defang any embedded ``` run so the content cannot break out of the
 * block and forge the rest of the card.
 */
const toCodeBlock = (value: string) =>
    `\`\`\`\n${truncate(value, CONTENT_LIMIT).replaceAll(
        "```",
        FENCE_BREAKER,
    )}\n\`\`\``;

/** Discord renders this as "3 years ago", which beats any duration string we
 *  could format ourselves and is correct in every reader's locale. */
const relativeTime = (epochMs: number) =>
    `<t:${Math.floor(epochMs / 1000)}:R>`;

const ACTION_LABELS: Record<AutomodAction, string> = {
    none: "None",
    log: "Logged only",
    flag: "Flagged for review",
    delete: "Message removed",
    warn: "Removed + warned",
    timeout: "Removed + timed out",
    escalate: "Escalated to staff",
};

/**
 * Collapse signals to their families, strongest first.
 *
 * `signal.match` and `signal.evidence` are deliberately dropped: the family is
 * enough for a reviewer to understand *why* ("scam:promo_code corroborated by
 * scam:payout_proof") without publishing the trigger.
 */
const describeSignalFamilies = (signals: DetectorSignal[]): string => {
    if (!signals.length) return "None recorded";

    const counts = new Map<string, { weight: number; hits: number }>();
    for (const signal of signals) {
        const weight = signal.score * signal.confidence;
        const existing = counts.get(signal.family);
        if (existing) {
            existing.hits += 1;
            if (weight > existing.weight) existing.weight = weight;
        } else {
            counts.set(signal.family, { weight, hits: 1 });
        }
    }

    const ordered = Array.from(counts.entries()).sort(
        (a, b) => b[1].weight - a[1].weight,
    );
    const shown = ordered
        .slice(0, MAX_SIGNAL_FAMILIES)
        .map(([family, entry]) =>
            entry.hits > 1 ? `${family} (${entry.hits} hits)` : family,
        );
    const extra = ordered.length - shown.length;
    return extra > 0
        ? `${shown.join("\n")}\n+${extra} more`
        : shown.join("\n");
};

const describeAttachments = (attachments: AutomodAttachment[]): string | null => {
    if (!attachments.length) return null;
    const names = attachments.map((attachment) => {
        const name = truncate(
            attachment.name ?? "unnamed",
            ATTACHMENT_NAME_LIMIT,
        );
        return attachment.spoiler ? `${name} (spoilered)` : name;
    });
    const shown = names.slice(0, MAX_ATTACHMENT_LINES);
    const extra = names.length - shown.length;
    return extra > 0 ? `${shown.join("\n")}\n+${extra} more` : shown.join("\n");
};

const describeAuthorTrust = (
    message: AutomodMessageInput,
    now: number,
): string => {
    const author = message.author;
    const lines = [
        `Account created: ${relativeTime(now - author.accountAgeMs)}`,
        author.guildTenureMs === null
            ? "Joined server: unknown"
            : `Joined server: ${relativeTime(now - author.guildTenureMs)}`,
        `Automod decisions (30d): ${author.priorDecisions}`,
    ];
    // Only worth a line when true, a "no" here reads as an accusation.
    if (author.priorFlagged) lines.push("Appears in the scam ledger: yes");
    if (author.isStaff) lines.push("Staff member: enforcement suppressed");
    return lines.join("\n");
};

const buildCustomId = (prefix: string, decisionId: string) => {
    const id = `${prefix}${decisionId}`;
    return id.length > MAX_CUSTOM_ID_LENGTH
        ? id.slice(0, MAX_CUSTOM_ID_LENGTH)
        : id;
};

export type DecisionCardVariant = "review" | "escalation";

export type DecisionCardInput = {
    /** AutomodDecision row id; every button carries it. */
    decisionId: string;
    category: AutomodCategory;
    score: number;
    confidence: number;
    /** What actually happened, after shadow clamping and downgrades. */
    action: AutomodAction;
    /** What full enforcement would have done. */
    plannedAction: AutomodAction;
    shadow: boolean;
    signals: DetectorSignal[];
    message: AutomodMessageInput;
    /** Offender identity for the author block; absent when uncached. */
    author?: { tag?: string | null; avatarUrl?: string | null } | null;
    /** `escalation` swaps the review row for human-only ban/kick controls. */
    variant?: DecisionCardVariant;
    /** Set when the executor could not perform the planned rung. */
    downgradeNote?: string | null;
    now?: number;
};

export type DecisionCard = {
    embeds: EmbedBuilder[];
    components: ActionRowBuilder<ButtonBuilder>[];
};

/**
 * The staff review card.
 *
 * Colour is the triage signal: slate means the engine only watched, amber means
 * it flagged for a human, red means it acted on its own.
 */
export const buildDecisionCard = ({
    decisionId,
    category,
    score,
    confidence,
    action,
    plannedAction,
    shadow,
    signals,
    message,
    author,
    variant = "review",
    downgradeNote,
    now = Date.now(),
}: DecisionCardInput): DecisionCard => {
    const enforced = actionRank(action) >= actionRank("delete");
    const withholdContent = NO_CONTENT_CATEGORIES.includes(category);

    const embed = new EmbedBuilder()
        .setColor(
            shadow
                ? Colours.Brand.Slate
                : enforced
                  ? Colours.Brand.Danger
                  : Colours.Brand.Warn,
        )
        .setTitle(
            shadow
                ? "SHADOW, no action taken"
                : variant === "escalation"
                  ? "Automod escalation, human decision required"
                  : enforced
                    ? "Automod enforced"
                    : "Automod flagged",
        )
        .setFooter({
            text: `Decision ${decisionId} - Message ${message.messageId}`,
        })
        .setTimestamp(new Date(now));

    if (author?.tag) {
        embed.setAuthor({
            name: author.tag,
            ...(author.avatarUrl ? { iconURL: author.avatarUrl } : {}),
        });
    }

    embed.addFields(
        {
            name: "Category",
            value: AUTOMOD_CATEGORY_LABELS[category],
            inline: true,
        },
        {
            // Confidence is the second half of the story: a 90 at 0.4 is a
            // guess, a 70 at 1.0 is a fact.
            name: "Score / confidence",
            value: `${score}/100 - ${confidence.toFixed(2)}`,
            inline: true,
        },
        {
            name: "Author",
            value: `<@${message.authorId}> (${message.authorId})`,
            inline: false,
        },
        {
            name: "Signals",
            value: describeSignalFamilies(signals),
            inline: false,
        },
        {
            name: "Channel",
            value: `<#${message.channelId}>`,
            inline: true,
        },
        {
            name: "Message link",
            value: message.jumpUrl
                ? `[Jump to message](${message.jumpUrl})`
                : "Unavailable",
            inline: true,
        },
        {
            name: "Action taken",
            value: downgradeNote
                ? `${ACTION_LABELS[action]}\n${downgradeNote}`
                : ACTION_LABELS[action],
            inline: true,
        },
        {
            name: "Planned action",
            value: ACTION_LABELS[plannedAction],
            inline: true,
        },
        {
            name: "Author trust",
            value: describeAuthorTrust(message, now),
            inline: false,
        },
    );

    // Child-safety content is never mirrored anywhere, including into a staff
    // channel: the record exists, the material does not.
    if (withholdContent) {
        embed.addFields({
            name: "Content",
            value: "Withheld, this category is never mirrored.",
            inline: false,
        });
    } else {
        embed.addFields({
            name: "Content",
            value: message.content.trim().length
                ? toCodeBlock(message.content)
                : "*No text content*",
            inline: false,
        });
        const attachmentLines = describeAttachments(message.attachments);
        if (attachmentLines) {
            embed.addFields({
                name: "Attachments",
                value: attachmentLines,
                inline: false,
            });
        }
    }

    // Escalation rows carry ban/kick, which exist ONLY as buttons a human can
    // press. The automod executor never presses them and cannot: it has no code
    // path that bans or kicks.
    const components =
        variant === "escalation"
            ? [
                  new ActionRowBuilder<ButtonBuilder>().addComponents(
                      new ButtonBuilder()
                          .setCustomId(
                              buildCustomId("AUTOMOD_HUMAN_BAN_", decisionId),
                          )
                          .setLabel("Ban (human)")
                          .setStyle(ButtonStyle.Danger),
                      new ButtonBuilder()
                          .setCustomId(
                              buildCustomId("AUTOMOD_HUMAN_KICK_", decisionId),
                          )
                          .setLabel("Kick (human)")
                          .setStyle(ButtonStyle.Danger),
                      new ButtonBuilder()
                          .setCustomId(
                              buildCustomId("AUTOMOD_CONFIRM_", decisionId),
                          )
                          .setLabel("Confirm")
                          .setStyle(ButtonStyle.Secondary),
                      new ButtonBuilder()
                          .setCustomId(
                              buildCustomId("AUTOMOD_DISMISS_", decisionId),
                          )
                          .setLabel("Dismiss")
                          .setStyle(ButtonStyle.Secondary),
                      new ButtonBuilder()
                          .setCustomId(
                              buildCustomId(
                                  "AUTOMOD_BLOCK_DOMAIN_",
                                  decisionId,
                              ),
                          )
                          .setLabel("Block domain")
                          .setStyle(ButtonStyle.Secondary),
                  ),
              ]
            : [
                  new ActionRowBuilder<ButtonBuilder>().addComponents(
                      new ButtonBuilder()
                          .setCustomId(
                              buildCustomId("AUTOMOD_CONFIRM_", decisionId),
                          )
                          .setLabel("Confirm")
                          .setStyle(ButtonStyle.Danger),
                      new ButtonBuilder()
                          .setCustomId(
                              buildCustomId("AUTOMOD_DISMISS_", decisionId),
                          )
                          .setLabel("Dismiss")
                          .setStyle(ButtonStyle.Secondary),
                      new ButtonBuilder()
                          .setCustomId(
                              buildCustomId("AUTOMOD_ALLOW_TERM_", decisionId),
                          )
                          .setLabel("Allow term")
                          .setStyle(ButtonStyle.Secondary),
                      new ButtonBuilder()
                          .setCustomId(
                              buildCustomId(
                                  "AUTOMOD_BLOCK_DOMAIN_",
                                  decisionId,
                              ),
                          )
                          .setLabel("Block domain")
                          .setStyle(ButtonStyle.Secondary),
                      new ButtonBuilder()
                          .setCustomId(
                              buildCustomId("AUTOMOD_ESCALATE_", decisionId),
                          )
                          .setLabel("Escalate")
                          .setStyle(ButtonStyle.Primary),
                  ),
              ];

    return { embeds: [embed], components };
};

const NOTICE_BY_ACTION: Partial<Record<AutomodAction, string>> = {
    delete: "Your message was removed automatically.",
    warn: "Your message was removed and a warning was recorded on your account.",
    timeout:
        "Your message was removed and you have been temporarily timed out.",
    escalate:
        "Your message was removed and referred to the moderation team for review.",
};

export type UserNoticeInput = {
    /** AutomodDecision row id, the appeal reference. */
    decisionId: string;
    category: AutomodCategory;
    action: AutomodAction;
    config: GuildAutomodConfig;
    /** Where it happened, so a user in many servers knows which one. */
    guildName?: string | null;
    /** Original content, quoted only when policy allows. */
    content?: string | null;
    now?: number;
};

/**
 * The DM the offender receives.
 *
 * Names the category, never the term. The removed content is quoted back only
 * when the guild explicitly opted in AND the category is one where re-sending
 * it does no further harm.
 */
export const buildUserNoticeEmbed = ({
    decisionId,
    category,
    action,
    config,
    guildName,
    content,
    now = Date.now(),
}: UserNoticeInput): EmbedBuilder => {
    const appealUrl = `${APPEALS_URL}?type=automod&reference=${encodeURIComponent(
        decisionId,
    )}`;

    const embed = new EmbedBuilder()
        .setColor(Colours.Brand.Warn)
        .setTitle("Automatic moderation notice")
        .setDescription(
            [
                NOTICE_BY_ACTION[action] ??
                    "Your message was flagged for review.",
                guildName
                    ? `Server: ${guildName}`
                    : "This applies to a server you are a member of.",
            ].join("\n\n"),
        )
        .addFields(
            {
                name: "Category",
                value: AUTOMOD_CATEGORY_LABELS[category],
                inline: true,
            },
            {
                name: "Reference",
                value: decisionId,
                inline: true,
            },
            {
                name: "Appeal",
                value: `If this was a mistake, a human will review it: ${appealUrl}`,
                inline: false,
            },
        )
        .setFooter({
            text: "Automated action. The matched content is not disclosed.",
        })
        .setTimestamp(new Date(now));

    const mayQuote =
        config.notify.quoteContentInDm === true &&
        !DM_QUOTE_BLOCKED_CATEGORIES.includes(category) &&
        !NO_CONTENT_CATEGORIES.includes(category);

    if (mayQuote && content && content.trim().length) {
        embed.addFields({
            name: "Removed message",
            value: toCodeBlock(content),
            inline: false,
        });
    }

    return embed;
};
