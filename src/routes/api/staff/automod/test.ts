// Automod test bench.
//
// Replays a pasted message through the exact synchronous layers the gateway
// runs, and returns the whole trace: every signal, the per-category aggregate,
// and the rung each category resolved to. This is how a false positive gets
// reproduced in ten seconds instead of argued about.
//
// Two properties this route must never lose:
//
//  1. It writes nothing. No decision row, no domain hit counter, no infraction.
//     `evaluateInput` is pure with respect to Discord and the datastore, and
//     nothing here re-adds the side effects `evaluateMessage` layers on top.
//  2. It does not disturb live state. `recordMessageForSpam` /
//     `recordAttachmentsForMedia` are NOT called, so a replay cannot manufacture
//     velocity for a real author, and the two detector caches are wiped around
//     the evaluation so the bench neither reads nor leaves burst state.

import type { Request, Response } from "express";

import { getAutomodConfig } from "@/services/AutomodService/config";
import { evaluateInput } from "@/services/AutomodService/engine";
import {
    DEFAULT_THRESHOLDS,
    meetsFamilyGate,
    resolveAction,
} from "@/services/AutomodService/scoring";
import { resetSpamState } from "@/services/AutomodService/detectors/spam";
import { resetMediaState } from "@/services/AutomodService/detectors/media";
import {
    AUTOMOD_CATEGORY_LABELS,
    type AutomodCategory,
    type AutomodMessageInput,
    type GuildAutomodConfig,
} from "@/services/AutomodService/types";
import {
    readBodyString,
    requireAutomodMutation,
    resolveAutomodGuildScope,
    resolveRequestedGuildId,
} from "./_shared";

/** Discord's own message ceiling; longer input is a paste accident. */
const MAX_TEST_CONTENT = 4_000;

/**
 * Synthetic ids. They are deliberately not snowflake-shaped so nothing that
 * reads a bench trace can mistake it for a real message, and so the commerce /
 * report channel overlay below cannot collide with a real channel id.
 */
const BENCH_CHANNEL_ID = "automod-test-bench:channel";
const BENCH_MESSAGE_ID = "automod-test-bench:message";
const BENCH_AUTHOR_ID = "automod-test-bench:author";
const BENCH_MENTION_ID = "automod-test-bench:mention";

/** "Author is new", inside every newcomer gate the detectors apply. */
const NEW_ACCOUNT_AGE_MS = 2 * 24 * 60 * 60 * 1000;
const NEW_TENURE_MS = 20 * 60_000;
/** ...and comfortably outside all of them when the toggle is off. */
const ESTABLISHED_ACCOUNT_AGE_MS = 3 * 365 * 24 * 60 * 60 * 1000;
const ESTABLISHED_TENURE_MS = 200 * 24 * 60 * 60 * 1000;

const readBoolean = (value: unknown) => value === true || value === "true";

const thresholdsFor = (
    config: GuildAutomodConfig,
    category: AutomodCategory,
) => ({
    ...DEFAULT_THRESHOLDS[category],
    ...(config.categories?.[category]?.thresholds ?? {}),
});

