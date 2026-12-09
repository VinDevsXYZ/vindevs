import pLimit from "p-limit";
import Configuration from "@/Configuration";

/** Canonical provider key list. FeaturePreferenceService imports this for
 *  validation (one-way static import; this module only reaches back via a
 *  lazy dynamic import inside resolveProviderOrder, so no static cycle). */
export const AI_PROVIDER_KEYS = [
    "openrouter",
    "openai",
    "anthropic",
    "gemini",
    "custom",
] as const;

export type AiProvider = (typeof AI_PROVIDER_KEYS)[number];

/** Routing dimension for per-workload provider overrides (AI_ROUTE_*). */
export type AiWorkload =
    | "default"
    | "doc_assist"
    | "doc_structure"
    | "summarize"
    | "moderation"
    | "board"
    | "diagnosis";

type ProviderRuntimeState = {
    nextAllowedAt: number;
    cooldownUntil: number;
    unavailableModels: Map<string, number>;
};

const aiQueue = pLimit(1);
const MAX_BACKOFF_MS = 180000;
const DEFAULT_PROVIDER_TIMEOUT_MS = 30_000;
const DEFAULT_OPENROUTER_MODELS = [
    "openai/gpt-4o-mini",
    "google/gemini-2.0-flash-001",
    "anthropic/claude-3.5-haiku",
    "nvidia/nemotron-3-super-120b-a12b:free",
    "arcee-ai/trinity-large-preview:free",
    "google/gemma-4-31b-it:free",
];

const freshProviderState = (): ProviderRuntimeState => ({
    nextAllowedAt: 0,
    cooldownUntil: 0,
    unavailableModels: new Map<string, number>(),
});

const providerState: Record<AiProvider, ProviderRuntimeState> = {
    gemini: freshProviderState(),
    openrouter: freshProviderState(),
    openai: freshProviderState(),
    anthropic: freshProviderState(),
    custom: freshProviderState(),
};

const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

const dedupe = (values: string[]) => Array.from(new Set(values.filter(Boolean)));

const envFlagEnabled = (value: string | undefined) =>
    /^(1|true|yes|on)$/i.test(value?.trim() ?? "");

const isGeminiEnabled = () => envFlagEnabled(process.env.AI_ENABLE_GEMINI);

const getProviderTimeoutMs = () => {
    const raw = Number.parseInt(process.env.AI_PROVIDER_TIMEOUT_MS ?? "", 10);
    return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_PROVIDER_TIMEOUT_MS;
};

const withTimeoutSignal = <T>(
    timeoutMs: number,
    task: (signal: AbortSignal) => Promise<T>
) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    return task(controller.signal).finally(() => clearTimeout(timeout));
};

const sanitizeProviderBody = (value: string) =>
    value
        .replace(/[A-Za-z0-9_-]{24,}/g, "[redacted]")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 500);

const logProviderFailure = async (
    provider: AiProvider,
    contextKey: string,
    model: string,
    response: Response
) => {
    const body = await response.text().catch(() => "");
    const snippet = sanitizeProviderBody(body);
    console.warn(
        `${provider} AI request failed for ${contextKey} using ${model}: HTTP ${response.status}${
            snippet ? `, ${snippet}` : ""
        }`
    );
};

const parseRetryAfterMs = (value: string | null) => {
    if (!value) return null;
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.trunc(seconds * 1000);
    }
    const parsedDate = new Date(value);
    if (Number.isNaN(parsedDate.getTime())) return null;
    return Math.max(0, parsedDate.getTime() - Date.now());
};

const filterUnavailableModels = (provider: AiProvider, models: string[]) => {
    const state = providerState[provider];
    const now = Date.now();
    for (const [model, until] of state.unavailableModels.entries()) {
        if (until <= now) {
            state.unavailableModels.delete(model);
        }
    }

    const filtered = models.filter((model) => {
        const until = state.unavailableModels.get(model);
        return !until || until <= now;
    });

    return filtered.length ? filtered : models;
};

