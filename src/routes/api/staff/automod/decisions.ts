// The automod decision ledger, read two ways.
//
//   GET ?view=feed     , filtered rows for the review queue (the default)
//   GET ?view=precision, per-category review outcomes over 7 and 30 days
//
// Both are reads, so there is no CSRF check here; writing a verdict back onto a
// row is `review.ts`.

import type { Request, Response } from "express";

import {
    getPrecisionStats,
    listDecisions,
    type AutomodReviewOutcome,
} from "@/services/AutomodService/decisions";
import {
    AUTOMOD_ACTIONS,
    AUTOMOD_CATEGORIES,
    AUTOMOD_CATEGORY_LABELS,
    NO_CONTENT_CATEGORIES,
    type AutomodAction,
    type AutomodCategory,
    type DetectorSignal,
} from "@/services/AutomodService/types";
import {
    CONTENT_HIDDEN_NOTICE,
    canSeeDecisionContent,
    readQueryString,
    requireAutomodApi,
    resolveAutomodGuildScope,
    resolveRequestedGuildId,
} from "./_shared";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WINDOW_DAYS = 7;
const MAX_WINDOW_DAYS = 90;
const DEFAULT_LIMIT = 50;

/** Shown in the feed instead of the body. Long enough to judge a flag by. */
const FEED_CONTENT_PREVIEW = 400;

const CATEGORY_SET = new Set<string>(AUTOMOD_CATEGORIES);
const ACTION_SET = new Set<string>(AUTOMOD_ACTIONS);

/** `listDecisions` swallows datastore errors into an untyped empty array, so
 *  the row shape is asserted here rather than inferred. */
type DecisionRow = {
    id: string;
    guildId: string;
    channelId: string;
    messageId: string;
    authorId: string;
    category: string;
    score: number;
    confidence: number;
    action: string;
    plannedAction: string;
    shadow: boolean;
    signals: unknown;
    content: string | null;
    attachments?: string[] | null;
    jumpUrl: string | null;
    latencyMs: number;
    source: string;
    reviewOutcome: string | null;
    reviewedById: string | null;
    reviewedAt: Date | string | null;
    createdAt: Date | string;
};

const readSignals = (value: unknown): DetectorSignal[] =>
    Array.isArray(value) ? (value as DetectorSignal[]) : [];

const readNumber = (value: string, fallback: number) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
};

const iso = (value: Date | string | null | undefined) => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

