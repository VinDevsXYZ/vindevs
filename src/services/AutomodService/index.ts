/**
 * AutomodService, public entry point.
 *
 * This is the only file that knows about discord.js. It adapts a gateway
 * `Message` into the engine's plain input shape, applies the immunity ladder,
 * executes whatever the scorer decided, and records the decision.
 *
 * Everything here is wrapped: an automod failure must never disturb the message
 * pipeline. The worst outcome of a bug in this file should be "automod did
 * nothing", never "the bot stopped processing messages".
 */

import NodeCache from "node-cache";
import { ChannelType, type GuildMember, type Message } from "discord.js";
import { container } from "@sapphire/framework";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasAnyDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { isManagedGuild } from "@/utils/guildDirectoryCache";
import { runDetachedTask } from "@/utils/backgroundTask";
import { executeAction } from "./actions";
import { getAutomodConfig } from "./config";
import {
    countPriorDecisions,
    hashContent,
    recordDecision,
    attachStaffLogMessage,
} from "./decisions";
import { evaluateInput, isPriorFlaggedUser, skippedVerdict } from "./engine";
import { primeDomainCache, recordDomainHit } from "./domains";
import { resolveTimeoutMs } from "./scoring";
import { recordAttachmentsForMedia } from "./detectors/media";
import { recordMessageForSpam } from "./detectors/spam";
import { classifyWithAi } from "./aiClassifier";
import {
    actionRank,
    AUTOMOD_CATEGORIES,
    NO_CONTENT_CATEGORIES,
    type AutomodAttachment,
    type AutomodCategory,
    type AutomodEmbed,
    type AutomodMessageInput,
    type AutomodVerdict,
    type DetectorSignal,
} from "./types";

export * from "./types";
export { getAutomodConfig, saveAutomodConfig } from "./config";
export { evaluateInput, getLatencyStats } from "./engine";
export { loadLexicon, reloadLexicon, getGuildLexicon } from "./lexicon";

/** Same message + same content is only evaluated once per window; Discord can
 *  redeliver, and an edit that changes nothing still fires messageUpdate. */
const evaluationDedupe = new NodeCache({ stdTTL: 300, checkperiod: 120 });

/** One removal DM per author per window, so a burst does not become a DM flood. */
const noticeDedupe = new NodeCache({ stdTTL: 300, checkperiod: 120 });

/** How far back repeat-offence counting looks. This is a DURATION passed
 *  straight to `countPriorDecisions`, which subtracts it from now itself,
 *  passing an absolute timestamp here silently widens the window to "forever". */
const PRIOR_DECISION_WINDOW_MS = 30 * 24 * 60 * 60_000;

const toAttachment = (attachment: {
    id: string;
    url: string;
    proxyURL?: string | null;
    name?: string | null;
    contentType?: string | null;
    size?: number | null;
    width?: number | null;
    height?: number | null;
    spoiler?: boolean;
}): AutomodAttachment => ({
    id: attachment.id,
    url: attachment.url,
    proxyUrl: attachment.proxyURL ?? null,
    name: attachment.name ?? null,
    contentType: attachment.contentType ?? null,
    size: attachment.size ?? 0,
    width: attachment.width ?? null,
    height: attachment.height ?? null,
    spoiler: attachment.spoiler ?? false,
});

const toEmbed = (embed: {
    title?: string | null;
    description?: string | null;
    url?: string | null;
    provider?: { name?: string | null } | null;
    author?: { name?: string | null } | null;
    footer?: { text?: string | null } | null;
}): AutomodEmbed => ({
    title: embed.title ?? null,
    description: embed.description ?? null,
    url: embed.url ?? null,
    providerName: embed.provider?.name ?? null,
    authorName: embed.author?.name ?? null,
    footerText: embed.footer?.text ?? null,
});

/** Channel, its category, and its category's parent, matching the 3-level
 *  exemption idiom the message audit log already uses. */
const buildChannelChain = (message: Message): string[] => {
    const chain: string[] = [message.channelId];
    const channel = message.channel as {
        parentId?: string | null;
        parent?: { parentId?: string | null } | null;
    };
    if (channel?.parentId) chain.push(channel.parentId);
    if (channel?.parent?.parentId) chain.push(channel.parent.parentId);
    return chain;
};