const extractJsonObject = (value: string) => {
    const trimmed = value.trim();
    const fenced = trimmed
        .replace(/^```json/i, "")
        .replace(/^```/i, "")
        .replace(/```$/i, "")
        .trim();
    const start = fenced.indexOf("{");
    const end = fenced.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) return null;
    return fenced.slice(start, end + 1);
};

const extractGeminiResponseText = (payload: unknown) => {
    const candidates =
        payload &&
        typeof payload === "object" &&
        Array.isArray((payload as { candidates?: unknown[] }).candidates)
            ? ((payload as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
                  .candidates ?? [])
            : [];

    return candidates[0]?.content?.parts
        ?.map((part) => part.text ?? "")
        .join("\n")
        .trim();
};

const extractOpenRouterResponseText = (payload: unknown) => {
    const choices =
        payload &&
        typeof payload === "object" &&
        Array.isArray((payload as { choices?: unknown[] }).choices)
            ? ((payload as { choices?: Array<{ message?: { content?: unknown } }> })
                  .choices ?? [])
            : [];

    const content = choices[0]?.message?.content;
    if (typeof content === "string") {
        return content.trim();
    }
    if (Array.isArray(content)) {
        return content
            .map((part) =>
                part && typeof part === "object" && "text" in part
                    ? String((part as { text?: unknown }).text ?? "")
                    : ""
            )
            .join("\n")
            .trim();
    }
    return null;
};

const buildGeminiModelPool = () =>
    filterUnavailableModels(
        "gemini",
        dedupe([
            (Configuration.thirdParty.gemini.model ?? "").trim(),
            ...(Array.isArray(Configuration.thirdParty.gemini.fallbackModels)
                ? Configuration.thirdParty.gemini.fallbackModels
                : []),
            "gemini-2.0-flash-lite",
            "gemini-2.0-flash",
            "gemini-1.5-flash-latest",
        ])
    );

const buildOpenRouterModelPool = () =>
    filterUnavailableModels(
        "openrouter",
        dedupe([
            (Configuration.thirdParty.openRouter.model ?? "").trim(),
            ...(Array.isArray(Configuration.thirdParty.openRouter.fallbackModels)
                ? Configuration.thirdParty.openRouter.fallbackModels
                : []),
            ...DEFAULT_OPENROUTER_MODELS,
        ])
    );

const buildOpenAiModelPool = () =>
    filterUnavailableModels(
        "openai",
        dedupe([
            (Configuration.thirdParty.openai.model ?? "").trim(),
            ...(Array.isArray(Configuration.thirdParty.openai.fallbackModels)
                ? Configuration.thirdParty.openai.fallbackModels
                : []),
            "gpt-4o-mini",
        ])
    );

const buildAnthropicModelPool = () =>
    filterUnavailableModels(
        "anthropic",
        dedupe([
            (Configuration.thirdParty.anthropic.model ?? "").trim(),
            ...(Array.isArray(Configuration.thirdParty.anthropic.fallbackModels)
                ? Configuration.thirdParty.anthropic.fallbackModels
                : []),
            "claude-haiku-4-5-20251001",
        ])
    );

const buildCustomModelPool = () =>
    filterUnavailableModels(
        "custom",
        dedupe([
            (Configuration.thirdParty.customAi.model ?? "").trim(),
            ...(Array.isArray(Configuration.thirdParty.customAi.fallbackModels)
                ? Configuration.thirdParty.customAi.fallbackModels
                : []),
        ])
    );

const getCustomAiBaseUrl = () =>
    (Configuration.thirdParty.customAi.baseUrl ?? "").trim().replace(/\/+$/, "");

/** A provider is "configured" when it has everything needed to serve a call. */
export const isProviderConfigured = (provider: AiProvider): boolean => {
    switch (provider) {
        case "openrouter":
            return Boolean(Configuration.thirdParty.openRouter.apiKey);
        case "openai":
            return Boolean(Configuration.thirdParty.openai.apiKey);
        case "anthropic":
            return Boolean(Configuration.thirdParty.anthropic.apiKey);
        case "gemini":
            return (
                isGeminiEnabled() &&
                Boolean(Configuration.thirdParty.gemini.apiKey)
            );
        case "custom":
            return Boolean(
                getCustomAiBaseUrl() &&
                    (Configuration.thirdParty.customAi.model ?? "").trim()
            );
        default:
            return false;
    }
};

const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
    openrouter: "OpenRouter",
    openai: "OpenAI",
    anthropic: "Anthropic Claude",
    gemini: "Google Gemini",
    custom: "Self-hosted",
};

/** Configured providers only, for settings UIs. */
export const listConfiguredAiProviders = (): Array<{
    key: AiProvider;
    label: string;
}> =>
    AI_PROVIDER_KEYS.filter(isProviderConfigured).map((key) => ({
        key,
        label: AI_PROVIDER_LABELS[key],
    }));

const withRateLimit = async <T>(
    provider: AiProvider,
    minIntervalMs: number,
    job: () => Promise<T>
): Promise<T> => {
    const state = providerState[provider];
    const now = Date.now();
    if (state.nextAllowedAt > now) {
        await sleep(state.nextAllowedAt - now);
    }
    state.nextAllowedAt = Date.now() + minIntervalMs;
    return job();
};

const requestGeminiText = async (
    prompt: string,
    contextKey: string,
    responseMimeType?: "application/json" | "text/plain"
) => {
    if (!isGeminiEnabled()) return null;

    const apiKey = Configuration.thirdParty.gemini.apiKey;
    if (!apiKey) return null;

    const state = providerState.gemini;
    if (state.cooldownUntil > Date.now()) {
        return null;
    }

    const modelPool = buildGeminiModelPool();
    if (!modelPool.length) return null;

    const maxRetries = Math.max(
        1,
        Number(Configuration.thirdParty.gemini.maxRetries ?? 2)
    );
    const minIntervalMs = Math.max(
        0,
        Number(Configuration.thirdParty.gemini.minIntervalMs ?? 7000)
    );
    const retryBaseMs = Math.max(
        250,
        Number(Configuration.thirdParty.gemini.retryBaseMs ?? 8000)
    );
    const cooldownMs = Math.max(
        1000,
        Number(Configuration.thirdParty.gemini.cooldownMs ?? 180000)
    );
    const unavailableModelTtlMs = Math.max(
        1000,
        Number(Configuration.thirdParty.gemini.unavailableModelTtlMs ?? 21600000)
    );

    let modelIndex = 0;
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
        const model = modelPool[modelIndex] ?? modelPool[0];
        if (!model) return null;
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`;

        try {
            const response = await withRateLimit("gemini", minIntervalMs, async () =>
                withTimeoutSignal(getProviderTimeoutMs(), (signal) =>
                    fetch(endpoint, {
                        method: "POST",
                        signal,
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            contents: [{ role: "user", parts: [{ text: prompt }] }],
                            ...(responseMimeType
                                ? { generationConfig: { responseMimeType } }
                                : {}),
                        }),
                    }).then((res) => res as Response)
                )
            );

            if (response.ok) {
                state.cooldownUntil = 0;
                return extractGeminiResponseText(await response.json()) ?? null;
            }

            await logProviderFailure("gemini", contextKey, model, response);

            if (response.status === 403 || response.status === 404) {
                state.unavailableModels.set(
                    model,
                    Date.now() + unavailableModelTtlMs
                );
            }

            const shouldSwitchModel =
                (response.status === 400 ||
                    response.status === 403 ||
                    response.status === 404) &&
                modelIndex < modelPool.length - 1;
            if (shouldSwitchModel) {
                modelIndex += 1;
                continue;
            }

            if (response.status !== 429 && response.status < 500) {
                return null;
            }

            const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
            const computedBackoff =
                retryBaseMs * attempt + Math.floor(Math.random() * retryBaseMs);
            const backoffMs = Math.min(
                MAX_BACKOFF_MS,
                Math.max(computedBackoff, retryAfterMs ?? 0)
            );
            state.nextAllowedAt = Math.max(
                state.nextAllowedAt,
                Date.now() + backoffMs
            );
            await sleep(backoffMs);
        } catch (error) {
            const computedBackoff =
                retryBaseMs * attempt + Math.floor(Math.random() * retryBaseMs);
            const backoffMs = Math.min(MAX_BACKOFF_MS, computedBackoff);
            state.nextAllowedAt = Math.max(
                state.nextAllowedAt,
                Date.now() + backoffMs
            );
            if (attempt === maxRetries) {
                console.warn(
                    `Gemini request failed for ${contextKey}: ${
                        error instanceof Error ? error.message : String(error)
                    }`
                );
            }
            await sleep(backoffMs);
        }
    }

    state.cooldownUntil = Date.now() + cooldownMs;
    return null;
};

