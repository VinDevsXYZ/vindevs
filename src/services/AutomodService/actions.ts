/**
 * The automod action executor.
 *
 * This is the only file in the service that is allowed to *do* things: delete a
 * message, write an infraction, time a member out, post to the staff server.
 * Detectors stay pure and the scorer stays pure precisely so that everything
 * irreversible lives here, in one auditable place.
 *
 * THE BOT NEVER BANS AND NEVER KICKS. Removing a person from a community is a
 * human decision, full stop, a false positive on a delete costs one message, a
 * false positive on a ban costs a customer. `escalate` therefore produces a
 * high-visibility card with ban/kick BUTTONS for a moderator to press, and this
 * module imports no ban or kick API at all: there is no `guild.bans.create` and
 * no `member.kick` anywhere below, so no future edit can reach one by accident.
 *
 * Two invariants hold throughout:
 *  1. `executeAction` never throws. Automod runs in a message listener; an
 *     exception here would take the listener down for every guild at once.
 *     Failures are collected into `errors` and returned.
 *  2. Enforcement degrades to `flag` rather than skipping. A refused action
 *     still puts a card in front of a human, so the failure is visible instead
 *     of being a silent hole in coverage.
 */

import { container } from "@sapphire/framework";
import {
    PermissionFlagsBits,
    type Guild,
    type GuildMember,
    type Message,
    type User,
} from "discord.js";
import { Prisma } from "@/utils/prisma";
import {
    CheckHierarchy,
    CreateInfraction,
    SendModlog,
} from "@/services/InfractionService/Infractions/Manager";
import {
    ClearScheduledMute,
    ScheduleUnmute,
} from "@/services/InfractionService/Mutes/Manager";
import InfractionMessage, {
    buildInfractionAppealRow,
} from "@/services/InfractionService/Generators/containers/InfractionMessage";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import {
    markFlaggedMessageDeleted,
    recordFlaggedMessage,
    recordIdentitySnapshot,
} from "@/community/safety";
import { DISCORD_TIMEOUT_MAX_MS } from "@/utils/moderation/duration";
import { buildDecisionCard, buildUserNoticeEmbed } from "./cards";
import {
    checkActionAllowed,
    recordEnforcedAction,
    type ActionDenialReason,
} from "./circuitBreaker";
import { markAutomodDeletion } from "./deleteSuppression";
import {
    ALWAYS_REMOVE_CATEGORIES,
    AUTOMOD_CATEGORY_LABELS,
    NO_CONTENT_CATEGORIES,
    actionRank,
    type AutomodAction,
    type AutomodCategory,
    type AutomodMessageInput,
    type DetectorSignal,
    type GuildAutomodConfig,
} from "./types";

/** Discord's "Unknown Message", the message was already deleted by a
 *  moderator, the author, or a competing automod. Not an error. */
const DISCORD_UNKNOWN_MESSAGE = 10008;
/** Discord's "Cannot send messages to this user", DMs closed. Expected often
 *  enough that treating it as a failure would drown the real errors. */
const DISCORD_CANNOT_DM_USER = 50007;

/** Stand-in stored instead of the real text for categories we never persist. */
const REDACTED_CONTENT = "[content withheld, no-content category]";

/** The breaker answers in codes; a review card has to answer in sentences. */
const BREAKER_REASONS: Record<ActionDenialReason, string> = {
    guild_rate:
        "the guild-wide automod rate limit tripped the circuit breaker",
    author_rate:
        "the per-author automod rate limit tripped the circuit breaker",
};

