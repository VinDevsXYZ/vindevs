/**
 * The automod decision ledger.
 *
 * Every decision the engine reaches, in shadow mode as well as in enforcement,
 * lands here with the signals that produced it. Three things depend on that:
 *
 *  1. Repeat escalation reads prior decisions for an author in a category.
 *  2. Staff review writes a verdict back onto the row, which is what turns raw
 *     volume into a precision number.
 *  3. That precision number is the gate for promoting a guild out of shadow.
 *
 * Every export swallows datastore errors and returns an empty/safe value. This
 * module is called from the message-create path; a ledger write failing must
 * never be able to take the gateway down, and a decision that could not be
 * recorded is strictly better than a shard that died recording it.
 */

import { createHash } from "node:crypto";
import { Prisma } from "@/utils/prisma";
import {
    actionRank,
    AUTOMOD_CATEGORIES,
    NO_CONTENT_CATEGORIES,
    type AutomodAction,
    type AutomodCategory,
    type DetectorSignal,
} from "./types";

/**
 * Message text is stored truncated. The hash always covers the *full* content
 * so dedupe and "same payload, different account" correlation stay exact, while
 * the stored copy stays small enough that a raid cannot bloat the datastore.
 */
const MAX_STORED_CONTENT = 2_000;
/** Bounds the signals blob; the top signals are the ones staff read anyway. */
const MAX_STORED_SIGNALS = 24;
const MAX_STORED_ATTACHMENTS = 10;

const DEFAULT_PRIOR_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The lowest rung that counts as a prior OFFENCE.
 *
 * Anything below `delete` is an observation, not a sanction: `log` and `flag`
 * touched neither the message nor the member, and in shadow mode every decision
 * is clamped to one of those two. Counting them would mean a guild's very first
 * enforced action lands several rungs up the ladder on the strength of a bake-in
 * period nobody ever reviewed, see `countPriorDecisions`.
 */
const MIN_PRIOR_OFFENCE_ACTION: AutomodAction = "delete";

/**
 * How long after a decision was written a re-evaluation of the SAME message
 * updates that row instead of writing a second one.
 *
 * Discord's link unfurl arrives as a messageUpdate seconds later and is
 * deliberately re-evaluated (the unfurled page title is real intel), and authors
 * edit messages. Both used to mint a fresh row, two review cards, two entries
 * in the repeat-offence count, and a second trip through the executor for one
 * offence. A day is generous for "the same incident" while keeping an edit made
 * weeks later an event of its own.
 */
const REEVALUATION_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_STATS_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_RETENTION_DAYS = 90;

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;
/**
 * Ceiling on rows pulled when a filter has to be applied in memory. VinDB's
 * missing-field semantics make `reviewOutcome: null` unreliable in a `where`
 * clause (rows written before the column existed have no key at all), so the
 * pending/dismissed filters are applied after the fetch.
 */
const MAX_IN_MEMORY_SCAN = 2_000;

export type AutomodReviewOutcome = "confirmed" | "false_positive";

const fail = <T>(operation: string, fallback: T) => (error: unknown): T => {
    console.error(`[automod] ${operation} failed:`, error);
    return fallback;
};

/** sha256 of the exact string given. Callers decide whether to normalize first;
 *  the engine hashes raw content so identical payloads hash identically. */
export const hashContent = (content: string): string =>
    createHash("sha256").update(content ?? "", "utf8").digest("hex");

export type RecordDecisionInput = {
    guildId: string;
    channelId: string;
    messageId: string;
    authorId: string;
    category: AutomodCategory;
    score: number;
    confidence: number;
    /** What actually happened. */
    action: AutomodAction;
    /** What would have happened under full enforcement. */
    plannedAction: AutomodAction;
    shadow: boolean;
    signals: DetectorSignal[];
    content: string;
    attachments?: string[];
    jumpUrl?: string | null;
    latencyMs?: number;
    /** "local" for the deterministic layers, "ai"/"vision" when a model voted. */
    source?: string;
    infractionId?: string | null;
    staffLogChannelId?: string | null;
    staffLogMessageId?: string | null;
};

/**
 * Strip anything derived from the message body out of the stored signals.
 *
 * `match` is the literal fragment that tripped a detector, so for the
 * no-content categories it is message text by another name. `evidence` is
 * detector-authored prose and stays, otherwise the row tells staff nothing.
 */
const redactSignals = (signals: DetectorSignal[]): DetectorSignal[] =>
    signals.map((signal) => ({
        ...signal,
        match: undefined,
        spans: undefined,
    }));