const isNsfwChannel = (message: Message): boolean => {
    const channel = message.channel as { nsfw?: boolean; parent?: { nsfw?: boolean } };
    if (channel?.nsfw === true) return true;
    // Threads inherit their parent's NSFW flag.
    if (
        message.channel.type === ChannelType.PublicThread ||
        message.channel.type === ChannelType.PrivateThread ||
        message.channel.type === ChannelType.AnnouncementThread
    ) {
        return channel?.parent?.nsfw === true;
    }
    return false;
};

/**
 * Bump the hit counter for every domain a link signal named.
 *
 * Detectors are pure and deliberately do not write, so the counter is
 * incremented here instead. Fire-and-forget: a failed counter update is not
 * worth delaying moderation for.
 */
const recordDomainHits = (signals: DetectorSignal[]) => {
    const seen = new Set<string>();
    for (const item of signals) {
        if (!item.family.startsWith("links:")) continue;
        if (!item.match || seen.has(item.match)) continue;
        seen.add(item.match);
        runDetachedTask("automod:domain-hit", () => recordDomainHit(item.match!));
    }
};

export type AutomodOutcome = {
    verdict: AutomodVerdict;
    decisionId?: string | null;
    executed?: string;
};

/**
 * Immunity ladder, cheapest checks first.
 *
 * Staff are *log-only* rather than exempt: their behaviour stays auditable, but
 * the bot does not discipline the people who run the server. Superusers are
 * skipped outright in every guild, note this is stricter than `/warn`, which
 * only applies superuser immunity inside production guilds.
 */
const resolveImmunity = async (
    message: Message,
    exemptRoleIds: string[],
    exemptChannelIds: string[],
    channelChain: string[],
): Promise<{ skip?: AutomodVerdict["skipped"]; logOnly: boolean }> => {
    if (canManageVinDevsStaff(message.author.id)) return { skip: "superuser", logOnly: true };

    const member = message.member as GuildMember | null;
    if (member && exemptRoleIds.length) {
        for (const roleId of exemptRoleIds) {
            if (member.roles.cache.has(roleId)) {
                return { skip: "exempt_role", logOnly: true };
            }
        }
    }

    if (exemptChannelIds.length) {
        for (const id of channelChain) {
            if (exemptChannelIds.includes(id)) {
                return { skip: "exempt_channel", logOnly: true };
            }
        }
    }

    let logOnly = false;
    try {
        const access = await resolveStaffAccessSnapshot(message.author.id);
        if (access && hasAnyDepartment(access)) logOnly = true;
    } catch {
        // Staff lookup failure must not grant or deny immunity loudly; fall
        // through to the permission check below.
    }

    if (
        !logOnly &&
        member?.permissions?.has?.("ManageMessages")
    ) {
        logOnly = true;
    }

    return { logOnly };
};

/**
 * Author context, minus the repeat history.
 *
 * `priorDecisions` is deliberately seeded at 0 and filled in by
 * `evaluateMessage` once a verdict exists: the count is PER CATEGORY, and at
 * this point there is no category, asking for one here would mean either a
 * lookup per category on every message, or (as it used to) a permanent zero.
 * Nothing between here and that assignment reads the field.
 */
const buildAuthorContext = async (message: Message) => {
    const member = message.member as GuildMember | null;
    const now = Date.now();
    const priorFlagged = await isPriorFlaggedUser(message.author.id).catch(
        () => false,
    );

    return {
        userId: message.author.id,
        accountAgeMs: now - message.author.createdTimestamp,
        guildTenureMs: member?.joinedTimestamp
            ? now - member.joinedTimestamp
            : null,
        roleIds: member ? Array.from(member.roles.cache.keys()) : [],
        priorFlagged,
        priorDecisions: 0,
        isStaff: false,
    };
};

const buildMessageInput = async (
    message: Message,
    isEdit: boolean,
): Promise<AutomodMessageInput> => ({
    messageId: message.id,
    guildId: message.guildId!,
    channelId: message.channelId,
    channelChain: buildChannelChain(message),
    channelNsfw: isNsfwChannel(message),
    content: message.content ?? "",
    authorId: message.author.id,
    author: await buildAuthorContext(message),
    mentionedUserIds: Array.from(message.mentions.users.keys()),
    mentionsEveryone: message.mentions.everyone,
    isReply: Boolean(message.reference?.messageId),
    attachments: Array.from(message.attachments.values()).map(toAttachment),
    embeds: message.embeds.map(toEmbed),
    jumpUrl: message.url ?? null,
    isEdit,
});

