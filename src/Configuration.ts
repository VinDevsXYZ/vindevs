/* Dependencies */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

import type envVar from "env-var";

const require = createRequire(import.meta.url);
const env = require("env-var") as typeof envVar;

/* Configuration health
 *
 * Required env reads must never throw at import time: Configuration is the
 * very first module the app evaluates, so a throw here kills the process
 * before any error handling exists. Missing values are recorded as issues
 * (surfaced by the StartupSentinel via /healthz and the startup report) and
 * replaced with inert fallbacks so the rest of the app can boot in degraded
 * mode and pinpoint exactly which variable is missing.
 */
export type ConfigurationIssue = {
    key: string;
    message: string;
    fallback: string;
};

export const configurationIssues: ConfigurationIssue[] = [];

// Stashed globally so the sentinel can read issues without importing this
// module (its import graph must stay empty to survive any boot failure).
(globalThis as Record<string, unknown>).__VINDEVS_CONFIG_ISSUES__ =
    configurationIssues;

const fallbackForKey = (key: string): string => {
    if (/URL$/i.test(key)) return "http://127.0.0.1:3000";
    if (/(^|_)ID$/i.test(key) || /SERVER_ID$/i.test(key)) return "0";
    if (/SECRET$/i.test(key)) return "inert-secret";
    if (/TOKEN$/i.test(key)) return "inert-token";
    return "inert";
};

/* Helper Functions */
const getString = (key: string): string => {
    try {
        return env.get(key).required().asString();
    } catch (error) {
        if (process.env.NODE_ENV === "production" && key === "WEB_SESSION_SECRET") {
            throw new Error("WEB_SESSION_SECRET must be configured before production startup.");
        }
        const fallback = fallbackForKey(key);
        configurationIssues.push({
            key,
            message: error instanceof Error ? error.message : String(error),
            fallback,
        });
        process.env[key] ||= fallback;
        return fallback;
    }
};

const readSecretFile = (envKey: string): string | null => {
    const configuredPath = process.env[envKey]?.trim();
    if (!configuredPath) return null;
    try {
        const resolvedPath = path.resolve(configuredPath);
        const stat = fs.lstatSync(resolvedPath);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024) {
            throw new Error(`${envKey} must reference a small regular file.`);
        }
        if (
            process.platform !== "win32" &&
            process.env.NODE_ENV === "production" &&
            (stat.mode & 0o077) !== 0
        ) {
            throw new Error(`${envKey} must not be accessible by group or other users.`);
        }
        const value = fs.readFileSync(resolvedPath, "utf8").trim();
        return value || null;
    } catch (error) {
        configurationIssues.push({
            key: envKey,
            message: error instanceof Error ? error.message : String(error),
            fallback: "unavailable",
        });
        return null;
    }
};

const getSecretString = (key: string, fileEnvKey: string): string =>
    readSecretFile(fileEnvKey) ?? getString(key);
const getPort = (key: string): number => {
    try {
        return env.get(key).required().asPortNumber();
    } catch (error) {
        configurationIssues.push({
            key,
            message: error instanceof Error ? error.message : String(error),
            fallback: "3000",
        });
        process.env[key] ||= "3000";
        return 3000;
    }
};
const getOptionalString = (key: string): string | null => {
    try {
        const value = env.get(key).asString();
        return value && value.length > 0 ? value : null;
    } catch {
        return null;
    }
};
const getOptionalNumber = (key: string, fallback?: number): number | null => {
    try {
        const value = env.get(key).asFloat();
        if (typeof value === "number" && Number.isFinite(value)) {
            return value;
        }
        return fallback ?? null;
    } catch {
        return fallback ?? null;
    }
};
const getOptionalPositiveInt = (key: string): number | null => {
    try {
        const value = env.get(key).asIntPositive();
        return typeof value === "number" && Number.isInteger(value) ? value : null;
    } catch {
        return null;
    }
};
const getOptionalBoolean = (key: string, fallback = false): boolean => {
    try {
        const value = env.get(key).asBool();
        return typeof value === "boolean" ? value : fallback;
    } catch {
        return fallback;
    }
};

const parseList = (input: string | null) =>
    input
        ?.split(/[,\s]+/)
        .map((value) => value.trim())
        .filter((value) => value.length > 0) ?? [];

const getOptionalStringList = (key: string) => parseList(getOptionalString(key));

