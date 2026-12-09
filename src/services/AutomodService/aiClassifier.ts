/**
 * Layer 5, AI text classification.
 *
 * Everything the deterministic layers cannot express lives here: veiled threats
 * with no lexical marker ("it'd be a shame if something happened to your
 * account"), contemptuous phrasing that contains no insult, and scam pitches
 * written in wording nobody has added to a lexicon yet.
 *
 * Three hard constraints shape this file:
 *
 *  1. It is ALWAYS detached. `AiAssistService` serialises every AI call in the
 *     product through a single-slot queue, and provider backoff sleeps happen
 *     inside that queue. Anything on the gateway path would let one chatty
 *     guild stall the document assistant.
 *  2. Its verdict caps at `flag`. An AI classification can raise a message to a
 *     staff review card; it can never delete, warn, or time anyone out. A model
 *     that is wrong 5% of the time is a fine triage tool and an unacceptable
 *     judge.
 *  3. It is off by default and budgeted. `config.ai.textEnabled` starts false.
 *
 * PROVIDER: pinned to OpenRouter, deliberately, with no fallback chain. Every
 * other AI feature in the product resolves a provider ORDER and walks it until
 * one answers; moderation does not, because "the classifier quietly answered
 * from a different vendor" is not something anyone would notice until a bill or
 * a data-handling question arrived. If OpenRouter is not configured the layer
 * simply stays off, the deterministic detectors are unaffected and carry the
 * whole feature on their own.
 *
 * MODELS: free tier only. This layer deliberately does NOT use the shared
 * OpenRouter pool, because that pool ends in `openai/gpt-4o-mini`,
 * `google/gemini-2.0-flash-001` and `anthropic/claude-3.5-haiku`, paid models
 * it silently rotates onto the moment the free ones rate-limit. Automod runs on
 * every message in every guild, so that fallback is precisely where an
 * unbounded bill would come from, and it would arrive without anyone choosing
 * it. The pool here is `:free` variants only, and a model without that suffix
 * is dropped unless an operator explicitly opts in with
 * `AUTOMOD_AI_ALLOW_PAID_MODELS=1`. If nothing survives, the layer stays off.
 */

import type { Message } from "discord.js";
import {
    callAiJson,
    isProviderConfigured,
    type AiProvider,
} from "@/services/AiAssistService";
import { persistentCacheStore } from "@/services/CacheStore";
import { executeAction } from "./actions";
import { aiDisabledByEnv, tryConsumeAiText } from "./budget";
import {
    isAiCircuitOpen,
    recordAiFailure,
    recordAiSuccess,
} from "./circuitBreaker";
import { hashContent, recordDecision } from "./decisions";
import {
    AUTOMOD_CATEGORIES,
    actionRank,
    NO_CONTENT_CATEGORIES,
    type AutomodCategory,
    type AutomodMessageInput,
    type AutomodVerdict,
    type DetectorSignal,
    type GuildAutomodConfig,
} from "./types";

const CACHE_NAMESPACE = "automod-ai-text";
const CACHE_TTL_MS = 7 * 24 * 60 * 60_000;

/** The only provider this layer will talk to. See the file header. */
export const AUTOMOD_AI_PROVIDER: AiProvider = "openrouter";

/**
 * Free-tier OpenRouter models, tried in order.
 *
 * Matches the free set the repo already configures as OpenRouter defaults, so
 * this is not a new vendor relationship, just the paid tail removed.
 */
const DEFAULT_FREE_MODELS = [
    "nvidia/nemotron-3-super-120b-a12b:free",
    "arcee-ai/trinity-large-preview:free",
    "google/gemma-4-31b-it:free",
    "meta-llama/llama-3.3-70b-instruct:free",
    "qwen/qwen-2.5-72b-instruct:free",
];

/** OpenRouter marks its no-cost variants with this suffix. */
const FREE_MODEL_SUFFIX = ":free";

const allowPaidModels =
    process.env.AUTOMOD_AI_ALLOW_PAID_MODELS === "1" ||
    process.env.AUTOMOD_AI_ALLOW_PAID_MODELS === "true";

const parseModelList = (raw: string | undefined): string[] =>
    (raw ?? "")
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean);