export async function GET(req: Request, res: Response) {
    const context = await requireAutomodApi(req, res);
    if (!context) return;

    const scope = await resolveAutomodGuildScope(context);
    const resolved = resolveRequestedGuildId(
        scope,
        readQueryString(req.query.guildId),
    );
    if (!resolved.ok) {
        return res.status(400).json({ success: false, error: resolved.error });
    }
    const guildId = resolved.guildId;

    const days = Math.min(
        MAX_WINDOW_DAYS,
        Math.max(1, readNumber(readQueryString(req.query.days), DEFAULT_WINDOW_DAYS)),
    );

    if (readQueryString(req.query.view) === "precision") {
        // Two windows rather than one: a 7-day number moves fast enough to act
        // on, and the 30-day number is what says whether the 7-day one is noise.
        const [week, month] = await Promise.all([
            getPrecisionStats(guildId, 7 * DAY_MS),
            getPrecisionStats(guildId, 30 * DAY_MS),
        ]);

        const rows = AUTOMOD_CATEGORIES.map((category) => {
            const d7 = week[category];
            const d30 = month[category];
            // Precision is measured over REVIEWED rows only. Counting pending
            // rows either way would let an unreviewed backlog masquerade as a
            // score, silence is not a verdict.
            const reviewed7 = d7.confirmed + d7.dismissed;
            const reviewed30 = d30.confirmed + d30.dismissed;
            return {
                category,
                label: AUTOMOD_CATEGORY_LABELS[category],
                d7: {
                    ...d7,
                    reviewed: reviewed7,
                    precision: reviewed7 ? d7.confirmed / reviewed7 : null,
                },
                d30: {
                    ...d30,
                    reviewed: reviewed30,
                    precision: reviewed30 ? d30.confirmed / reviewed30 : null,
                },
            };
        });

        return res.json({ success: true, guildId, categories: rows });
    }

    const categoryFilter = readQueryString(req.query.category);
    const actionFilter = readQueryString(req.query.action);
    const shadowFilter = readQueryString(req.query.shadow);
    const reviewFilter = readQueryString(req.query.review);
    const authorId = readQueryString(req.query.authorId).trim();

    const canSeeContent = await canSeeDecisionContent(context);

    const rows = (await listDecisions({
        guildId,
        category: CATEGORY_SET.has(categoryFilter)
            ? (categoryFilter as AutomodCategory)
            : null,
        action: ACTION_SET.has(actionFilter)
            ? (actionFilter as AutomodAction)
            : null,
        shadow:
            shadowFilter === "true"
                ? true
                : shadowFilter === "false"
                  ? false
                  : null,
        reviewOutcome:
            reviewFilter === "pending" ||
            reviewFilter === "confirmed" ||
            reviewFilter === "false_positive"
                ? (reviewFilter as AutomodReviewOutcome | "pending")
                : null,
        authorId: authorId || null,
        sinceMs: days * DAY_MS,
        limit: Math.min(
            200,
            Math.max(1, readNumber(readQueryString(req.query.limit), DEFAULT_LIMIT)),
        ),
        skip: Math.max(0, readNumber(readQueryString(req.query.skip), 0)),
    })) as DecisionRow[];

    const decisions = rows.map((row) => {
        const category = row.category as AutomodCategory;
        const signals = readSignals(row.signals);
        // Child-safety rows are already written without content by
        // `recordDecision`; this is the second lock, so a row created before
        // that rule (or by a future writer that forgets it) still cannot render
        // its text on a dashboard.
        const withheld = NO_CONTENT_CATEGORIES.includes(category);
        const content = withheld
            ? null
            : canSeeContent
              ? (row.content ?? null)
              : CONTENT_HIDDEN_NOTICE;

        return {
            id: row.id,
            guildId: row.guildId,
            channelId: row.channelId,
            messageId: row.messageId,
            authorId: row.authorId,
            category,
            categoryLabel: AUTOMOD_CATEGORY_LABELS[category] ?? row.category,
            score: row.score,
            confidence: row.confidence,
            action: row.action,
            plannedAction: row.plannedAction,
            shadow: row.shadow === true,
            source: row.source,
            latencyMs: row.latencyMs,
            jumpUrl: row.jumpUrl ?? null,
            attachmentCount: Array.isArray(row.attachments)
                ? row.attachments.length
                : 0,
            content:
                typeof content === "string" &&
                content.length > FEED_CONTENT_PREVIEW
                    ? `${content.slice(0, FEED_CONTENT_PREVIEW)}…`
                    : content,
            contentWithheld: withheld
                ? "category"
                : canSeeContent
                  ? null
                  : "sensitive",
            families: Array.from(
                new Set(
                    signals
                        .map((signal) => signal?.family)
                        .filter(
                            (family): family is string =>
                                typeof family === "string" && family.length > 0,
                        ),
                ),
            ),
            // Behind the SAME gate as `content`, and for the same reason:
            // detector evidence interpolates the matched span of the message
            // (`Credential entry prompt: "enter your password"`), so returning
            // it to a viewer denied the body hands them verbatim fragments of
            // it. `families` stays, a family name is detector-authored and
            // carries no message text, which is what keeps the feed triageable
            // without the gate. Withheld rows still report `signalCount`.
            topEvidence:
                withheld || !canSeeContent
                    ? []
                    : signals
                          .slice(0, 3)
                          .map((signal) => signal?.evidence)
                          .filter(
                              (evidence): evidence is string =>
                                  typeof evidence === "string" &&
                                  evidence.length > 0,
                          ),
            signalCount: signals.length,
            reviewOutcome: row.reviewOutcome ?? null,
            reviewedById: row.reviewedById ?? null,
            reviewedAt: iso(row.reviewedAt),
            createdAt: iso(row.createdAt),
        };
    });

    return res.json({
        success: true,
        guildId,
        days,
        canSeeContent,
        decisions,
    });
}