const requestOpenRouterText = async (
    prompt: string,
    contextKey: string,
    responseMimeType?: "application/json" | "text/plain",
    /** Exact model pool for this call, replacing the configured one. Callers
     *  that pass this are pinning cost or capability and must not silently be
     *  served by a model outside the list. */
    modelsOverride?: string[]
) => {
    const apiKey = Configuration.thirdParty.openRouter.apiKey;
    if (!apiKey) return null;

    const state = providerState.openrouter;
    if (state.cooldownUntil > Date.now()) {
        return null;
    }

    const modelPool = modelsOverride?.length
        ? filterUnavailableModels("openrouter", dedupe(modelsOverride))
        : buildOpenRouterModelPool();
    if (!modelPool.length) return null;

    const maxRetries = Math.max(
        1,
        Number(Configuration.thirdParty.openRouter.maxRetries ?? 2)
    );
    const maxAttempts = Math.max(maxRetries, modelPool.length);
    const minIntervalMs = Math.max(
        0,
        Number(Configuration.thirdParty.openRouter.minIntervalMs ?? 1500)
    );
    const retryBaseMs = Math.max(
        250,
        Number(Configuration.thirdParty.openRouter.retryBaseMs ?? 3000)
    );
    const cooldownMs = Math.max(
        1000,
        Number(Configuration.thirdParty.openRouter.cooldownMs ?? 45000)
    );
    const unavailableModelTtlMs = Math.max(
        1000,
        Number(Configuration.thirdParty.openRouter.unavailableModelTtlMs ?? 21600000)
    );

    let modelIndex = 0;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const model = modelPool[modelIndex] ?? modelPool[0];
        if (!model) return null;

        try {
            const response = await withRateLimit(
                "openrouter",
                minIntervalMs,
                async () =>
                    withTimeoutSignal(getProviderTimeoutMs(), (signal) =>
                        fetch("https://openrouter.ai/api/v1/chat/completions", {
                            method: "POST",
                            signal,
                            headers: {
                                Authorization: `Bearer ${apiKey}`,
                                "Content-Type": "application/json",
                                ...(Configuration.thirdParty.openRouter.referer
                                    ? {
                                          "HTTP-Referer":
                                              Configuration.thirdParty.openRouter.referer,
                                      }
                                    : {}),
                                ...(Configuration.thirdParty.openRouter.title
                                    ? {
                                          "X-Title":
                                              Configuration.thirdParty.openRouter.title,
                                      }
                                    : {}),
                            },
                            body: JSON.stringify({
                                model,
                                messages: [{ role: "user", content: prompt }],
                                temperature: 0.2,
                                ...(responseMimeType === "application/json"
                                    ? {
                                          response_format: {
                                              type: "json_object",
                                          },
                                      }
                                    : {}),
                            }),
                        }).then((res) => res as Response)
                    )
            );

            if (response.ok) {
                state.cooldownUntil = 0;
                return extractOpenRouterResponseText(await response.json()) ?? null;
            }

            await logProviderFailure("openrouter", contextKey, model, response);

            if (
                response.status === 400 ||
                response.status === 402 ||
                response.status === 403 ||
                response.status === 404
            ) {
                state.unavailableModels.set(
                    model,
                    Date.now() + unavailableModelTtlMs
                );
            }

            const shouldSwitchModel =
                [400, 402, 403, 404, 429].includes(response.status) &&
                modelIndex < modelPool.length - 1;
            if (shouldSwitchModel) {
                modelIndex += 1;
                continue;
            }

            if (response.status !== 429 && response.status < 500) {
                return null;
            }

            const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
            const computedBackoff =
                retryBaseMs * attempt + Math.floor(Math.random() * retryBaseMs);
            const backoffMs = Math.min(
                MAX_BACKOFF_MS,
                Math.max(computedBackoff, retryAfterMs ?? 0)
            );
            state.nextAllowedAt = Math.max(
                state.nextAllowedAt,
                Date.now() + backoffMs
            );
            await sleep(backoffMs);
        } catch (error) {
            const computedBackoff =
                retryBaseMs * attempt + Math.floor(Math.random() * retryBaseMs);
            const backoffMs = Math.min(MAX_BACKOFF_MS, computedBackoff);
            state.nextAllowedAt = Math.max(
                state.nextAllowedAt,
                Date.now() + backoffMs
            );
            if (attempt === maxAttempts) {
                console.warn(
                    `OpenRouter request failed for ${contextKey}: ${
                        error instanceof Error ? error.message : String(error)
                    }`
                );
            }
            await sleep(backoffMs);
        }
    }

    state.cooldownUntil = Date.now() + cooldownMs;
    return null;
};