/**
 * Evaluate one message end to end.
 *
 * Returns the verdict for observability; callers (the listeners) ignore it.
 */
export const evaluateMessage = async (
    message: Message,
    options: { isEdit?: boolean } = {},
): Promise<AutomodOutcome> => {
    try {
        if (message.author?.bot) return { verdict: skippedVerdict("bot") };
        if (message.channel.isDMBased()) return { verdict: skippedVerdict("dm") };
        if (!message.guildId) return { verdict: skippedVerdict("dm") };
        if (!(await isManagedGuild(message.guildId))) {
            return { verdict: skippedVerdict("unmanaged_guild") };
        }

        const config = await getAutomodConfig(message.guildId);
        if (config.mode === "off") {
            return { verdict: skippedVerdict("disabled") };
        }

        // Keep the domain cache from going stale. `primeDomainCache` returns
        // immediately while the cache is warm, so this is a no-op on all but
        // roughly one message a minute; it is detached because the link
        // detector reads the cache synchronously and a domain blocked by
        // another process would otherwise never arrive until a restart.
        runDetachedTask("automod:prime-domains", () => primeDomainCache());

        const content = message.content ?? "";
        if (!content.trim().length && message.attachments.size === 0) {
            return { verdict: skippedVerdict("empty") };
        }

        // The embed count is part of the key so a link unfurl, which arrives as
        // a messageUpdate with identical content, is still evaluated. Without
        // it the unfurled page title, our best free intel on a scam link, would
        // be deduped away.
        const dedupeKey = `${message.id}:${hashContent(content)}:${message.embeds.length}`;
        if (evaluationDedupe.get(dedupeKey)) {
            return { verdict: skippedVerdict("duplicate") };
        }
        evaluationDedupe.set(dedupeKey, true);

        const channelChain = buildChannelChain(message);
        const immunity = await resolveImmunity(
            message,
            config.exemptRoleIds,
            config.exemptChannelIds,
            channelChain,
        );
        if (immunity.skip) return { verdict: skippedVerdict(immunity.skip) };

        const input = await buildMessageInput(message, options.isEdit === true);

        // Velocity/fanout state is recorded before detection so the current
        // message counts toward its own burst. Both are no-ops on edits, a
        // message its author keeps fixing typos in must not manufacture
        // velocity.
        const now = Date.now();
        recordMessageForSpam({ message: input, now });
        recordAttachmentsForMedia({ message: input, now });

        // First pass with no repeat context; a second cheap lookup only happens
        // when something actually tripped.
        let verdict = await evaluateInput(input, config);

        if (verdict.category && verdict.action !== "none") {
            const priors = await countPriorDecisions(
                input.authorId,
                input.guildId,
                verdict.category,
                PRIOR_DECISION_WINDOW_MS,
            ).catch(() => 0);

            // Written back onto the input, not merely handed to the
            // re-evaluation. `resolveTimeoutMs` below, the scam detector's
            // author-history modifier and the "Automod decisions (30d)" line on
            // the staff card all read `input.author.priorDecisions`, and
            // `buildAuthorContext` cannot fill it in, at build time there is no
            // category to count against yet. Leaving it at 0 pinned every
            // timeout to the first rung of the ladder (10 minutes for a fifth
            // offence as much as a first) and told staff every repeat offender
            // had a clean record.
            input.author.priorDecisions = priors;

            if (priors > 0) {
                verdict = await evaluateInput(input, config, {
                    priorOffencesByCategory: {
                        [verdict.category]: priors,
                    } as Partial<Record<AutomodCategory, number>>,
                });
            }
        }

        if (!verdict.category || verdict.action === "none") {
            queueAiUpgrade(message, input, config, verdict);
            return { verdict };
        }

        // Staff are logged, never enforced against.
        const effective: AutomodVerdict = immunity.logOnly
            ? { ...verdict, action: "log", shadow: true }
            : verdict;
        const category = effective.category!;

        // Redaction for the no-content categories is `recordDecision`'s job,
        // it is the single place that decides what reaches storage, so there is
        // no second copy of that rule to drift.
        const decision = await recordDecision({
            guildId: input.guildId,
            channelId: input.channelId,
            messageId: input.messageId,
            authorId: input.authorId,
            category,
            score: effective.score,
            confidence: effective.confidence,
            action: effective.action,
            plannedAction: effective.plannedAction,
            shadow: effective.shadow,
            signals: effective.signals,
            content,
            attachments: input.attachments.map((attachment) => attachment.url),
            jumpUrl: input.jumpUrl,
            latencyMs: Math.round(effective.latencyMs),
            source: "local",
        });

        // Domain hit counts feed the staff dashboard's "what is actually being
        // posted" view. Detached because it is a write on the hot path and
        // nothing downstream waits on it. Skipped when the row was reused: one
        // posted link is one hit, and the unfurl re-evaluation would otherwise
        // count every link in the server twice.
        if (!decision?.reused) recordDomainHits(effective.signals);

        // Without a decision row there is no id to put on the review card's
        // buttons, so a card would be un-actionable. Log and stop rather than
        // post something staff cannot resolve.
        if (!decision?.id) {
            console.error(
                "Automod could not persist a decision; skipping enforcement.",
            );
            return { verdict: effective };
        }

        // `recordDecision` writes a re-evaluation back onto the row the first
        // pass created, so `reused` means "this message has already been
        // through the executor". Re-running it when the verdict has not got any
        // worse would delete an already-deleted message, post a second review
        // card for one offence and hand the author a second infraction, the
        // routine case, because Discord's link unfurl re-enters evaluation by
        // design (see the dedupe key above) and edits do too. A verdict that
        // genuinely escalated (the unfurled page title turned a link into
        // phishing) still runs: that is what re-evaluating is for.
        if (
            decision.reused &&
            actionRank(effective.action) <=
                actionRank(decision.previousAction ?? "none")
        ) {
            return {
                verdict: effective,
                decisionId: decision.id,
                executed: "none",
            };
        }

        // The DM dedupe is applied by suppressing the notice in config rather
        // than by a separate flag, so `executeAction` keeps one source of truth
        // for whether the offender hears about it.
        const notifySuppressed = Boolean(
            noticeDedupe.get(`${input.guildId}:${input.authorId}`),
        );
        const effectiveConfig = notifySuppressed
            ? { ...config, notify: { ...config.notify, dmUser: false } }
            : config;

        const result = await executeAction({
            action: effective.action,
            plannedAction: effective.plannedAction,
            shadow: effective.shadow,
            category,
            score: effective.score,
            confidence: effective.confidence,
            signals: effective.signals,
            decisionId: decision.id,
            message: input,
            config: effectiveConfig,
            discordMessage: message,
            member: message.member as GuildMember | null,
            timeoutMs: resolveTimeoutMs(
                config,
                category,
                input.author.priorDecisions,
            ),
            now,
        });

        if (
            config.notify.dmUser &&
            actionRank(result.executed) >= actionRank("delete")
        ) {
            noticeDedupe.set(`${input.guildId}:${input.authorId}`, true);
        }

        const logChannelId = result.staffLogChannelId;
        const logMessageId = result.staffLogMessageId;
        if (logChannelId && logMessageId) {
            runDetachedTask("automod:attach-staff-log", () =>
                attachStaffLogMessage(decision.id, logChannelId, logMessageId),
            );
        }

        queueAiUpgrade(message, input, config, effective, decision.id);

        return {
            verdict: effective,
            decisionId: decision.id,
            executed: result.executed,
        };
    } catch (error) {
        console.error("Automod evaluation failed:", error);
        return { verdict: skippedVerdict("empty") };
    }
};

/**
 * Hand the message to the AI layer, detached.
 *
 * The AI layer shares a process-wide single-slot queue with every other AI
 * feature in the product, and provider backoff sleeps happen *inside* that
 * queue. Putting it anywhere near the synchronous path would let one chatty
 * guild stall the document assistant. Its verdict can only raise a decision to
 * a review card, it can never punish.
 */
const queueAiUpgrade = (
    message: Message,
    input: AutomodMessageInput,
    config: Awaited<ReturnType<typeof getAutomodConfig>>,
    verdict: AutomodVerdict,
    decisionId: string | null = null,
) => {
    if (!config.ai.textEnabled) return;
    runDetachedTask("automod:ai-classify", async () => {
        await classifyWithAi({ message, input, config, verdict, decisionId });
    });
};

export const AUTOMOD_CATEGORY_LIST = AUTOMOD_CATEGORIES;