/**
 * The model pool for this layer.
 *
 * `AUTOMOD_AI_MODELS` overrides the default list. Either way the result is
 * filtered to `:free` variants unless paid models are explicitly allowed,
 * an operator who names a paid model without setting that flag gets it dropped
 * rather than billed, which is the safe direction for a per-message classifier.
 */
export const resolveAutomodAiModels = (): string[] => {
    const configured = parseModelList(process.env.AUTOMOD_AI_MODELS);
    const pool = configured.length ? configured : DEFAULT_FREE_MODELS;
    if (allowPaidModels) return pool;
    return pool.filter((model) =>
        model.toLowerCase().endsWith(FREE_MODEL_SUFFIX),
    );
};

/** True when the pinned provider can actually serve a call AND there is at
 *  least one permitted model. Surfaced on the automod health endpoint so
 *  "AI enabled" and "AI reachable" cannot silently disagree. */
export const isAutomodAiAvailable = (): boolean =>
    isProviderConfigured(AUTOMOD_AI_PROVIDER) &&
    resolveAutomodAiModels().length > 0;

/**
 * Only messages that already look mildly off are worth a model call.
 *
 * Below this the deterministic layers found nothing at all and the expected
 * yield does not justify the spend; above `delete` the local verdict is already
 * acting and a second opinion changes nothing. The AI's value is concentrated
 * in the ambiguous middle.
 */
const SUSPICION_FLOOR = 15;

/** Prompts are truncated hard, a wall of text is not more classifiable. */
const MAX_PROMPT_CONTENT = 1800;

/** Below this the model's own confidence is not worth a staff card. */
const MIN_AI_SEVERITY = 55;

type AiVerdict = {
    category: AutomodCategory | null;
    severity: number;
    reason: string;
};

const CATEGORY_LIST = AUTOMOD_CATEGORIES.filter(
    // The model is never asked to make the two calls that carry the highest
    // cost of being wrong; those stay with deterministic markers and humans.
    (category) => category !== "sexual_minor",
).join(", ");

const buildPrompt = (content: string, localHint: string) =>
    [
        "You are a Discord content-moderation classifier for a Roblox game-development services marketplace.",
        "Members legitimately discuss escrow, payments, USDT/crypto, withdrawals, refunds, commissions, and game mechanics such as killing NPCs, guns, hitboxes and murder-mystery games. None of that is a violation.",
        "",
        "Classify the MESSAGE below into exactly one category or null.",
        `Categories: ${CATEGORY_LIST}`,
        "",
        "Rules:",
        "- Return null unless you are confident a real community rule is being broken.",
        "- Quoting or reporting someone else's abuse is not a violation.",
        "- Criticism, frustration, and blunt disagreement are not harassment.",
        "- Trading, pricing and payment talk is not a scam without deception.",
        "- A veiled threat, a coded insult, or a scam pitch in unusual wording SHOULD be caught, that is what you are here for.",
        "",
        localHint,
        "",
        "Respond with JSON only:",
        '{"category": "<category or null>", "severity": <0-100>, "reason": "<one short sentence>"}',
        "",
        "MESSAGE:",
        content.slice(0, MAX_PROMPT_CONTENT),
    ].join("\n");

const parseVerdict = (raw: Record<string, unknown> | null): AiVerdict | null => {
    if (!raw) return null;
    const categoryRaw =
        typeof raw.category === "string" ? raw.category.trim().toLowerCase() : "";
    const severityRaw =
        typeof raw.severity === "number"
            ? raw.severity
            : Number.parseFloat(String(raw.severity ?? ""));
    const reason =
        typeof raw.reason === "string" ? raw.reason.slice(0, 240) : "";

    if (
        !categoryRaw ||
        categoryRaw === "null" ||
        categoryRaw === "none" ||
        !(AUTOMOD_CATEGORIES as readonly string[]).includes(categoryRaw) ||
        categoryRaw === "sexual_minor"
    ) {
        return { category: null, severity: 0, reason };
    }

    return {
        category: categoryRaw as AutomodCategory,
        severity: Number.isFinite(severityRaw)
            ? Math.min(100, Math.max(0, severityRaw))
            : 0,
        reason,
    };
};