/* ------------------------------------------------------------------ *
 * Generic retry/backoff loop shared by the newer providers (openai,
 * anthropic, custom). Mirrors requestOpenRouterText's semantics exactly:
 * min-interval spacing, model rotation, unavailable-model TTL marking,
 * Retry-After honoring, capped jittered backoff, cooldown on total failure,
 * sanitized failure logs. Gemini/OpenRouter keep their original loops so
 * legacy behavior stays byte-for-byte identical.
 * ------------------------------------------------------------------ */
type ProviderTuning = {
    maxRetries: number;
    minIntervalMs: number;
    retryBaseMs: number;
    cooldownMs: number;
    unavailableModelTtlMs: number;
};

const DEFAULT_UNAVAILABLE_MODEL_TTL_MS = 21600000;

const getProviderTuning = (provider: AiProvider): ProviderTuning => {
    const cfg =
        provider === "openai"
            ? Configuration.thirdParty.openai
            : provider === "anthropic"
              ? Configuration.thirdParty.anthropic
              : Configuration.thirdParty.customAi;
    const defaults =
        provider === "custom"
            ? { minInterval: 500, retryBase: 2000, cooldown: 30000 }
            : { minInterval: 1500, retryBase: 3000, cooldown: 45000 };
    return {
        maxRetries: Math.max(1, Number(cfg.maxRetries ?? 2)),
        minIntervalMs: Math.max(
            0,
            Number(cfg.minIntervalMs ?? defaults.minInterval)
        ),
        retryBaseMs: Math.max(250, Number(cfg.retryBaseMs ?? defaults.retryBase)),
        cooldownMs: Math.max(1000, Number(cfg.cooldownMs ?? defaults.cooldown)),
        unavailableModelTtlMs: Math.max(
            1000,
            Number(
                (cfg as { unavailableModelTtlMs?: number })
                    .unavailableModelTtlMs ?? DEFAULT_UNAVAILABLE_MODEL_TTL_MS
            )
        ),
    };
};