export async function POST(req: Request, res: Response) {
    // A mutation guard on a read-shaped route: the bench is a POST because the
    // pasted message belongs in a body rather than a URL, and message text must
    // never land in a query string or an access log.
    const context = await requireAutomodMutation(req, res);
    if (!context) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const scope = await resolveAutomodGuildScope(context);
    const resolved = resolveRequestedGuildId(
        scope,
        readBodyString(body.guildId, 100),
    );
    if (!resolved.ok) {
        return res.status(400).json({ success: false, error: resolved.error });
    }
    if (!resolved.guildId) {
        // Detection is per-guild by construction (thresholds, exemptions, local
        // terms), so there is no "all guilds" answer to give here.
        return res.status(400).json({
            success: false,
            error: "Pick one server to test against.",
        });
    }
    const guildId = resolved.guildId;

    // Not trimmed: leading/trailing whitespace is part of what a detector sees,
    // and every span offset the client highlights is an index into this string.
    const content =
        typeof body.content === "string"
            ? body.content.slice(0, MAX_TEST_CONTENT)
            : "";
    if (!content.trim().length) {
        return res.status(400).json({
            success: false,
            error: "Paste a message to test.",
        });
    }

    const commerce = readBoolean(body.commerce);
    const report = readBoolean(body.report);
    const nsfw = readBoolean(body.nsfw);
    const newAccount = readBoolean(body.newAccount);
    const mentions = readBoolean(body.mentions);

    const stored = await getAutomodConfig(guildId);

    // `getAutomodConfig` returns the CACHED object by reference, the same one
    // the gateway reads on every message in this guild. Mutating it here would
    // silently reconfigure live enforcement, so the channel-context toggles are
    // applied to a copy that only this request sees.
    const config: GuildAutomodConfig = {
        ...stored,
        commerceChannelIds: commerce ? [BENCH_CHANNEL_ID] : [],
        reportChannelIds: report ? [BENCH_CHANNEL_ID] : [],
    };

    const now = Date.now();
    const input: AutomodMessageInput = {
        messageId: BENCH_MESSAGE_ID,
        guildId,
        channelId: BENCH_CHANNEL_ID,
        channelChain: [BENCH_CHANNEL_ID],
        channelNsfw: nsfw,
        content,
        authorId: BENCH_AUTHOR_ID,
        author: {
            userId: BENCH_AUTHOR_ID,
            accountAgeMs: newAccount
                ? NEW_ACCOUNT_AGE_MS
                : ESTABLISHED_ACCOUNT_AGE_MS,
            guildTenureMs: newAccount ? NEW_TENURE_MS : ESTABLISHED_TENURE_MS,
            roleIds: [],
            // Both are real-author history the bench has no business inventing:
            // a synthetic author has never been scamlogged and has no priors.
            priorFlagged: false,
            priorDecisions: 0,
            isStaff: false,
        },
        mentionedUserIds: mentions ? [BENCH_MENTION_ID] : [],
        mentionsEveryone: false,
        isReply: false,
        attachments: [],
        embeds: [],
        jumpUrl: null,
    };

    // The spam and media detectors read process-local windows shared with the
    // live gateway. Clearing on both sides is what the reset hooks exist for:
    // without the leading reset a replay would inherit whatever burst state
    // happened to be in memory, and without the trailing one the bench would
    // leave its own. The cost is real and worth naming, a bench run drops the
    // in-flight velocity/fanout windows for every guild in this process, which
    // is recoverable (they refill from live traffic within seconds) in a way
    // that a poisoned trace is not.
    resetSpamState();
    resetMediaState();

    let verdict;
    try {
        verdict = await evaluateInput(input, config, { now });
    } catch (error) {
        console.error("Automod test bench evaluation failed:", error);
        return res.status(500).json({
            success: false,
            error: "The engine could not evaluate that message.",
        });
    } finally {
        resetSpamState();
        resetMediaState();
    }

    const categories = verdict.categories.map((entry) => ({
        category: entry.category,
        label: AUTOMOD_CATEGORY_LABELS[entry.category] ?? entry.category,
        score: entry.score,
        families: entry.families,
        confidence: entry.confidence,
        enabled: config.categories?.[entry.category]?.enabled !== false,
        thresholds: thresholdsFor(config, entry.category),
        // Why a category with a high score can still resolve to nothing: the
        // combinatorial categories need corroboration from independent signal
        // families before they may act.
        corroborated: meetsFamilyGate(entry),
        action: resolveAction(entry, config),
        signalCount: entry.signals.length,
    }));

    return res.json({
        success: true,
        guildId,
        // The guild's real posture, not the bench overlay, staff need to know
        // whether the resolved action would actually have happened.
        mode: stored.mode,
        enforceAfter: stored.enforceAfter,
        enforceCategories: stored.enforceCategories,
        toggles: { commerce, report, nsfw, newAccount, mentions },
        verdict: {
            category: verdict.category,
            categoryLabel: verdict.category
                ? (AUTOMOD_CATEGORY_LABELS[verdict.category] ??
                  verdict.category)
                : null,
            score: verdict.score,
            confidence: verdict.confidence,
            action: verdict.action,
            plannedAction: verdict.plannedAction,
            shadow: verdict.shadow,
            latencyMs: verdict.latencyMs,
        },
        categories,
        // Full fidelity, including `match` and `spans`. This is a staff-only
        // surface and the message was typed by the person reading the trace.
        signals: verdict.signals,
    });
}