export type RecordedDecision = {
    id: string;
    /**
     * True when this UPDATED the row an earlier evaluation of the same message
     * already wrote, rather than creating a new one.
     */
    reused: boolean;
    /**
     * The action that row already carried. Callers use it to tell a genuine
     * escalation (the unfurl revealed a phishing page) from a repeat of a
     * decision that has already been executed, re-running the executor for the
     * latter deletes an already-deleted message and issues a second infraction
     * for one offence.
     */
    previousAction: AutomodAction | null;
};

/**
 * The row an earlier evaluation of this exact message already wrote, if there
 * is one worth writing back onto.
 *
 * Scoped by `source` so the AI layer keeps its own row, the precision
 * dashboard measures it separately, which is the number that decides whether it
 * stays switched on. NOT scoped by category: a re-evaluation that lands on a
 * different category is a revised verdict on the same message, not a second
 * offence. A row a human has already ruled on is left alone; rewriting the
 * decision someone reviewed would quietly change what their verdict was about.
 */
const findReusableDecision = async (input: RecordDecisionInput) => {
    const rows = await Prisma.automodDecision
        .findMany({
            where: {
                guildId: input.guildId,
                messageId: input.messageId,
                source: input.source ?? "local",
                createdAt: {
                    gte: new Date(Date.now() - REEVALUATION_WINDOW_MS),
                },
            },
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { id: true, action: true, reviewOutcome: true },
        })
        .catch(fail("findReusableDecision", [] as Array<{
            id: string;
            action: string;
            reviewOutcome: string | null;
        }>));

    const existing = rows[0];
    if (!existing?.id || existing.reviewOutcome) return null;
    return existing;
};

export const recordDecision = async (
    input: RecordDecisionInput,
): Promise<RecordedDecision | null> => {
    const content = input.content ?? "";
    const contentHash = hashContent(content);

    // Child-safety decisions never persist the message anywhere: not the text,
    // not the matched fragment, not the attachment references. The hash is
    // enough to correlate repeats, and escalation carries the live evidence to
    // staff in-flight rather than through the database.
    const withholdContent = NO_CONTENT_CATEGORIES.includes(input.category);

    const signals = (input.signals ?? []).slice(0, MAX_STORED_SIGNALS);

    // Everything a re-evaluation is allowed to overwrite. The review columns and
    // `createdAt` are deliberately absent: the row keeps the identity, the age
    // and the verdict it already had.
    const data = {
        guildId: input.guildId,
        channelId: input.channelId,
        messageId: input.messageId,
        authorId: input.authorId,
        category: input.category,
        score: Math.round(input.score),
        confidence: input.confidence,
        action: input.action,
        plannedAction: input.plannedAction,
        shadow: input.shadow,
        signals: (withholdContent
            ? redactSignals(signals)
            : signals) as unknown as any,
        content: withholdContent ? null : content.slice(0, MAX_STORED_CONTENT),
        contentHash,
        attachments: withholdContent
            ? []
            : (input.attachments ?? []).slice(0, MAX_STORED_ATTACHMENTS),
        jumpUrl: input.jumpUrl ?? null,
        latencyMs: Math.max(0, Math.round(input.latencyMs ?? 0)),
        source: input.source ?? "local",
        infractionId: input.infractionId ?? null,
        staffLogChannelId: input.staffLogChannelId ?? null,
        staffLogMessageId: input.staffLogMessageId ?? null,
    };

    // One message is one decision. Discord's link unfurl and the author's own
    // edits both re-enter evaluation on purpose, and each used to append a
    // second row for the same offence, doubling the review cards staff triage,
    // the precision denominator, and the repeat-offence count.
    const existing = await findReusableDecision(input);
    if (existing) {
        const updated = await Prisma.automodDecision
            .update({
                where: { id: existing.id },
                // `staffLogChannelId`/`staffLogMessageId` are re-attached
                // asynchronously after the card is posted; a re-evaluation that
                // posts no new card must not blank the link to the card that is
                // already up there.
                data: {
                    ...data,
                    staffLogChannelId:
                        input.staffLogChannelId ?? undefined,
                    staffLogMessageId:
                        input.staffLogMessageId ?? undefined,
                },
                select: { id: true },
            })
            .catch(fail("recordDecision:update", null));

        if (updated?.id) {
            return {
                id: updated.id,
                reused: true,
                previousAction: existing.action as AutomodAction,
            };
        }
        // Fall through to a fresh insert: a decision that could not be written
        // at all is worse than a duplicate row.
    }

    const created = await Prisma.automodDecision
        .create({ data, select: { id: true } })
        .catch(fail("recordDecision", null));

    return created?.id
        ? { id: created.id, reused: false, previousAction: null }
        : null;
};