const runProviderRequestLoop = async (options: {
    provider: AiProvider;
    contextKey: string;
    modelPool: string[];
    buildRequest: (model: string, signal: AbortSignal) => Promise<Response>;
    extractText: (payload: unknown) => string | null | undefined;
    /** Mark the model unavailable (TTL) for these failures. */
    isModelUnavailable: (status: number, body: string) => boolean;
    /** Rotate to the next pool model for these failures. */
    shouldSwitchModel: (status: number, body: string) => boolean;
}): Promise<string | null> => {
    const { provider, contextKey, modelPool } = options;
    const state = providerState[provider];
    if (state.cooldownUntil > Date.now()) return null;
    if (!modelPool.length) return null;

    const tuning = getProviderTuning(provider);
    const maxAttempts = Math.max(tuning.maxRetries, modelPool.length);

    let modelIndex = 0;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const model = modelPool[modelIndex] ?? modelPool[0];
        if (!model) return null;

        try {
            const response = await withRateLimit(
                provider,
                tuning.minIntervalMs,
                async () =>
                    withTimeoutSignal(getProviderTimeoutMs(), (signal) =>
                        options.buildRequest(model, signal)
                    )
            );

            if (response.ok) {
                state.cooldownUntil = 0;
                return (
                    options.extractText(
                        await response.json().catch(() => null)
                    ) ?? null
                );
            }

            // Read the body once: it feeds both the sanitized log line and
            // the provider-specific unavailable/switch predicates.
            const body = await response.text().catch(() => "");
            const snippet = sanitizeProviderBody(body);
            console.warn(
                `${provider} AI request failed for ${contextKey} using ${model}: HTTP ${response.status}${
                    snippet ? `, ${snippet}` : ""
                }`
            );

            if (options.isModelUnavailable(response.status, body)) {
                state.unavailableModels.set(
                    model,
                    Date.now() + tuning.unavailableModelTtlMs
                );
            }

            if (
                options.shouldSwitchModel(response.status, body) &&
                modelIndex < modelPool.length - 1
            ) {
                modelIndex += 1;
                continue;
            }

            if (response.status !== 429 && response.status < 500) {
                return null;
            }

            const retryAfterMs = parseRetryAfterMs(
                response.headers.get("retry-after")
            );
            const computedBackoff =
                tuning.retryBaseMs * attempt +
                Math.floor(Math.random() * tuning.retryBaseMs);
            const backoffMs = Math.min(
                MAX_BACKOFF_MS,
                Math.max(computedBackoff, retryAfterMs ?? 0)
            );
            state.nextAllowedAt = Math.max(
                state.nextAllowedAt,
                Date.now() + backoffMs
            );
            await sleep(backoffMs);
        } catch (error) {
            const computedBackoff =
                tuning.retryBaseMs * attempt +
                Math.floor(Math.random() * tuning.retryBaseMs);
            const backoffMs = Math.min(MAX_BACKOFF_MS, computedBackoff);
            state.nextAllowedAt = Math.max(
                state.nextAllowedAt,
                Date.now() + backoffMs
            );
            if (attempt === maxAttempts) {
                console.warn(
                    `${provider} AI request failed for ${contextKey}: ${
                        error instanceof Error ? error.message : String(error)
                    }`
                );
            }
            await sleep(backoffMs);
        }
    }

    state.cooldownUntil = Date.now() + tuning.cooldownMs;
    return null;
};

const buildChatCompletionsBody = (
    model: string,
    prompt: string,
    responseMimeType?: "application/json" | "text/plain"
) =>
    JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
        ...(responseMimeType === "application/json"
            ? { response_format: { type: "json_object" } }
            : {}),
    });

const requestOpenAiText = async (
    prompt: string,
    contextKey: string,
    responseMimeType?: "application/json" | "text/plain"
) => {
    const apiKey = Configuration.thirdParty.openai.apiKey;
    if (!apiKey) return null;

    return runProviderRequestLoop({
        provider: "openai",
        contextKey,
        modelPool: buildOpenAiModelPool(),
        buildRequest: (model, signal) =>
            fetch("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                signal,
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    "Content-Type": "application/json",
                },
                body: buildChatCompletionsBody(model, prompt, responseMimeType),
            }).then((res) => res as Response),
        extractText: extractOpenRouterResponseText,
        isModelUnavailable: (status) =>
            status === 400 || status === 402 || status === 403 || status === 404,
        shouldSwitchModel: (status) =>
            [400, 402, 403, 404, 429].includes(status),
    });
};

/** Self-hosted OpenAI-compatible endpoint (Ollama, vLLM, LM Studio, ...). */
const requestCustomText = async (
    prompt: string,
    contextKey: string,
    responseMimeType?: "application/json" | "text/plain"
) => {
    const baseUrl = getCustomAiBaseUrl();
    if (!baseUrl || !(Configuration.thirdParty.customAi.model ?? "").trim()) {
        return null;
    }
    const apiKey = Configuration.thirdParty.customAi.apiKey;

    return runProviderRequestLoop({
        provider: "custom",
        contextKey,
        modelPool: buildCustomModelPool(),
        buildRequest: (model, signal) =>
            fetch(`${baseUrl}/chat/completions`, {
                method: "POST",
                signal,
                headers: {
                    "Content-Type": "application/json",
                    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
                },
                body: buildChatCompletionsBody(model, prompt, responseMimeType),
            }).then((res) => res as Response),
        extractText: extractOpenRouterResponseText,
        isModelUnavailable: (status) =>
            status === 400 || status === 402 || status === 403 || status === 404,
        shouldSwitchModel: (status) =>
            [400, 402, 403, 404, 429].includes(status),
    });
};

const extractAnthropicResponseText = (payload: unknown) => {
    const content =
        payload &&
        typeof payload === "object" &&
        Array.isArray((payload as { content?: unknown[] }).content)
            ? ((payload as { content?: Array<{ type?: string; text?: string }> })
                  .content ?? [])
            : [];
    const text = content
        .filter((part) => part && part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n")
        .trim();
    return text.length ? text : null;
};

const requestAnthropicText = async (
    prompt: string,
    contextKey: string,
    responseMimeType?: "application/json" | "text/plain"
) => {
    const apiKey = Configuration.thirdParty.anthropic.apiKey;
    if (!apiKey) return null;

    // Anthropic has no response_format; extractJsonObject downstream already
    // strips fences, so a plain instruction suffices for JSON requests.
    const effectivePrompt =
        responseMimeType === "application/json"
            ? `${prompt}\n\nRespond with ONLY a valid JSON object.`
            : prompt;

    return runProviderRequestLoop({
        provider: "anthropic",
        contextKey,
        modelPool: buildAnthropicModelPool(),
        buildRequest: (model, signal) =>
            fetch("https://api.anthropic.com/v1/messages", {
                method: "POST",
                signal,
                headers: {
                    "x-api-key": apiKey,
                    "anthropic-version": "2023-06-01",
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    model,
                    max_tokens: 4096,
                    messages: [{ role: "user", content: effectivePrompt }],
                }),
            }).then((res) => res as Response),
        extractText: extractAnthropicResponseText,
        // 404 = unknown model (not_found_error); a 400 mentioning "model" is
        // also a model problem. 429/529 fall through to Retry-After/backoff.
        isModelUnavailable: (status, body) =>
            status === 404 || (status === 400 && /model/i.test(body)),
        shouldSwitchModel: (status, body) =>
            status === 404 ||
            status === 429 ||
            (status === 400 && /model/i.test(body)),
    });
};