const discordErrorCode = (error: unknown): number | null => {
    if (!error || typeof error !== "object") return null;
    const code = (error as { code?: unknown }).code;
    if (typeof code === "number") return code;
    if (typeof code === "string") {
        const parsed = Number.parseInt(code, 10);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
};

const errorText = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

export type ActionResult = {
    executed: AutomodAction;
    downgradedFrom?: AutomodAction;
    downgradeReason?: string;
    infractionId?: string | null;
    staffLogChannelId?: string | null;
    staffLogMessageId?: string | null;
    errors: string[];
};

export type ExecuteActionInput = {
    /** Ladder rung the engine resolved, already shadow-clamped. */
    action: AutomodAction;
    /** What full enforcement would have done; shown on the card. */
    plannedAction: AutomodAction;
    shadow: boolean;
    category: AutomodCategory;
    score: number;
    confidence: number;
    signals: DetectorSignal[];
    /** AutomodDecision row id, written by the caller before this runs. */
    decisionId: string;
    message: AutomodMessageInput;
    config: GuildAutomodConfig;
    /** Live handle on the offending message. Omit and it is fetched; a message
     *  that no longer exists is treated as already removed, not as a failure. */
    discordMessage?: Message | null;
    /** Offending member. Omit and it is resolved from the guild cache. */
    member?: GuildMember | null;
    /** Timeout duration from `resolveTimeoutMs`. Required for the timeout rung. */
    timeoutMs?: number;
    now?: number;
};

/**
 * Apply one rung of the ladder.
 *
 * Every rung is cumulative: `warn` does everything `delete` does, `delete` does
 * everything `flag` does. The staff review card is posted LAST so it reports
 * what actually happened rather than what was intended, a card that claims a
 * timeout landed when Discord refused it is worse than no card.
 */
export const executeAction = async (
    input: ExecuteActionInput,
): Promise<ActionResult> => {
    const now = input.now ?? Date.now();
    const { message, config, category } = input;
    const result: ActionResult = { executed: "none", errors: [] };

    const note = (label: string, error: unknown) => {
        result.errors.push(`${label}: ${errorText(error)}`);
    };

    if (input.action === "none") return result;

    // Annotated rather than inferred: the guard above narrows `input.action` to
    // the non-`none` rungs, and without this annotation `downgradeTo` cannot
    // step the ladder back down to a rung the narrowed type has excluded.
    let action: AutomodAction = input.action;

    /**
     * Step the ladder down and say why.
     *
     * The first downgrade owns `downgradeReason` because that is the one a
     * reviewer needs to see; anything after it still lands in `errors` so no
     * failure is lost.
     */
    const downgradeTo = (to: AutomodAction, reason: string) => {
        if (actionRank(to) >= actionRank(action)) return;
        if (result.downgradedFrom === undefined) {
            result.downgradedFrom = action;
            result.downgradeReason = reason;
        } else {
            result.errors.push(reason);
        }
        action = to;
    };

    const withholdContent = NO_CONTENT_CATEGORIES.includes(category);
    const alwaysRemove = ALWAYS_REMOVE_CATEGORIES.includes(category);

    // ── Handles ──────────────────────────────────────────────────────────────

    const guild: Guild | null =
        input.discordMessage?.guild ??
        container.client.guilds.cache.get(message.guildId) ??
        null;
    const botMember = guild?.members.me ?? null;

    let cachedMessage: Message | null | undefined = input.discordMessage;
    const resolveMessage = async (): Promise<Message | null> => {
        if (cachedMessage !== undefined) return cachedMessage;
        try {
            const channel =
                container.client.channels.cache.get(message.channelId) ??
                (await container.client.channels.fetch(message.channelId));
            // `messages` is checked explicitly: some text-based channel kinds
            // (partial group DMs) carry no message manager at all.
            if (!channel || !channel.isTextBased() || !("messages" in channel)) {
                cachedMessage = null;
                return null;
            }
            cachedMessage = await channel.messages.fetch(message.messageId);
        } catch (error) {
            if (discordErrorCode(error) !== DISCORD_UNKNOWN_MESSAGE) {
                note("resolve-message", error);
            }
            cachedMessage = null;
        }
        return cachedMessage;
    };

    let member: GuildMember | null =
        input.member ??
        input.discordMessage?.member ??
        guild?.members.cache.get(message.authorId) ??
        null;
    if (!member && guild && input.action === "timeout") {
        member = await guild.members
            .fetch(message.authorId)
            .catch(() => null);
    }

    const user: User | null =
        input.discordMessage?.author ??
        member?.user ??
        container.client.users.cache.get(message.authorId) ??
        null;

    // ── Pre-flight: decide the final rung before anything irreversible ───────
    // Downgrades are resolved up front so a decision can never half-apply: we
    // never delete a message and only then discover we cannot time the author
    // out.

    // The breaker exists to stop a malfunctioning detector or a raid from
    // mass-deleting real conversation, a blast-radius bound on FALSE POSITIVES.
    // A category the product may never leave standing is not in that trade-off:
    // leaving child-safety material in a public channel until a human manually
    // re-arms a process-local latch is a strictly worse failure than the storm
    // the breaker is guarding against, and the always-remove path punishes
    // nobody (it removes and escalates, it never times out or warns), so
    // exempting it cannot turn a breaker trip into mass punishment. The
    // exemption is deliberately limited to the removal rungs: if such a category
    // ever resolves to `warn` or `timeout`, that IS a punishment and the breaker
    // still gets to refuse it.
    const breakerExempt =
        alwaysRemove && (action === "delete" || action === "escalate");

    if (!breakerExempt && actionRank(action) >= actionRank("delete")) {
        try {
            const breaker = checkActionAllowed(
                message.guildId,
                message.authorId,
                config.limits,
                now,
            );
            if (!breaker.allowed) {
                downgradeTo(
                    "flag",
                    breaker.reason
                        ? BREAKER_REASONS[breaker.reason]
                        : "the circuit breaker refused the action",
                );
            }
        } catch (error) {
            // A breaker that cannot answer is treated as a refusal. Its whole
            // job is bounding blast radius when something is already wrong.
            downgradeTo("flag", "the circuit breaker is unavailable");
            note("circuit-breaker", error);
        }
    }

    /** Discord caps timeouts at 28 days; anything longer is rejected outright. */
    const timeoutMs = Math.min(
        Math.max(input.timeoutMs ?? 0, 0),
        DISCORD_TIMEOUT_MAX_MS,
    );

    if (action === "timeout") {
        // No usable duration means the caller did not resolve the ladder. Step
        // down to `warn` rather than inventing a punishment length.
        if (timeoutMs <= 0) {
            downgradeTo("warn", "no timeout duration was resolved");
        } else if (!member) {
            downgradeTo("flag", "the member is no longer in the guild");
        } else if (!botMember) {
            downgradeTo(
                "flag",
                "the bot's own member record for that guild is unavailable",
            );
        } else if (
            !botMember.permissions.has(PermissionFlagsBits.ModerateMembers)
        ) {
            downgradeTo("flag", "missing the Moderate Members permission");
        } else if (!member.moderatable) {
            downgradeTo(
                "flag",
                "Discord will not let the bot time out this member",
            );
        } else {
            const hierarchy = CheckHierarchy(botMember, member);
            if (!hierarchy.check) downgradeTo("flag", hierarchy.reason);
        }
    }

    // Every rung at or above `delete` promises the message is gone. A warning
    // for a scam that is still sitting in the channel is worse than no action,
    // so a removal we cannot perform steps the whole decision down to `flag`.
    if (
        !input.shadow &&
        actionRank(action) >= actionRank("delete") &&
        action !== "escalate"
    ) {
        const target = await resolveMessage();
        if (target && !target.deletable) {
            downgradeTo(
                "flag",
                "missing the Manage Messages permission in that channel",
            );
        }
    }

    const finalRank = actionRank(action);
    const doFlagWork = finalRank >= actionRank("flag");
    // `escalate` deliberately leaves the message up so a human can read it in
    // context. The exception is a category the product is never allowed to
    // leave standing (child safety), which removes first and escalates second.
    const doDelete =
        !input.shadow &&
        finalRank >= actionRank("delete") &&
        (action !== "escalate" || alwaysRemove);
    const doInfraction = action === "warn" || action === "timeout";
    const doTimeout = action === "timeout";
    const doEscalate = action === "escalate";

    result.executed = action;

    if (!doFlagWork) {
        // `log` writes nothing beyond the decision row the caller persists.
        return result;
    }

    // Feed the breaker only when something irreversible is about to happen.
    // Shadow decisions and plain flags must not count, or a guild baking in
    // shadow mode would latch a breaker it can never see the effect of.
    if (doDelete || doInfraction) {
        recordEnforcedAction(message.guildId, message.authorId, now);
    }

    // ── Safety signal ledger ────────────────────────────────────────────────
    // Recorded before enforcement so an investigator has the evidence even when
    // the removal or the punishment subsequently fails.

    const signalFamilies = Array.from(
        new Set(input.signals.map((signal) => signal.family)),
    );

    await recordFlaggedMessage({
        messageId: message.messageId,
        authorId: message.authorId,
        guildId: message.guildId,
        channelId: message.channelId,
        // Keywords are the signal FAMILIES, never the matched terms: this table
        // is searchable and surfaced in staff tooling, and a searchable index of
        // live trigger words is a bypass list waiting to be exported.
        keywords: [category, ...signalFamilies],
        content: withholdContent ? REDACTED_CONTENT : message.content,
        attachments: withholdContent
            ? []
            : message.attachments.map((attachment) => attachment.url),
        jumpUrl: message.jumpUrl,
        deleted: false,
        usernameAtTime: user?.tag ?? null,
        avatarAtTime: user?.displayAvatarURL() ?? null,
    }).catch((error) => note("record-flagged-message", error));

    await recordIdentitySnapshot({
        userId: message.authorId,
        username: user?.tag ?? null,
        avatarUrl: user?.displayAvatarURL() ?? null,
    }).catch((error) => note("record-identity-snapshot", error));

    // ── Removal ─────────────────────────────────────────────────────────────

    if (doDelete) {
        const target = await resolveMessage();
        if (target) {
            try {
                // Claim the deletion BEFORE awaiting the delete: the gateway
                // MESSAGE_DELETE event routinely beats the REST response, and
                // an unclaimed delete makes the audit listener re-upload the
                // material we just removed into the staff server.
                markAutomodDeletion(target.id);
                await target.delete();
                await markFlaggedMessageDeleted(target.id);
            } catch (error) {
                if (discordErrorCode(error) !== DISCORD_UNKNOWN_MESSAGE) {
                    note("delete", error);
                }
            }
        }
    }

    // ── Infraction, timeout, and the offender DM ────────────────────────────

    // The reason is stored on a permanent record the user can read via their
    // infraction DM, so it names the category and the decision, never the term.
    const infractionReason = `Automod: ${AUTOMOD_CATEGORY_LABELS[category]} (decision ${input.decisionId})`;

    if (doInfraction) {
        // A timeout is filed as MUTE, not WARN: ActiveMute keys off the
        // infraction id, and the infraction DM copy has to say "muted in
        // VinDevs" rather than "warned in VinDevs".
        const created = await CreateInfraction({
            infractionType: doTimeout ? "MUTE" : "WARN",
            infractionReason,
            infractionAuthorId: container.client.user!.id,
            infractionRecipientId: message.authorId,
            guildId: message.guildId,
            startTimestamp: String(now),
            ...(doTimeout ? { endTimestamp: String(now + timeoutMs) } : {}),
        });

        if (!created) {
            downgradeTo(
                doDelete ? "delete" : "flag",
                "the infraction row could not be created; no punishment was applied",
            );
            result.executed = action;
        } else {
            result.infractionId = created.infractionId;
            let infractionAlive = true;

            if (doTimeout && member) {
                let timeoutApplied = false;
                try {
                    await member.timeout(timeoutMs, infractionReason);
                    timeoutApplied = true;

                    await Prisma.activeMute.upsert({
                        where: { infractionId: created.infractionId },
                        update: {
                            infractionRecipientId:
                                created.infractionRecipientId,
                            guildId: message.guildId,
                            issuedTimestamp: created.issuedTimestamp,
                            endTimestamp: created.endTimestamp,
                        },
                        create: {
                            infractionId: created.infractionId,
                            infractionRecipientId:
                                created.infractionRecipientId,
                            guildId: message.guildId,
                            issuedTimestamp: created.issuedTimestamp,
                            endTimestamp: created.endTimestamp,
                        },
                    });
                    await ScheduleUnmute(created.infractionId);
                } catch (error) {
                    // Roll back so a half-applied punishment never persists: a
                    // Discord timeout with no infraction row is invisible to
                    // /history and un-appealable, and an infraction row with no
                    // timeout is a punishment the member never served.
                    note("timeout", error);
                    if (timeoutApplied) {
                        await member
                            .timeout(
                                null,
                                "Rolling back a failed automod timeout",
                            )
                            .catch((rollbackError) =>
                                note("timeout-rollback", rollbackError),
                            );
                    }
                    ClearScheduledMute(created.infractionId);
                    await Prisma.activeMute
                        .delete({
                            where: { infractionId: created.infractionId },
                        })
                        .catch(() => null);
                    await Prisma.userInfraction
                        .delete({
                            where: { infractionId: created.infractionId },
                        })
                        .catch((deleteError) =>
                            note("infraction-rollback", deleteError),
                        );
                    infractionAlive = false;
                    result.infractionId = null;
                    downgradeTo(
                        doDelete ? "delete" : "flag",
                        "the timeout failed and was rolled back",
                    );
                    result.executed = action;
                }
            }

            if (infractionAlive) {
                const modlog = await SendModlog(
                    created.infractionId,
                    message.guildId,
                );
                if (!modlog) {
                    result.errors.push(
                        "the moderation log could not be delivered",
                    );
                }
            }
        }
    }

    // Only tell the user when something actually happened to them; a "you were
    // flagged" DM for an untouched message is noise that teaches nothing.
    if (config.notify.dmUser && user && (doDelete || result.infractionId)) {
        const embeds = [
            buildUserNoticeEmbed({
                decisionId: input.decisionId,
                category,
                action: result.executed,
                config,
                guildName: guild?.name ?? null,
                content: message.content,
                now,
            }),
        ];
        const components: Array<ReturnType<typeof buildInfractionAppealRow>> =
            [];

        if (result.infractionId) {
            const infractionEmbed = await InfractionMessage(
                result.infractionId,
            ).catch(() => null);
            if (infractionEmbed) embeds.push(infractionEmbed);
            components.push(buildInfractionAppealRow(result.infractionId));
        }

        try {
            await user.send({ embeds, components });
        } catch (error) {
            if (discordErrorCode(error) !== DISCORD_CANNOT_DM_USER) {
                note("dm", error);
            }
        }
    }

    // ── Staff surfaces ──────────────────────────────────────────────────────

    const cardInput = {
        decisionId: input.decisionId,
        category,
        score: input.score,
        confidence: input.confidence,
        action: result.executed,
        plannedAction: input.plannedAction,
        shadow: input.shadow,
        signals: input.signals,
        message,
        author: user
            ? { tag: user.tag, avatarUrl: user.displayAvatarURL() }
            : null,
        downgradeNote: result.downgradeReason
            ? `Downgraded from ${result.downgradedFrom}: ${result.downgradeReason}`
            : null,
        now,
    };

    const review = buildDecisionCard(cardInput);
    const reviewSent = await sendStaffLog(
        "automodReview",
        { embeds: review.embeds, components: review.components },
        {
            sourceGuildId: message.guildId,
            sourceChannelId: message.channelId,
        },
    );
    if (reviewSent.delivered) {
        result.staffLogChannelId = reviewSent.channelId ?? null;
        result.staffLogMessageId = reviewSent.messageId ?? null;
    } else {
        result.errors.push(
            `review card not delivered (${reviewSent.reason ?? "unknown"})${
                reviewSent.error ? `: ${reviewSent.error}` : ""
            }`,
        );
    }

    if (doEscalate) {
        // A second, louder copy in the moderation channel where humans already
        // watch. Its ban/kick buttons are for a moderator to press; nothing in
        // this module can press them.
        const escalation = buildDecisionCard({
            ...cardInput,
            variant: "escalation",
        });
        const escalationSent = await sendStaffLog(
            "moderation",
            {
                embeds: escalation.embeds,
                components: escalation.components,
            },
            {
                sourceGuildId: message.guildId,
                sourceChannelId: message.channelId,
            },
        );
        if (!escalationSent.delivered) {
            result.errors.push(
                `escalation card not delivered (${
                    escalationSent.reason ?? "unknown"
                })`,
            );
        }
    }

    return result;
};