export type AiClassifyInput = {
    message: Message;
    input: AutomodMessageInput;
    config: GuildAutomodConfig;
    verdict: AutomodVerdict;
    decisionId: string | null;
};

/**
 * Classify one message with the AI layer and, if it finds something the local
 * layers missed, raise a staff review card.
 *
 * Returns the verdict for observability. Never throws.
 */
export const classifyWithAi = async (
    payload: AiClassifyInput,
): Promise<AiVerdict | null> => {
    const { input, config, verdict, message } = payload;

    try {
        if (!config.ai.textEnabled || aiDisabledByEnv) return null;
        // Not `hasAiTextProvider()`: another provider being configured is not a
        // reason to run, because we would not use it.
        if (!isAutomodAiAvailable()) return null;
        if (isAiCircuitOpen()) return null;

        // The local layers already acted; a second opinion cannot improve it and
        // must not be allowed to escalate it.
        if (actionRank(verdict.plannedAction) >= actionRank("delete")) {
            return null;
        }
        if (verdict.score < SUSPICION_FLOOR) return null;

        const content = (input.content ?? "").trim();
        if (content.length < 8) return null;

        // Copy-paste campaigns dominate volume, so a content-hash cache is the
        // single biggest cost lever in the whole AI layer.
        const cacheKey = hashContent(content);
        const cached = await persistentCacheStore
            .get<AiVerdict>(CACHE_NAMESPACE, cacheKey)
            .catch(() => null);

        let result = cached;
        if (!result) {
            if (!tryConsumeAiText(input.guildId, config.ai.hourlyTextBudget)) {
                return null;
            }

            const localHint = verdict.category
                ? `The deterministic layer scored this ${verdict.score}/100 for "${verdict.category}" but below the acting threshold. Judge independently.`
                : "The deterministic layer found nothing. Judge independently.";

            const raw = await callAiJson(
                buildPrompt(content, localHint),
                `automod:${input.guildId}:${input.messageId}`,
                {
                    workload: "moderation",
                    // `onlyProvider` overrides AI_ROUTE_MODERATION and the
                    // per-user provider pick; `models` replaces the shared
                    // OpenRouter pool so the paid tail is unreachable. Both are
                    // hard constraints, see the file header.
                    onlyProvider: AUTOMOD_AI_PROVIDER,
                    models: resolveAutomodAiModels(),
                },
            );

            if (!raw) {
                recordAiFailure();
                return null;
            }
            recordAiSuccess();

            result = parseVerdict(raw);
            if (!result) return null;

            await persistentCacheStore
                .set(CACHE_NAMESPACE, cacheKey, result, {
                    ttlMs: CACHE_TTL_MS,
                })
                .catch(() => undefined);
        }

        if (!result.category || result.severity < MIN_AI_SEVERITY) {
            return result;
        }

        const signal: DetectorSignal = {
            detector: "ai-text",
            category: result.category,
            family: "ai:text",
            score: result.severity,
            confidence: 0.7,
            evidence: result.reason || "AI classifier flagged this message.",
        };

        // Recorded as its own decision rather than mutating the local one, so
        // the precision dashboard can measure the AI layer separately, the
        // number that decides whether it is worth keeping on.
        const decision = await recordDecision({
            guildId: input.guildId,
            channelId: input.channelId,
            messageId: input.messageId,
            authorId: input.authorId,
            category: result.category,
            score: result.severity,
            confidence: 0.7,
            // Capped at `flag` by design, see the file header.
            action: "flag",
            plannedAction: "flag",
            shadow: config.mode !== "enforce",
            signals: [signal],
            content,
            attachments: [],
            jumpUrl: input.jumpUrl,
            latencyMs: 0,
            source: "ai-text",
        });

        if (!decision?.id) return result;

        await executeAction({
            action: "flag",
            plannedAction: "flag",
            shadow: config.mode !== "enforce",
            category: result.category,
            score: result.severity,
            confidence: 0.7,
            signals: [signal],
            decisionId: decision.id,
            message: input,
            config,
            discordMessage: message,
        });

        return result;
    } catch (error) {
        console.error("Automod AI classification failed:", error);
        recordAiFailure();
        return null;
    }
};