/** Serialized per-provider text request dispatch. */
const requestProviderText = async (
    provider: AiProvider,
    prompt: string,
    contextKey: string,
    responseMimeType?: "application/json" | "text/plain",
    models?: string[]
): Promise<string | null> => {
    switch (provider) {
        case "gemini":
            return requestGeminiText(prompt, contextKey, responseMimeType);
        case "openrouter":
            return requestOpenRouterText(
                prompt,
                contextKey,
                responseMimeType,
                models
            );
        case "openai":
            return requestOpenAiText(prompt, contextKey, responseMimeType);
        case "anthropic":
            return requestAnthropicText(prompt, contextKey, responseMimeType);
        case "custom":
            return requestCustomText(prompt, contextKey, responseMimeType);
        default:
            return null;
    }
};

/* ------------------------------------------------------------------ *
 * Provider routing: env order, per-workload overrides, per-user pick.
 * With no new env vars and no user preference set, the resolved order is
 * EXACTLY the historical behavior: ["openrouter"], with "gemini" prepended
 * only when preferProvider === "gemini" and AI_ENABLE_GEMINI is on.
 * ------------------------------------------------------------------ */
const parseProviderList = (raw: string | undefined): AiProvider[] => {
    if (!raw) return [];
    return raw
        .split(",")
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry): entry is AiProvider =>
            (AI_PROVIDER_KEYS as readonly string[]).includes(entry)
        );
};

const USER_PROVIDER_CACHE_TTL_MS = 60_000;
const userProviderCache = new Map<
    string,
    { value: AiProvider | null; expiresAt: number }
>();

/** Drop a user's cached provider pick (called after settings writes). */
export const clearUserAiProviderCache = (userId: string) => {
    userProviderCache.delete(userId);
};

const getCachedUserAiProvider = async (
    userId: string
): Promise<AiProvider | null> => {
    const cached = userProviderCache.get(userId);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    let value: AiProvider | null = null;
    try {
        // Lazy import: FeaturePreferenceService statically imports
        // AI_PROVIDER_KEYS from this module, so a static import back would
        // create a cycle.
        const { getUserAiProvider } = await import(
            "@/services/FeaturePreferenceService"
        );
        const raw = await getUserAiProvider(userId);
        value =
            raw && (AI_PROVIDER_KEYS as readonly string[]).includes(raw)
                ? (raw as AiProvider)
                : null;
    } catch {
        value = null;
    }

    userProviderCache.set(userId, {
        value,
        expiresAt: Date.now() + USER_PROVIDER_CACHE_TTL_MS,
    });
    if (userProviderCache.size > 5000) {
        const now = Date.now();
        for (const [key, entry] of userProviderCache) {
            if (entry.expiresAt <= now) userProviderCache.delete(key);
        }
    }
    return value;
};

export const resolveProviderOrder = async (opts: {
    workload?: AiWorkload;
    preferProvider?: AiProvider;
    userId?: string;
    onlyProvider?: AiProvider;
}): Promise<AiProvider[]> => {
    // 0. A pinned provider is a hard constraint, not a preference: no env
    //    routing, no per-user pick, and above all no fallback chain. Callers
    //    that pin have a reason the other providers do not satisfy (cost,
    //    data handling, a model only that provider serves), so silently
    //    answering from a different one would be worse than not answering.
    //    An unconfigured pin yields NO providers, fail closed.
    if (opts.onlyProvider) {
        return isProviderConfigured(opts.onlyProvider)
            ? [opts.onlyProvider]
            : [];
    }

    // a. Base order: env AI_PROVIDER_ORDER, else exactly today's behavior.
    let order = parseProviderList(process.env.AI_PROVIDER_ORDER);
    if (!order.length) {
        order =
            opts.preferProvider === "gemini" && isGeminiEnabled()
                ? ["gemini", "openrouter"]
                : ["openrouter"];
    }

    // b. Per-workload override replaces the base order.
    if (opts.workload) {
        const routed = parseProviderList(
            process.env[`AI_ROUTE_${opts.workload.toUpperCase()}`]
        );
        if (routed.length) order = routed;
    }

    // c. Per-user preferred provider is prepended when configured.
    if (opts.userId) {
        const userPick = await getCachedUserAiProvider(opts.userId);
        if (userPick && isProviderConfigured(userPick)) {
            order = [userPick, ...order];
        }
    }

    // d. Explicit preferProvider from the caller still wins overall.
    if (opts.preferProvider && isProviderConfigured(opts.preferProvider)) {
        order = [opts.preferProvider, ...order];
    }

    // e. Configured providers only, deduped in order.
    const resolved = dedupe(order.filter(isProviderConfigured)) as AiProvider[];
    if (resolved.length) return resolved;

    // Fallback: the base/route order named only unconfigured providers (e.g.
    // the default is ["openrouter"] but the operator configured ONLY
    // anthropic). Fall back to every configured provider so callAiText can
    // actually run, otherwise hasAiTextProvider() would report AI as
    // configured while every call returned null (mirrors the tool path).
    return AI_PROVIDER_KEYS.filter(isProviderConfigured) as AiProvider[];
};