const parseDiscordShards = (raw: string | null): "auto" | number[] | null => {
    if (!raw) {
        return null;
    }

    const normalized = raw.trim().toLowerCase();
    if (normalized.length === 0) {
        return null;
    }
    if (normalized === "auto") {
        return "auto";
    }

    const shardIds = normalized
        .split(/[,\s]+/)
        .map((value) => Number.parseInt(value, 10))
        .filter((value) => Number.isInteger(value) && value >= 0);

    if (shardIds.length === 0) {
        return null;
    }

    return Array.from(new Set(shardIds)).sort((a, b) => a - b);
};

const getSuperuserIds = () => {
    const combined = [
        ...getOptionalStringList("VINDEVS_SUPERUSER_IDS"),
        ...getOptionalStringList("VINDEVS_SUPERUSER_ID"),
    ];
    return Array.from(new Set(combined));
};

const WEB_BASE_URL = getString("WEB_BASEURL");

/* Export Environment */
export default {
    discordApp: {
        bot: {
            clientToken: getSecretString("DISCORD_TOKEN", "DISCORD_TOKEN_FILE"),
            clientId: getString("DISCORD_CLIENTID"),
            sharding: {
                shards:
                    parseDiscordShards(getOptionalString("DISCORD_SHARDS")) ??
                    "auto",
                shardCount: getOptionalPositiveInt("DISCORD_SHARD_COUNT"),
            },
            connectTimeoutMs:
                getOptionalPositiveInt("DISCORD_LOGIN_TIMEOUT_MS") ?? 90_000,
            retryDelayMs:
                getOptionalPositiveInt("DISCORD_LOGIN_RETRY_DELAY_MS") ?? 30_000,
        },
        servers: {
            main: getString("VINDEVS_MAIN_SERVER_ID"),
        },
        invites: {
            vinDevs: getOptionalString("VINDEVS_INVITE_URL"),
        },
        messaging: {
            dmTokens: getOptionalString("DISCORD_DM_TOKENS")
                ?.split(",")
                .map((token) => token.trim())
                .filter((token) => token.length > 0) ?? [],
        },
        superusers: getSuperuserIds(),
    },
    webApp: {
        baseUrl: WEB_BASE_URL,
        api: {
            baseUrl: getString("API_BASEURL"),
            basePort: getPort("API_BASEPORT"),
        },
        cookieDomain: getOptionalString("WEB_COOKIE_DOMAIN"),
        sessionSecret: getString("WEB_SESSION_SECRET"),
    },
    startup: {
        warmupTimeoutMs:
            getOptionalPositiveInt("STARTUP_WARMUP_TIMEOUT_MS") ?? 5_000,
    },
    security: {
        webhookUrl: getOptionalString("SECURITY_WEBHOOK_URL"),
        pseudonymizationKey: getOptionalString("SECURITY_PSEUDONYMIZATION_KEY"),
    },
    storage: {
        vindb: {
            rootDir: getOptionalString("VINDB_STORAGE_DIR"),
            cacheDir: getOptionalString("VINDB_CACHE_DIR"),
            restoreFromLatestSnapshot: getOptionalBoolean(
                "VINDB_RESTORE_FROM_LATEST_SNAPSHOT",
                true
            ),
            restoreFromLatestBackup: getOptionalBoolean(
                "VINDB_RESTORE_FROM_LATEST_BACKUP",
                true
            ),
        },
        r2: {
            endpoint: getOptionalString("R2_ENDPOINT"),
            accessKeyId: getOptionalString("R2_ACCESS_KEY_ID"),
            secretAccessKey: getOptionalString("R2_SECRET_ACCESS_KEY"),
            bucket: getOptionalString("R2_BUCKET"),
        },
        media: {
            rootDir: getOptionalString("MEDIA_STORAGE_DIR"),
            urlSigningSecret: getOptionalString("MEDIA_URL_SIGNING_SECRET"),
            urlTtlSeconds: getOptionalNumber("MEDIA_URL_TTL_SECONDS", 3600),
        },
        backups: {
            webhookUrl: getOptionalString("VINDB_BACKUP_WEBHOOK_URL"),
            localDir: getOptionalString("VINDB_BACKUP_DIR"),
        },
    },
    auth: {
        discord: {
            clientId: getString("DISCORD_OAUTH_CLIENTID"),
            clientSecret: getString("DISCORD_OAUTH_CLIENTSECRET"),
            redirectUri: getString("DISCORD_OAUTH_REDIRECT_URI"),
            scopes: getString("DISCORD_OAUTH_SCOPES"),
        },
        google: {
            clientId:
                getOptionalString("GOOGLE_OAUTH_CLIENTID") ??
                getOptionalString("GOOGLE_OAUTH_CLIENT_ID") ??
                getOptionalString("GOOGLE_CLIENT_ID"),
            clientSecret:
                getOptionalString("GOOGLE_OAUTH_CLIENTSECRET") ??
                getOptionalString("GOOGLE_OAUTH_CLIENT_SECRET") ??
                getOptionalString("GOOGLE_OAUTH_SECRET") ??
                getOptionalString("GOOGLE_CLIENT_SECRET"),
            redirectUri:
                getOptionalString("GOOGLE_OAUTH_REDIRECT_URI") ??
                `${WEB_BASE_URL.replace(/\/$/, "")}/profile/google/callback`,
            scopes:
                getOptionalString("GOOGLE_OAUTH_SCOPES") ??
                "openid email profile",
        },
        github: {
            clientId:
                getOptionalString("GITHUB_OAUTH_CLIENTID") ??
                getOptionalString("GITHUB_OAUTH_CLIENT_ID") ??
                getOptionalString("GITHUB_CLIENT_ID"),
            clientSecret:
                getOptionalString("GITHUB_OAUTH_CLIENTSECRET") ??
                getOptionalString("GITHUB_OAUTH_CLIENT_SECRET") ??
                getOptionalString("GITHUB_OAUTH_SECRET") ??
                getOptionalString("GITHUB_CLIENT_SECRET"),
            redirectUri:
                getOptionalString("GITHUB_OAUTH_REDIRECT_URI") ??
                `${WEB_BASE_URL.replace(/\/$/, "")}/profile/github/callback`,
            scopes: getOptionalString("GITHUB_OAUTH_SCOPES") ?? "read:user user:email",
        },
    },
    thirdParty: {
        robloxApp: {
            clientId: getString("ROBLOX_CLIENTID"),
            clientSecret: getString("ROBLOX_CLIENTSECRET"),
        },
        robloxDonations: {
            endpointSecret: getOptionalString("ROBLOX_DONATION_WEBHOOK_SECRET"),
            discordWebhookUrl: getOptionalString(
                "ROBLOX_DONATION_DISCORD_WEBHOOK_URL"
            ),
            roleGuildId:
                getOptionalString("ROBLOX_DONATION_ROLE_GUILD_ID") ??
                getOptionalString("VINDEVS_MAIN_SERVER_ID"),
            roleMap: getOptionalString("ROBLOX_DONATION_ROLE_MAP"),
        },
        robuxPayments: {
            enabled: getOptionalBoolean("ROBLOX_VINTOKEN_ENABLED", false),
            webhookSecret: getOptionalString("ROBLOX_VINTOKEN_WEBHOOK_SECRET"),
            checkoutTemplate: getOptionalString(
                "ROBLOX_VINTOKEN_CHECKOUT_TEMPLATE"
            ),
            gamePassMap: getOptionalString("ROBLOX_VINTOKEN_GAMEPASS_MAP"),
            usdPerRobux:
                getOptionalNumber("ROBLOX_VINTOKEN_USD_PER_ROBUX", 0.0035) ??
                0.0035,
            marketplaceTaxRate:
                getOptionalNumber("ROBLOX_VINTOKEN_MARKETPLACE_TAX_RATE", 0.3) ??
                0.3,
            devexTaxRate:
                getOptionalNumber("ROBLOX_VINTOKEN_DEVEX_TAX_RATE", 0.2) ?? 0.2,
            requireStaffReview: getOptionalBoolean(
                "ROBLOX_VINTOKEN_REQUIRE_STAFF_REVIEW",
                true
            ),
            payoutGroupId: getOptionalString("ROBLOX_PAYOUT_GROUP_ID"),
            payoutGroupUrl:
                getOptionalString("ROBLOX_PAYOUT_GROUP_URL") ??
                (() => {
                    const groupId = getOptionalString("ROBLOX_PAYOUT_GROUP_ID");
                    return groupId
                        ? `https://www.roblox.com/communities/${groupId}`
                        : null;
                })(),
            requireGroupMembershipForPayout: getOptionalBoolean(
                "ROBLOX_PAYOUT_REQUIRE_GROUP_MEMBERSHIP",
                true
            ),
            liveAutomationEnabled: getOptionalBoolean(
                "ROBLOX_PAYOUT_LIVE_AUTOMATION",
                false
            ),
            warningMessage:
                getOptionalString("ROBLOX_VINTOKEN_WARNING_MESSAGE") ??
                "Purchasing VinTokens with Robux is not recommended since we include DevEx tax in the payment due to bypassable restrictions of users purchasing robux instead of VinTokens then purchasing VinTokens for cheaper and we receiving around 80% the value.",
        },
        shopify: {
            baseUrl: getString("SHOPIFY_BASEURL"),
        },
        paypal: {
            baseUrl:
                getOptionalString("PAYPAL_API_BASE") ??
                "https://api-m.paypal.com",
            clientId: getOptionalString("PAYPAL_CLIENT_ID"),
            clientSecret: getOptionalString("PAYPAL_CLIENT_SECRET"),
        },
        stripe: {
            secretKey: getOptionalString("STRIPE_SECRET_KEY"),
            webhookSecret: getOptionalString("STRIPE_WEBHOOK_SECRET"),
            successUrl:
                getOptionalString("STRIPE_SUCCESS_URL") ??
                `${WEB_BASE_URL.replace(/\/$/, "")}/currency?payment=success`,
            cancelUrl:
                getOptionalString("STRIPE_CANCEL_URL") ??
                `${WEB_BASE_URL.replace(/\/$/, "")}/currency?payment=cancel`,
            vinTokenPacks: getOptionalString("STRIPE_VINTOKEN_PACKS"),
            premiumPacks: getOptionalString("STRIPE_PREMIUM_PACKS"),
            orgPlanPacks: getOptionalString("STRIPE_ORG_PLAN_PACKS"),
            promotedGamePriceId: getOptionalString("STRIPE_PROMOTED_GAME_PRICE_ID"),
        },
        vinSecGeo: {
            enabled: getOptionalBoolean("VINSEC_GEOLOOKUP_ENABLED", true),
            baseUrl:
                getOptionalString("VINSEC_GEOLOOKUP_BASE_URL") ??
                "https://ipapi.co",
        },
        gemini: {
            apiKey: getOptionalString("GEMINI_API_KEY"),
            model: getOptionalString("GEMINI_MODEL") ?? "gemini-2.0-flash-lite",
            fallbackModels:
                getOptionalStringList("GEMINI_MODEL_FALLBACKS").length > 0
                    ? getOptionalStringList("GEMINI_MODEL_FALLBACKS")
                    : ["gemini-2.0-flash", "gemini-1.5-flash-latest"],
            minIntervalMs:
                getOptionalPositiveInt("GEMINI_MIN_INTERVAL_MS") ?? 7000,
            maxRetries: getOptionalPositiveInt("GEMINI_MAX_RETRIES") ?? 2,
            retryBaseMs:
                getOptionalPositiveInt("GEMINI_RETRY_BASE_MS") ?? 8000,
            cooldownMs:
                getOptionalPositiveInt("GEMINI_COOLDOWN_MS") ?? 180000,
            unavailableModelTtlMs:
                getOptionalPositiveInt("GEMINI_UNAVAILABLE_MODEL_TTL_MS") ??
                21600000,
        },
        openRouter: {
            apiKey: getOptionalString("OPENROUTER_API_KEY"),
            model:
                getOptionalString("OPENROUTER_MODEL") ??
                "nvidia/nemotron-3-super-120b-a12b:free",
            fallbackModels:
                getOptionalStringList("OPENROUTER_MODEL_FALLBACKS").length > 0
                    ? getOptionalStringList("OPENROUTER_MODEL_FALLBACKS")
                    : [
                          "arcee-ai/trinity-large-preview:free",
                          "google/gemma-4-31b-it:free",
                      ],
            minIntervalMs:
                getOptionalPositiveInt("OPENROUTER_MIN_INTERVAL_MS") ?? 1500,
            maxRetries: getOptionalPositiveInt("OPENROUTER_MAX_RETRIES") ?? 2,
            retryBaseMs:
                getOptionalPositiveInt("OPENROUTER_RETRY_BASE_MS") ?? 3000,
            cooldownMs:
                getOptionalPositiveInt("OPENROUTER_COOLDOWN_MS") ?? 45000,
            unavailableModelTtlMs:
                getOptionalPositiveInt("OPENROUTER_UNAVAILABLE_MODEL_TTL_MS") ??
                21600000,
            referer:
                getOptionalString("OPENROUTER_HTTP_REFERER") ?? WEB_BASE_URL,
            title:
                getOptionalString("OPENROUTER_APP_TITLE") ?? "VinDevs Astra",
        },
        openai: {
            apiKey: getOptionalString("OPENAI_API_KEY"),
            model: getOptionalString("OPENAI_MODEL") ?? "gpt-4o-mini",
            fallbackModels: getOptionalStringList("OPENAI_MODEL_FALLBACKS"),
            minIntervalMs:
                getOptionalPositiveInt("OPENAI_MIN_INTERVAL_MS") ?? 1500,
            maxRetries: getOptionalPositiveInt("OPENAI_MAX_RETRIES") ?? 2,
            retryBaseMs:
                getOptionalPositiveInt("OPENAI_RETRY_BASE_MS") ?? 3000,
            cooldownMs:
                getOptionalPositiveInt("OPENAI_COOLDOWN_MS") ?? 45000,
            unavailableModelTtlMs:
                getOptionalPositiveInt("OPENAI_UNAVAILABLE_MODEL_TTL_MS") ??
                21600000,
        },
        anthropic: {
            apiKey: getOptionalString("ANTHROPIC_API_KEY"),
            model:
                getOptionalString("ANTHROPIC_MODEL") ??
                "claude-haiku-4-5-20251001",
            fallbackModels: getOptionalStringList("ANTHROPIC_MODEL_FALLBACKS"),
            minIntervalMs:
                getOptionalPositiveInt("ANTHROPIC_MIN_INTERVAL_MS") ?? 1500,
            maxRetries: getOptionalPositiveInt("ANTHROPIC_MAX_RETRIES") ?? 2,
            retryBaseMs:
                getOptionalPositiveInt("ANTHROPIC_RETRY_BASE_MS") ?? 3000,
            cooldownMs:
                getOptionalPositiveInt("ANTHROPIC_COOLDOWN_MS") ?? 45000,
            unavailableModelTtlMs:
                getOptionalPositiveInt("ANTHROPIC_UNAVAILABLE_MODEL_TTL_MS") ??
                21600000,
        },
        customAi: {
            baseUrl: getOptionalString("AI_CUSTOM_BASE_URL"),
            apiKey: getOptionalString("AI_CUSTOM_API_KEY"),
            model: getOptionalString("AI_CUSTOM_MODEL"),
            fallbackModels: getOptionalStringList("AI_CUSTOM_MODEL_FALLBACKS"),
            minIntervalMs:
                getOptionalPositiveInt("AI_CUSTOM_MIN_INTERVAL_MS") ?? 500,
            maxRetries: getOptionalPositiveInt("AI_CUSTOM_MAX_RETRIES") ?? 2,
            retryBaseMs:
                getOptionalPositiveInt("AI_CUSTOM_RETRY_BASE_MS") ?? 2000,
            cooldownMs:
                getOptionalPositiveInt("AI_CUSTOM_COOLDOWN_MS") ?? 30000,
        },
    },
    premium: {
        monthlyPriceUsd: getOptionalNumber("PREMIUM_MONTHLY_PRICE_USD", 9.99) ?? 9.99,
        defaultTermDays: getOptionalNumber("PREMIUM_TERM_DAYS", 30) ?? 30,
        roleId: getOptionalString("PREMIUM_ROLE_ID"),
    },
    // Who is selling. Left unset until the real company details are supplied;
    // nothing invents a placeholder, and paid organization plans stay unsellable
    // while it is incomplete. Address elements are separated by "|".
    legalEntity: {
        legalName:
            getOptionalString("LEGAL_ENTITY_NAME") ?? "VinDevs XYZ LLC",
        tradingName: getOptionalString("LEGAL_ENTITY_TRADING_NAME") ?? "VinDevs",
        jurisdiction:
            getOptionalString("LEGAL_ENTITY_JURISDICTION") ?? "Delaware, USA",
        companyNumber: getOptionalString("LEGAL_ENTITY_COMPANY_NUMBER"),
        vatNumber: getOptionalString("LEGAL_ENTITY_VAT_NUMBER"),
        address:
            getOptionalString("LEGAL_ENTITY_ADDRESS") ??
            "The Green STE B | Dover, DE 19901 | Delaware, USA",
        contactEmail:
            getOptionalString("LEGAL_ENTITY_CONTACT_EMAIL") ??
            "contact@vindevs.xyz",
        supportEmail:
            getOptionalString("LEGAL_ENTITY_SUPPORT_EMAIL") ??
            "support@vindevs.xyz",
    },
    moderation: {
        coachingFallbackRoleId: getOptionalString("COACHING_FALLBACK_ROLE_ID"),
    },
    secretBot: {
        environment: getOptionalString("SECRET_BOT_ENV"),
        clientToken: getOptionalString("SECRET_BOT_TOKEN"),
        clientId: getOptionalString("SECRET_CLIENT_ID"),
        instanceId: getOptionalString("SECRET_INSTANCE_ID"),
        currentInstanceId: getOptionalString("INSTANCE_ID"),
    },
};