/**
 * How many prior OFFENCES this author has in this category.
 *
 * This number climbs the action ladder (`resolveAction`) and picks the timeout
 * duration (`resolveTimeoutMs`), so it has to mean "times this member was
 * actually sanctioned", not "rows the ledger happens to hold". Three things are
 * therefore excluded, and each of them was a real over-count:
 *
 *  - **Dismissed rows.** Escalating someone on the strength of mistakes the team
 *    already disowned is the failure mode that makes people stop trusting the
 *    filter.
 *  - **Observations.** Shadow-mode rows and `log`/`flag` rows never touched the
 *    message or the member. A guild that baked in shadow for a month would
 *    otherwise hand its very first enforced decision several free rungs, a
 *    first-ever action of `timeout`, driven entirely by decisions nobody
 *    enforced and nobody reviewed. A shadow row a human pressed **Confirm** on
 *    does count: that is a person saying the planned sanction was right, and the
 *    Confirm button applies it.
 *  - **Repeats of one message.** A single message can leave several rows, the
 *    local decision and the AI layer's separate row, plus historical duplicates
 *    from before re-evaluation wrote back onto the same row. Counting by
 *    distinct `messageId` keeps one message worth one offence.
 *
 * Every one of those exclusions makes the number smaller. That is the intended
 * direction: an under-counted repeat offender gets a shorter timeout, an
 * over-counted first-timer gets a punishment nobody could justify.
 */
export const countPriorDecisions = async (
    authorId: string,
    guildId: string | null,
    category: AutomodCategory,
    sinceMs: number = DEFAULT_PRIOR_WINDOW_MS,
): Promise<number> => {
    if (!authorId) return 0;

    const rows = await Prisma.automodDecision
        .findMany({
            where: {
                authorId,
                category,
                ...(guildId ? { guildId } : {}),
                createdAt: { gte: new Date(Date.now() - sinceMs) },
            },
            select: {
                id: true,
                messageId: true,
                action: true,
                plannedAction: true,
                shadow: true,
                reviewOutcome: true,
            },
        })
        .catch(fail("countPriorDecisions", [] as Array<{
            id: string;
            messageId: string | null;
            action: string | null;
            plannedAction: string | null;
            shadow: boolean | null;
            reviewOutcome: string | null;
        }>));

    // Filtered here rather than in the `where`, following this file's idiom:
    // rows predating a column have no key for it at all, so a `not`/equality
    // clause in `where` would silently drop them. `actionRank` returns -1 for an
    // unrecognised string, which fails the comparison, an unknown action is not
    // evidence of a sanction.
    const floor = actionRank(MIN_PRIOR_OFFENCE_ACTION);
    const offences = new Set<string>();

    for (const row of rows) {
        if (row.reviewOutcome === "false_positive") continue;

        const enforced =
            row.shadow !== true &&
            actionRank(row.action as AutomodAction) >= floor;
        const confirmedShadow =
            row.reviewOutcome === "confirmed" &&
            actionRank(row.plannedAction as AutomodAction) >= floor;
        if (!enforced && !confirmedShadow) continue;

        // `id` only as a fallback: a row with no messageId cannot be collapsed
        // against anything, and dropping it would under-count a real sanction.
        offences.add(row.messageId || `row:${row.id}`);
    }

    return offences.size;
};

export const setReviewOutcome = async (
    decisionId: string,
    outcome: AutomodReviewOutcome,
    reviewedById: string,
) => {
    if (!decisionId) return null;

    return Prisma.automodDecision
        .update({
            where: { id: decisionId },
            data: {
                reviewOutcome: outcome,
                reviewedById,
                reviewedAt: new Date(),
            },
        })
        .catch(fail("setReviewOutcome", null));
};

/** Links a decision to the staff card that was posted for it, so the card can
 *  be edited in place when the verdict changes. */
export const attachStaffLogMessage = async (
    decisionId: string,
    channelId: string,
    messageId: string,
): Promise<boolean> => {
    if (!decisionId) return false;

    const updated = await Prisma.automodDecision
        .update({
            where: { id: decisionId },
            data: {
                staffLogChannelId: channelId,
                staffLogMessageId: messageId,
            },
            select: { id: true },
        })
        .catch(fail("attachStaffLogMessage", null));

    return Boolean(updated);
};