export const hasAiTextProvider = () =>
    AI_PROVIDER_KEYS.some(isProviderConfigured);

export const hasAiJsonProvider = hasAiTextProvider;

export const callAiText = async (
    prompt: string,
    contextKey: string,
    options?: {
        responseMimeType?: "application/json" | "text/plain";
        preferProvider?: AiProvider;
        workload?: AiWorkload;
        userId?: string;
        /** Pin the call to exactly one provider, with no fallback chain.
         *  Returns null when that provider is not configured. */
        onlyProvider?: AiProvider;
        /** Exact model pool for this call. Currently honoured by OpenRouter,
         *  which is the only provider whose default pool mixes price tiers. */
        models?: string[];
    }
): Promise<string | null> => {
    // Resolve the order OUTSIDE the queue so a preference lookup never holds
    // the (serialized) provider pipeline.
    const providers = await resolveProviderOrder({
        workload: options?.workload,
        preferProvider: options?.preferProvider,
        userId: options?.userId,
        onlyProvider: options?.onlyProvider,
    });

    return aiQueue(async () => {
        for (const provider of providers) {
            const text = await requestProviderText(
                provider,
                prompt,
                contextKey,
                options?.responseMimeType,
                options?.models
            );
            if (text && text.trim().length) {
                return text.trim();
            }
        }

        return null;
    });
};

export const callAiJson = async (
    prompt: string,
    contextKey: string,
    options?: {
        preferProvider?: AiProvider;
        workload?: AiWorkload;
        userId?: string;
        /** Pin the call to exactly one provider, with no fallback chain. */
        onlyProvider?: AiProvider;
        /** Exact model pool for this call. */
        models?: string[];
    }
): Promise<Record<string, unknown> | null> => {
    const rawText = await callAiText(prompt, contextKey, {
        responseMimeType: "application/json",
        preferProvider: options?.preferProvider,
        workload: options?.workload,
        userId: options?.userId,
        onlyProvider: options?.onlyProvider,
        models: options?.models,
    });
    if (!rawText) return null;

    const jsonObject = extractJsonObject(rawText);
    if (!jsonObject) {
        console.warn(
            `AI JSON parsing failed for ${contextKey}: response did not contain a JSON object. Preview: ${sanitizeProviderBody(rawText)}`
        );
        return null;
    }

    try {
        return JSON.parse(jsonObject) as Record<string, unknown>;
    } catch (error) {
        console.warn(
            `AI JSON parsing failed for ${contextKey}: ${
                error instanceof Error ? error.message : String(error)
            }`
        );
        return null;
    }
};

// Backward-compatible export name used throughout the codebase.
export const callGeminiJson = callAiJson;

/* ------------------------------------------------------------------ *
 * Tool calling (OpenRouter, OpenAI-compatible). Used by the document AI
 * to let connected MCP servers lend their tools to Astral. Self-contained
 * so the single-shot path above is untouched; returns null (→ caller falls
 * back to the normal answer) whenever tools aren't available or usable.
 * ------------------------------------------------------------------ */
export type AiToolSpec = {
    type: "function";
    function: {
        name: string;
        description?: string;
        parameters: Record<string, unknown>;
    };
};

// Not every OpenRouter model accepts a `tools` array; restrict to known ones.
const TOOL_CAPABLE_MODELS = [
    "openai/gpt-4o-mini",
    "google/gemini-2.0-flash-001",
    "anthropic/claude-3.5-haiku",
];

// The tool loop below speaks the OpenAI chat/completions dialect
// (tools/tool_calls/role:"tool"). Anthropic and Gemini use different wire
// formats (input_schema + tool_result content blocks / functionDeclarations),
// so they stay excluded from tool calling and only serve plain text.
const OPENAI_COMPAT_TOOL_PROVIDERS: AiProvider[] = [
    "openrouter",
    "openai",
    "custom",
];

export const hasAiToolProvider = () =>
    OPENAI_COMPAT_TOOL_PROVIDERS.some(isProviderConfigured);

type ToolEndpoint = {
    provider: AiProvider;
    url: string;
    headers: Record<string, string>;
    model: string;
};

const resolveToolEndpoint = (provider: AiProvider): ToolEndpoint | null => {
    if (!isProviderConfigured(provider)) return null;
    if (provider === "openrouter") {
        const pool = buildOpenRouterModelPool();
        return {
            provider,
            url: "https://openrouter.ai/api/v1/chat/completions",
            headers: {
                Authorization: `Bearer ${Configuration.thirdParty.openRouter.apiKey}`,
                "Content-Type": "application/json",
                ...(Configuration.thirdParty.openRouter.referer
                    ? {
                          "HTTP-Referer":
                              Configuration.thirdParty.openRouter.referer,
                      }
                    : {}),
                ...(Configuration.thirdParty.openRouter.title
                    ? { "X-Title": Configuration.thirdParty.openRouter.title }
                    : {}),
            },
            model:
                pool.find((m) => TOOL_CAPABLE_MODELS.includes(m)) ||
                TOOL_CAPABLE_MODELS[0],
        };
    }
    if (provider === "openai") {
        const pool = buildOpenAiModelPool();
        return {
            provider,
            url: "https://api.openai.com/v1/chat/completions",
            headers: {
                Authorization: `Bearer ${Configuration.thirdParty.openai.apiKey}`,
                "Content-Type": "application/json",
            },
            model: pool[0] ?? "gpt-4o-mini",
        };
    }
    if (provider === "custom") {
        const pool = buildCustomModelPool();
        const model = pool[0];
        if (!model) return null;
        return {
            provider,
            url: `${getCustomAiBaseUrl()}/chat/completions`,
            headers: {
                "Content-Type": "application/json",
                ...(Configuration.thirdParty.customAi.apiKey
                    ? {
                          Authorization: `Bearer ${Configuration.thirdParty.customAi.apiKey}`,
                      }
                    : {}),
            },
            model,
        };
    }
    return null;
};

export const callAiWithTools = async (
    system: string,
    userPrompt: string,
    tools: AiToolSpec[],
    execute: (name: string, args: Record<string, unknown>) => Promise<string>,
    contextKey: string,
    maxRounds = 4,
    opts: { workload?: AiWorkload; userId?: string } = {}
): Promise<string | null> => {
    if (!tools.length) return null;

    // Tool-capable provider = first OpenAI-compatible entry in the resolved
    // order; fall back to any configured compatible provider so tools keep
    // working when routing points at a text-only provider (e.g. anthropic).
    const order = await resolveProviderOrder({
        workload: opts.workload,
        userId: opts.userId,
    });
    const toolProvider =
        order.find((p) => OPENAI_COMPAT_TOOL_PROVIDERS.includes(p)) ??
        OPENAI_COMPAT_TOOL_PROVIDERS.find(isProviderConfigured);
    const endpoint = toolProvider ? resolveToolEndpoint(toolProvider) : null;
    if (!endpoint) return null;

    return aiQueue(async () => {
        const { url, headers, model } = endpoint;

        const messages: Array<Record<string, unknown>> = [
            { role: "system", content: system },
            { role: "user", content: userPrompt },
        ];

        const chat = async (includeTools: boolean) => {
            const res = (await withTimeoutSignal(
                getProviderTimeoutMs(),
                (signal) =>
                    fetch(url, {
                        method: "POST",
                        signal,
                        headers,
                        body: JSON.stringify({
                            model,
                            messages,
                            temperature: 0.2,
                            ...(includeTools
                                ? { tools, tool_choice: "auto" }
                                : {}),
                        }),
                    }).then((r) => r as Response)
            )) as Response;
            if (!res.ok) {
                await logProviderFailure(
                    endpoint.provider,
                    contextKey,
                    model,
                    res
                );
                return null;
            }
            return (await res.json().catch(() => null)) as {
                choices?: Array<{
                    message?: {
                        content?: string;
                        tool_calls?: Array<{
                            id?: string;
                            function?: { name?: string; arguments?: string };
                        }>;
                    };
                }>;
            } | null;
        };

        try {
            for (let round = 0; round < maxRounds; round += 1) {
                const data = await chat(true);
                const msg = data?.choices?.[0]?.message;
                if (!msg) return null;
                const allCalls = Array.isArray(msg.tool_calls)
                    ? msg.tool_calls
                    : [];
                if (!allCalls.length) {
                    return typeof msg.content === "string"
                        ? msg.content.trim()
                        : null;
                }
                // Respond to EXACTLY the tool_calls we echo back, OpenAI
                // rejects the next request if any tool_call lacks a tool reply.
                const toolCalls = allCalls.slice(0, 6);
                messages.push({
                    role: "assistant",
                    content: msg.content ?? "",
                    tool_calls: toolCalls,
                });
                for (const call of toolCalls) {
                    const name = String(call?.function?.name || "");
                    let args: Record<string, unknown> = {};
                    try {
                        args = call?.function?.arguments
                            ? (JSON.parse(call.function.arguments) as Record<
                                  string,
                                  unknown
                              >)
                            : {};
                    } catch {
                        args = {};
                    }
                    let out = "";
                    try {
                        out = await execute(name, args);
                    } catch (err) {
                        out = `Tool error: ${
                            err instanceof Error ? err.message : String(err)
                        }`;
                    }
                    messages.push({
                        role: "tool",
                        tool_call_id: call.id,
                        content: (out || "").slice(0, 8000),
                    });
                }
            }
            // Out of rounds, force a final text answer from what we gathered.
            const finalData = await chat(false);
            const finalMsg = finalData?.choices?.[0]?.message;
            return finalMsg && typeof finalMsg.content === "string"
                ? finalMsg.content.trim()
                : null;
        } catch (error) {
            console.warn(
                `AI tool call failed for ${contextKey}: ${
                    error instanceof Error ? error.message : String(error)
                }`
            );
            return null;
        }
    });
};