export type ListDecisionsFilter = {
    guildId?: string | null;
    category?: AutomodCategory | null;
    action?: AutomodAction | null;
    shadow?: boolean | null;
    /** "pending" selects rows no one has reviewed yet. */
    reviewOutcome?: AutomodReviewOutcome | "pending" | null;
    authorId?: string | null;
    sinceMs?: number | null;
    limit?: number;
    skip?: number;
};

export const listDecisions = async (filter: ListDecisionsFilter = {}) => {
    const limit = Math.min(
        MAX_LIST_LIMIT,
        Math.max(1, Math.round(filter.limit ?? DEFAULT_LIST_LIMIT)),
    );
    const skip = Math.max(0, Math.round(filter.skip ?? 0));

    const where: Record<string, unknown> = {};
    if (filter.guildId) where.guildId = filter.guildId;
    if (filter.category) where.category = filter.category;
    if (filter.action) where.action = filter.action;
    if (typeof filter.shadow === "boolean") where.shadow = filter.shadow;
    if (filter.authorId) where.authorId = filter.authorId;
    if (filter.sinceMs) {
        where.createdAt = { gte: new Date(Date.now() - filter.sinceMs) };
    }

    // The review filter cannot go in `where` (see MAX_IN_MEMORY_SCAN), so when
    // one is set we over-fetch and page in memory instead.
    const reviewFilter = filter.reviewOutcome ?? null;
    const take = reviewFilter ? MAX_IN_MEMORY_SCAN : skip + limit;

    const rows = await Prisma.automodDecision
        .findMany({
            where,
            orderBy: { createdAt: "desc" },
            take,
        })
        .catch(fail("listDecisions", [] as any[]));

    const filtered = reviewFilter
        ? rows.filter((row: { reviewOutcome: string | null }) =>
              reviewFilter === "pending"
                  ? !row.reviewOutcome
                  : row.reviewOutcome === reviewFilter,
          )
        : rows;

    return filtered.slice(skip, skip + limit);
};

export const getDecision = async (id: string) => {
    if (!id) return null;
    return Prisma.automodDecision
        .findUnique({ where: { id } })
        .catch(fail("getDecision", null));
};

export type PrecisionBucket = {
    total: number;
    confirmed: number;
    dismissed: number;
    pending: number;
};

const emptyBucket = (): PrecisionBucket => ({
    total: 0,
    confirmed: 0,
    dismissed: 0,
    pending: 0,
});

/**
 * Per-category review outcomes over a window.
 *
 * This is the number that decides whether a guild is allowed to leave shadow
 * mode: a category with a pile of dismissals has not earned the right to delete
 * anyone's messages, however good its raw volume looks. Grouped in memory
 * because the datastore has no `groupBy`.
 */
export const getPrecisionStats = async (
    guildId: string | null,
    sinceMs: number = DEFAULT_STATS_WINDOW_MS,
): Promise<Record<AutomodCategory, PrecisionBucket>> => {
    // Every category is present with zeros rather than only the ones that fired,
    // so the dashboard can render a stable table and callers can index the
    // result without a null check.
    const stats = {} as Record<AutomodCategory, PrecisionBucket>;
    for (const category of AUTOMOD_CATEGORIES) stats[category] = emptyBucket();

    const rows = await Prisma.automodDecision
        .findMany({
            where: {
                ...(guildId ? { guildId } : {}),
                createdAt: { gte: new Date(Date.now() - sinceMs) },
            },
            select: { category: true, reviewOutcome: true },
        })
        .catch(fail("getPrecisionStats", [] as Array<{
            category: string;
            reviewOutcome: string | null;
        }>));

    for (const row of rows) {
        const category = row.category as AutomodCategory;
        // Guards rows written under a category the product has since dropped.
        const bucket = (stats[category] ??= emptyBucket());
        bucket.total += 1;
        if (row.reviewOutcome === "confirmed") bucket.confirmed += 1;
        else if (row.reviewOutcome === "false_positive") bucket.dismissed += 1;
        else bucket.pending += 1;
    }

    return stats;
};

/**
 * Delete decisions older than the retention window.
 *
 * Storing message content is a retention obligation, not a free lunch: this is
 * where it is discharged. Run it on a schedule, without it the ledger keeps
 * every flagged message forever, which is both a privacy problem and a promise
 * nobody made to the people in these servers.
 */
export const sweepExpiredDecisions = async (
    retentionDays: number = DEFAULT_RETENTION_DAYS,
): Promise<number> => {
    const days = Math.max(1, Math.round(retentionDays));
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const result = await Prisma.automodDecision
        .deleteMany({ where: { createdAt: { lt: cutoff } } })
        .catch(fail("sweepExpiredDecisions", { count: 0 }));

    return result?.count ?? 0;
};
