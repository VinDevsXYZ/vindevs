import { Prisma } from "@utils/prisma";
import type {
    Guild,
    GuildMemberSnapshot,
    Prisma as PrismaNamespace,
} from "@/../generated/prisma";
import { container } from "@sapphire/framework";
import { DiscordAPIError, RESTJSONErrorCodes } from "discord.js";
import {
    getConfiguredServerIds,
    getMainServerSeeds,
} from "@/services/ServerDirectoryService";
import { listRemovedGuildIds } from "@/services/GuildRegistrationService";
import Configuration from "@/Configuration";
import {
    STAFF_DEPARTMENT_KEYS,
    STAFF_RANK_KEYS,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";
import {
    filterVisibleGuildEntities,
    getHiddenGuildIds,
    isHiddenGuildId,
} from "@/services/GuildVisibilityService";
import { persistentCacheStore } from "@/services/CacheStore";
import {
    normalizeRoleCategories,
    provisionAndOrganizeRoleCategories,
    type GuildRoleCategoryConfig,
} from "@/services/RoleCategoryService";
import {
    AUTOMOD_CATEGORIES,
    type AutomodCategory,
    type CategorySettings,
    type CategoryThresholds,
    type EvasionLevel,
    type GuildAutomodConfig,
    type LexiconTerm,
    type LinkPolicy,
} from "@/services/AutomodService/types";
import {
    DEFAULT_THRESHOLDS,
    DEFAULT_TIMEOUT_LADDER_MS,
} from "@/services/AutomodService/scoring";

const DEFAULT_SUPERUSER_ID = Configuration.discordApp.superusers[0] ?? "";
const VINDEVS_SUPERUSER_IDS = new Set(
    [DEFAULT_SUPERUSER_ID, ...Configuration.discordApp.superusers].filter(
        (value): value is string => typeof value === "string" && value.length > 0
    )
);

export type GuildMarketplaceConfig = {
    reviewChannelId?: string;
    loggingChannelId?: string;
    assetsChannelId?: string;
    categories: Record<string, Record<string, string>>;
};

const defaultMarketplaceConfig: GuildMarketplaceConfig = {
    categories: {},
};

export type GuildChannelDirectory = {
    altDetection?: string;
    partnershipApplications?: string;
    partnershipLogs?: string;
    verificationLogs?: string;
    moderationLogs?: string;
    staffDiscussions?: string;
    scamlogAlerts?: string;
    activitiesAnnouncements?: string;
    staffServerLogs?: string;
};

const defaultChannelDirectory: GuildChannelDirectory = {};

export type GuildSkillRoleConfig = {
    [skillKey: string]: string;
};

const defaultSkillRoleConfig: GuildSkillRoleConfig = {};
const defaultSkillReviewerRoles: string[] = [];

export type GuildVerificationConfig = {
    verifiedRoleId?: string;
    unverifiedRoleId?: string;
    autoAssignUnverified?: boolean;
    handpickedRoleId?: string;
    verifiedSeparatorRoleId?: string;
    unverifiedSeparatorRoleId?: string;
    // Always-on divider/separator roles handed to EVERY member (verified or not)
    // whenever roles are synced. Optional: empty/undefined means the feature is
    // off; once populated the roles are auto-assigned on join and on every sync.
    separatorRoleIds?: string[];
    roleCategories?: GuildRoleCategoryConfig[];
};

const defaultVerificationConfig: GuildVerificationConfig = {
    autoAssignUnverified: true,
};

export type GuildPremiumVoiceConfig = {
    enabled?: boolean;
    categoryId?: string;
    archiveCategoryId?: string;
    createChannelId?: string;
    bitrate?: number;
};

const defaultPremiumVoiceConfig: GuildPremiumVoiceConfig = {
    enabled: false,
};

export type GuildClassHostingConfig = {
    enabled?: boolean;
    botAutoJoin?: boolean;
    checkStream?: boolean;
    checkAudio?: boolean;
    showStreamOnWebsite?: boolean;
    showAttendees?: boolean;
    collectRatings?: boolean;
    autoLogOnEnd?: boolean;
    streamPreviewUrl?: string;
    logChannelId?: string;
};

const defaultClassHostingConfig: GuildClassHostingConfig = {
    enabled: false,
    botAutoJoin: true,
    checkStream: true,
    checkAudio: true,
    showStreamOnWebsite: true,
    showAttendees: true,
    collectRatings: true,
    autoLogOnEnd: true,
};

export type GuildStaffDepartmentConfig = {
    departments: Partial<
        Record<StaffDepartmentKey, Partial<Record<StaffRankKey, string[]>>>
    >;
    staffServers?: {
        allStaffServerId?: string;
        allStaffLogChannelId?: string;
        departmentServers?: Partial<
            Record<
                StaffDepartmentKey,
                {
                    serverId?: string;
                    logChannelId?: string;
                }
            >
        >;
    };
};

const defaultStaffDepartmentConfig: GuildStaffDepartmentConfig = {
    departments: {},
    staffServers: {
        departmentServers: {},
    },
};

const buildDefaultAutomodCategories = (): Record<
    AutomodCategory,
    CategorySettings
> => {
    const categories = {} as Record<AutomodCategory, CategorySettings>;
    for (const category of AUTOMOD_CATEGORIES) {
        categories[category] = {
            enabled: true,
            thresholds: { ...DEFAULT_THRESHOLDS[category] },
            timeoutLadderMs: [...DEFAULT_TIMEOUT_LADDER_MS],
        };
    }
    return categories;
};

/**
 * The automod config a guild has before anyone has ever configured one.
 *
 * Every category is enabled but `mode` is `off`, so the engine scores nothing
 * and touches nothing until a human opts the guild in. Read paths coalesce to
 * this object, which makes "config could not be read" degrade into "automod
 * does nothing" rather than "automod acts on defaults nobody chose".
 *
 * Treat as immutable: it is a module-level singleton, so accessors return
 * `normalizeAutomodConfig(...)` output (always a fresh deep copy) rather than a
 * shallow spread, which would share the nested `categories` object.
 */
export const defaultAutomodConfig: GuildAutomodConfig = {
    version: 1,
    mode: "off",
    enforceAfter: null,
    enforceCategories: [],
    categories: buildDefaultAutomodCategories(),
    exemptRoleIds: [],
    exemptChannelIds: [],
    commerceChannelIds: [],
    reportChannelIds: [],
    linkPolicy: {
        mode: "off",
        allowRoleIds: [],
        // A week-old account with a day in the guild is the cheapest signal that
        // separates a member from a drive-by link dropper. Both only matter once
        // linkPolicy.mode leaves "off".
        minAccountAgeDays: 7,
        minGuildTenureHours: 24,
        allowInvites: "partners",
    },
    ai: {
        textEnabled: false,
        visionEnabled: false,
        // Per-hour ceilings on paid calls. Vision is roughly an order of
        // magnitude more expensive per call, hence the much tighter budget.
        hourlyTextBudget: 200,
        hourlyVisionBudget: 40,
    },
    notify: {
        dmUser: true,
        reviewChannelId: null,
        // Quoting the offending text back to the offender teaches them exactly
        // which token tripped the filter, so it is opt-in.
        quoteContentInDm: false,
    },
    limits: {
        // Circuit breakers. A malfunctioning detector or a coordinated raid
        // should stall the actuator, not mass-timeout a server.
        maxActionsPer5Min: 25,
        maxActionsPerAuthorPer10Min: 5,
    },
    extraTerms: [],
    allowTerms: [],
    updatedAt: null,
    updatedBy: null,
};

const GUILD_CACHE_NAMESPACE = "guilds";
const GUILD_CACHE_TTL_MS = 15 * 60 * 1000;
const GUILD_CACHE_STALE_TTL_MS = 24 * 60 * 60 * 1000;

type CachedGuild = Omit<
    Guild,
    | "channelDirectory"
    | "skillRoleConfig"
    | "verificationConfig"
    | "premiumVoiceConfig"
    | "classHostingConfig"
    | "staffDepartmentConfig"
    | "automodConfig"
> & {
    slug: string;
    memberSnapshots?: GuildMemberSnapshot[];
    marketplaceConfig: GuildMarketplaceConfig;
    channelDirectory: GuildChannelDirectory;
    skillRoleConfig: GuildSkillRoleConfig;
    skillReviewerRoleIds: string[];
    verificationConfig: GuildVerificationConfig;
    premiumVoiceConfig: GuildPremiumVoiceConfig;
    classHostingConfig: GuildClassHostingConfig;
    staffDepartmentConfig: GuildStaffDepartmentConfig;
    automodConfig: GuildAutomodConfig;
};

type GuildRecord = Guild & {
    memberSnapshots?: GuildMemberSnapshot[];
};

const guildCache = new Map<string, CachedGuild>();
const inaccessibleGuildTimestamps = new Map<string, number>();
const INACCESSIBLE_GUILD_TTL_MS = 30 * 60 * 1000;
let guildCacheRefreshPromise: Promise<Map<string, CachedGuild>> | null = null;

const pruneInaccessibleGuilds = () => {
    const now = Date.now();
    for (const [guildId, timestamp] of inaccessibleGuildTimestamps.entries()) {
        if (now - timestamp > INACCESSIBLE_GUILD_TTL_MS) {
            inaccessibleGuildTimestamps.delete(guildId);
        }
    }
};

const markGuildInaccessible = (guildId: string) => {
    inaccessibleGuildTimestamps.set(guildId, Date.now());
};

const isGuildTemporarilyInaccessible = (guildId: string) => {
    pruneInaccessibleGuilds();
    return inaccessibleGuildTimestamps.has(guildId);
};

const normalizeSlug = (input: string) =>
    input
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

const normalizeMarketplaceConfig = (value: any): GuildMarketplaceConfig => {
    const normalized: GuildMarketplaceConfig = {
        reviewChannelId:
            typeof value?.reviewChannelId === "string"
                ? value.reviewChannelId
                : undefined,
        loggingChannelId:
            typeof value?.loggingChannelId === "string"
                ? value.loggingChannelId
                : undefined,
        assetsChannelId:
            typeof value?.assetsChannelId === "string"
                ? value.assetsChannelId
                : undefined,
        categories: {},
    };

    if (value?.categories && typeof value.categories === "object") {
        for (const [category, roles] of Object.entries(value.categories)) {
            if (!roles || typeof roles !== "object") continue;
            normalized.categories[category] = {};

            for (const [role, channelId] of Object.entries(roles)) {
                if (typeof channelId === "string" && channelId.length) {
                    normalized.categories[category][role] = channelId;
                }
            }
        }
    }

    return normalized;
};

const parseMarketplaceConfig = (
    value: PrismaNamespace.JsonValue | null | undefined
): GuildMarketplaceConfig => {
    if (!value) return { ...defaultMarketplaceConfig };

    try {
        if (typeof value === "string") {
            return normalizeMarketplaceConfig(JSON.parse(value));
        }

        if (typeof value === "object") {
            return normalizeMarketplaceConfig(value);
        }
    } catch (error) {
        console.error("Failed to parse marketplace config:", error);
    }

    return { ...defaultMarketplaceConfig };
};

const normalizeChannelDirectory = (value: any): GuildChannelDirectory => {
    if (!value || typeof value !== "object") return { ...defaultChannelDirectory };

    const directory: GuildChannelDirectory = {};

    for (const key of [
        "altDetection",
        "partnershipApplications",
        "partnershipLogs",
        "verificationLogs",
        "moderationLogs",
        "staffDiscussions",
        "scamlogAlerts",
        "activitiesAnnouncements",
        "staffServerLogs",
    ] as Array<keyof GuildChannelDirectory>) {
        const channelId = value?.[key];
        if (typeof channelId === "string" && channelId.length) {
            directory[key] = channelId;
        }
    }

    return directory;
};

const parseChannelDirectory = (
    value: PrismaNamespace.JsonValue | null | undefined
): GuildChannelDirectory => {
    if (!value) return { ...defaultChannelDirectory };

    try {
        if (typeof value === "string") {
            return normalizeChannelDirectory(JSON.parse(value));
        }

        if (typeof value === "object") {
            return normalizeChannelDirectory(value);
        }
    } catch (error) {
        console.error("Failed to parse channel directory:", error);
    }

    return { ...defaultChannelDirectory };
};

const parseSkillRoleConfig = (
    value: PrismaNamespace.JsonValue | null | undefined
): GuildSkillRoleConfig => {
    if (!value) return { ...defaultSkillRoleConfig };

    try {
        if (typeof value === "string") {
            return JSON.parse(value) as GuildSkillRoleConfig;
        }

        if (typeof value === "object") {
            return value as GuildSkillRoleConfig;
        }
    } catch (error) {
        console.error("Failed to parse skill role config:", error);
    }

    return { ...defaultSkillRoleConfig };
};

const normalizeVerificationConfig = (value: any): GuildVerificationConfig => {
    if (!value || typeof value !== "object") {
        return { ...defaultVerificationConfig };
    }

    const config: GuildVerificationConfig = {
        autoAssignUnverified:
            typeof value.autoAssignUnverified === "boolean"
                ? value.autoAssignUnverified
                : defaultVerificationConfig.autoAssignUnverified,
    };

    if (typeof value.verifiedRoleId === "string" && value.verifiedRoleId.length) {
        config.verifiedRoleId = value.verifiedRoleId;
    }

    if (
        typeof value.unverifiedRoleId === "string" &&
        value.unverifiedRoleId.length
    ) {
        config.unverifiedRoleId = value.unverifiedRoleId;
    }

    if (
        typeof value.handpickedRoleId === "string" &&
        value.handpickedRoleId.length
    ) {
        config.handpickedRoleId = value.handpickedRoleId;
    }

    if (
        typeof value.verifiedSeparatorRoleId === "string" &&
        value.verifiedSeparatorRoleId.length
    ) {
        config.verifiedSeparatorRoleId = value.verifiedSeparatorRoleId;
    }

    if (
        typeof value.unverifiedSeparatorRoleId === "string" &&
        value.unverifiedSeparatorRoleId.length
    ) {
        config.unverifiedSeparatorRoleId = value.unverifiedSeparatorRoleId;
    }

    const separatorRoleIds = Array.isArray(value.separatorRoleIds)
        ? Array.from(
              new Set(
                  value.separatorRoleIds
                      .map((roleId: unknown) => String(roleId ?? "").trim())
                      .filter((roleId: string) => roleId.length > 0)
              )
          )
        : [];
    if (separatorRoleIds.length) {
        config.separatorRoleIds = separatorRoleIds as string[];
    }

    config.roleCategories = normalizeRoleCategories(value.roleCategories);

    return config;
};

const parseVerificationConfig = (
    value: PrismaNamespace.JsonValue | null | undefined
): GuildVerificationConfig => {
    if (!value) return { ...defaultVerificationConfig };

    try {
        if (typeof value === "string") {
            return normalizeVerificationConfig(JSON.parse(value));
        }

        if (typeof value === "object") {
            return normalizeVerificationConfig(value);
        }
    } catch (error) {
        console.error("Failed to parse verification config:", error);
    }

    return { ...defaultVerificationConfig };
};

const normalizePremiumVoiceConfig = (value: any): GuildPremiumVoiceConfig => {
    if (!value || typeof value !== "object") {
        return { ...defaultPremiumVoiceConfig };
    }

    const config: GuildPremiumVoiceConfig = {
        enabled:
            typeof value.enabled === "boolean" ? value.enabled : defaultPremiumVoiceConfig.enabled,
    };

    if (typeof value.categoryId === "string" && value.categoryId.length) {
        config.categoryId = value.categoryId;
    }

    if (
        typeof value.archiveCategoryId === "string" &&
        value.archiveCategoryId.length
    ) {
        config.archiveCategoryId = value.archiveCategoryId;
    }

    if (typeof value.createChannelId === "string" && value.createChannelId.length) {
        config.createChannelId = value.createChannelId;
    }

    const bitrate =
        typeof value.bitrate === "number"
            ? value.bitrate
            : typeof value.bitrate === "string"
              ? Number(value.bitrate)
              : NaN;
    if (Number.isFinite(bitrate)) {
        config.bitrate = bitrate;
    }

    return config;
};

const parsePremiumVoiceConfig = (
    value: PrismaNamespace.JsonValue | null | undefined
): GuildPremiumVoiceConfig => {
    if (!value) return { ...defaultPremiumVoiceConfig };

    try {
        if (typeof value === "string") {
            return normalizePremiumVoiceConfig(JSON.parse(value));
        }

        if (typeof value === "object") {
            return normalizePremiumVoiceConfig(value);
        }
    } catch (error) {
        console.error("Failed to parse premium voice config:", error);
    }

    return { ...defaultPremiumVoiceConfig };
};

const normalizeClassHostingConfig = (value: any): GuildClassHostingConfig => {
    if (!value || typeof value !== "object") {
        return { ...defaultClassHostingConfig };
    }

    const config: GuildClassHostingConfig = {
        enabled:
            typeof value.enabled === "boolean"
                ? value.enabled
                : defaultClassHostingConfig.enabled,
        botAutoJoin:
            typeof value.botAutoJoin === "boolean"
                ? value.botAutoJoin
                : defaultClassHostingConfig.botAutoJoin,
        checkStream:
            typeof value.checkStream === "boolean"
                ? value.checkStream
                : defaultClassHostingConfig.checkStream,
        checkAudio:
            typeof value.checkAudio === "boolean"
                ? value.checkAudio
                : defaultClassHostingConfig.checkAudio,
        showStreamOnWebsite:
            typeof value.showStreamOnWebsite === "boolean"
                ? value.showStreamOnWebsite
                : defaultClassHostingConfig.showStreamOnWebsite,
        showAttendees:
            typeof value.showAttendees === "boolean"
                ? value.showAttendees
                : defaultClassHostingConfig.showAttendees,
        collectRatings:
            typeof value.collectRatings === "boolean"
                ? value.collectRatings
                : defaultClassHostingConfig.collectRatings,
        autoLogOnEnd:
            typeof value.autoLogOnEnd === "boolean"
                ? value.autoLogOnEnd
                : defaultClassHostingConfig.autoLogOnEnd,
    };

    if (typeof value.streamPreviewUrl === "string" && value.streamPreviewUrl.length) {
        config.streamPreviewUrl = value.streamPreviewUrl;
    }

    if (typeof value.logChannelId === "string" && value.logChannelId.length) {
        config.logChannelId = value.logChannelId;
    }

    return config;
};

const parseClassHostingConfig = (
    value: PrismaNamespace.JsonValue | null | undefined
): GuildClassHostingConfig => {
    if (!value) return { ...defaultClassHostingConfig };

    try {
        if (typeof value === "string") {
            return normalizeClassHostingConfig(JSON.parse(value));
        }

        if (typeof value === "object") {
            return normalizeClassHostingConfig(value);
        }
    } catch (error) {
        console.error("Failed to parse class hosting config:", error);
    }

    return { ...defaultClassHostingConfig };
};

const normalizeStaffDepartmentConfig = (value: any): GuildStaffDepartmentConfig => {
    if (!value || typeof value !== "object") {
        return { ...defaultStaffDepartmentConfig, departments: {} };
    }

    const rawDepartments =
        typeof value.departments === "object" && value.departments
            ? value.departments
            : value;

    const departments: GuildStaffDepartmentConfig["departments"] = {};
    const normalizeOptionalString = (input: unknown) =>
        typeof input === "string" && input.trim().length
            ? input.trim()
            : undefined;

    const normalizeRoleList = (input: unknown) => {
        if (Array.isArray(input)) {
            return input
                .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
                .filter((entry) => entry.length > 0);
        }
        if (typeof input === "string") {
            return input
                .split(/[,\\s]+/)
                .map((entry) => entry.trim())
                .filter((entry) => entry.length > 0);
        }
        return [];
    };

    for (const departmentKey of STAFF_DEPARTMENT_KEYS) {
        const rawDept = (rawDepartments as Record<string, unknown>)[departmentKey];
        if (!rawDept || typeof rawDept !== "object") continue;

        const rankMap: Partial<Record<StaffRankKey, string[]>> = {};
        for (const rankKey of STAFF_RANK_KEYS) {
            const rawRoles = (rawDept as Record<string, unknown>)[rankKey];
            const roles = normalizeRoleList(rawRoles);
            if (roles.length) {
                rankMap[rankKey] = roles;
            }
        }

        if (Object.keys(rankMap).length) {
            departments[departmentKey] = rankMap;
        }
    }

    const rawStaffServers =
        value.staffServers && typeof value.staffServers === "object"
            ? (value.staffServers as Record<string, unknown>)
            : {};
    const rawDepartmentServers =
        rawStaffServers.departmentServers &&
        typeof rawStaffServers.departmentServers === "object"
            ? (rawStaffServers.departmentServers as Record<string, unknown>)
            : {};
    const departmentServers: NonNullable<
        NonNullable<GuildStaffDepartmentConfig["staffServers"]>["departmentServers"]
    > = {};

    for (const departmentKey of STAFF_DEPARTMENT_KEYS) {
        const rawServer = rawDepartmentServers[departmentKey];
        if (!rawServer || typeof rawServer !== "object") continue;
        const serverId = normalizeOptionalString(
            (rawServer as Record<string, unknown>).serverId
        );
        const logChannelId = normalizeOptionalString(
            (rawServer as Record<string, unknown>).logChannelId
        );
        if (serverId || logChannelId) {
            departmentServers[departmentKey] = {
                ...(serverId ? { serverId } : {}),
                ...(logChannelId ? { logChannelId } : {}),
            };
        }
    }

    return {
        departments,
        staffServers: {
            ...(normalizeOptionalString(rawStaffServers.allStaffServerId)
                ? {
                      allStaffServerId: normalizeOptionalString(
                          rawStaffServers.allStaffServerId
                      ),
                  }
                : {}),
            ...(normalizeOptionalString(rawStaffServers.allStaffLogChannelId)
                ? {
                      allStaffLogChannelId: normalizeOptionalString(
                          rawStaffServers.allStaffLogChannelId
                      ),
                  }
                : {}),
            departmentServers,
        },
    };
};

const parseStaffDepartmentConfig = (
    value: PrismaNamespace.JsonValue | null | undefined
): GuildStaffDepartmentConfig => {
    if (!value) return { ...defaultStaffDepartmentConfig };

    try {
        if (typeof value === "string") {
            return normalizeStaffDepartmentConfig(JSON.parse(value));
        }

        if (typeof value === "object") {
            return normalizeStaffDepartmentConfig(value);
        }
    } catch (error) {
        console.error("Failed to parse staff department config:", error);
    }

    return { ...defaultStaffDepartmentConfig };
};

/** Discord rejects a timeout longer than 28 days, so a stored ladder rung above
 *  that would only fail later, at the REST call, with the member untouched. */
const MAX_AUTOMOD_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
const MAX_AUTOMOD_LADDER_RUNGS = 8;
/** Bounds on the free-form lists. A corrupted (or hostile) config row must not
 *  be able to turn into an unbounded regex compile on the message hot path. */
const MAX_AUTOMOD_ID_LIST = 200;
const MAX_AUTOMOD_EXTRA_TERMS = 250;
const MAX_AUTOMOD_ALLOW_TERMS = 250;
const MAX_AUTOMOD_TERM_LENGTH = 80;
/** Snowflakes are 17-20 digits; anything longer is not an id. */
const MAX_SNOWFLAKE_LENGTH = 32;

const AUTOMOD_CATEGORY_SET = new Set<string>(AUTOMOD_CATEGORIES);
const AUTOMOD_MODES = new Set(["off", "shadow", "enforce"]);
const AUTOMOD_THRESHOLD_KEYS = [
    "log",
    "flag",
    "delete",
    "warn",
    "timeout",
    "escalate",
] as const;
const AUTOMOD_EVASION_LEVELS = new Set(["strict", "loose", "aggressive"]);
const AUTOMOD_LINK_MODES = new Set(["off", "newcomers", "all"]);
const AUTOMOD_INVITE_MODES = new Set(["off", "partners", "all"]);

const clampAutomodNumber = (
    value: unknown,
    min: number,
    max: number,
    fallback: number
) => {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
};

const automodBoolean = (value: unknown, fallback: boolean) =>
    typeof value === "boolean" ? value : fallback;

const automodIdList = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    for (const entry of value) {
        if (typeof entry !== "string") continue;
        const trimmed = entry.trim();
        if (!trimmed.length || trimmed.length > MAX_SNOWFLAKE_LENGTH) continue;
        seen.add(trimmed);
        if (seen.size >= MAX_AUTOMOD_ID_LIST) break;
    }
    return Array.from(seen);
};

const automodIsoTimestamp = (value: unknown): string | null => {
    if (typeof value !== "string" || !value.trim().length) return null;
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) return null;
    return new Date(parsed).toISOString();
};

const normalizeAutomodThresholds = (
    value: unknown,
    fallback: CategoryThresholds
): CategoryThresholds => {
    const source = value && typeof value === "object" ? (value as any) : {};
    const thresholds: CategoryThresholds = {};
    for (const key of AUTOMOD_THRESHOLD_KEYS) {
        const raw = source[key];
        if (raw === undefined || raw === null) {
            // Missing rung means "this category never reaches that action",
            // which is a legitimate configuration, only fall back when the key
            // is absent entirely and the default defines it.
            if (fallback[key] !== undefined) thresholds[key] = fallback[key];
            continue;
        }
        thresholds[key] = clampAutomodNumber(raw, 0, 100, fallback[key] ?? 100);
    }
    return thresholds;
};

const normalizeAutomodLadder = (value: unknown): number[] => {
    if (!Array.isArray(value) || !value.length) {
        return [...DEFAULT_TIMEOUT_LADDER_MS];
    }
    const ladder = value
        .slice(0, MAX_AUTOMOD_LADDER_RUNGS)
        .map((entry) =>
            clampAutomodNumber(
                entry,
                60_000,
                MAX_AUTOMOD_TIMEOUT_MS,
                DEFAULT_TIMEOUT_LADDER_MS[0]!
            )
        );
    return ladder.length ? ladder : [...DEFAULT_TIMEOUT_LADDER_MS];
};

const normalizeAutomodExtraTerms = (value: unknown): LexiconTerm[] => {
    if (!Array.isArray(value)) return [];
    const terms: LexiconTerm[] = [];
    for (const entry of value.slice(0, MAX_AUTOMOD_EXTRA_TERMS)) {
        if (!entry || typeof entry !== "object") continue;
        const record = entry as Record<string, unknown>;
        const term =
            typeof record.term === "string"
                ? record.term.trim().toLowerCase()
                : "";
        if (!term.length || term.length > MAX_AUTOMOD_TERM_LENGTH) continue;
        if (
            typeof record.category !== "string" ||
            !AUTOMOD_CATEGORY_SET.has(record.category)
        ) {
            continue;
        }

        const normalized: LexiconTerm = {
            term,
            category: record.category as AutomodCategory,
            rating: clampAutomodNumber(record.rating, 1, 5, 3),
        };
        if (
            typeof record.evasion === "string" &&
            AUTOMOD_EVASION_LEVELS.has(record.evasion)
        ) {
            normalized.evasion = record.evasion as EvasionLevel;
        }
        if (typeof record.family === "string" && record.family.trim().length) {
            normalized.family = record.family.trim().slice(0, 60);
        }
        if (record.requiresTarget === true) normalized.requiresTarget = true;
        if (typeof record.notes === "string" && record.notes.trim().length) {
            normalized.notes = record.notes.trim().slice(0, 300);
        }
        terms.push(normalized);
    }
    return terms;
};

const normalizeAutomodAllowTerms = (value: unknown): string[] => {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    for (const entry of value) {
        if (typeof entry !== "string") continue;
        const trimmed = entry.trim().toLowerCase();
        if (!trimmed.length || trimmed.length > MAX_AUTOMOD_TERM_LENGTH) {
            continue;
        }
        seen.add(trimmed);
        if (seen.size >= MAX_AUTOMOD_ALLOW_TERMS) break;
    }
    return Array.from(seen);
};

const normalizeAutomodLinkPolicy = (value: unknown): LinkPolicy => {
    const source = value && typeof value === "object" ? (value as any) : {};
    const fallback = defaultAutomodConfig.linkPolicy;
    return {
        mode: AUTOMOD_LINK_MODES.has(source.mode)
            ? (source.mode as LinkPolicy["mode"])
            : fallback.mode,
        allowRoleIds: automodIdList(source.allowRoleIds),
        minAccountAgeDays: clampAutomodNumber(
            source.minAccountAgeDays,
            0,
            365,
            fallback.minAccountAgeDays
        ),
        minGuildTenureHours: clampAutomodNumber(
            source.minGuildTenureHours,
            0,
            24 * 365,
            fallback.minGuildTenureHours
        ),
        allowInvites: AUTOMOD_INVITE_MODES.has(source.allowInvites)
            ? (source.allowInvites as LinkPolicy["allowInvites"])
            : fallback.allowInvites,
    };
};

/**
 * Rebuild a `GuildAutomodConfig` from untrusted JSON.
 *
 * Strictly per-key: unknown keys are dropped, unknown categories are dropped,
 * every number is clamped and every missing key falls back to the default. The
 * stored column is edited by staff UIs and (historically) by hand, so nothing
 * here may assume the shape it finds, a config that half-parses would be worse
 * than no config, because the engine would act on it.
 */
export const normalizeAutomodConfig = (
    input: unknown
): GuildAutomodConfig => {
    const source = input && typeof input === "object" ? (input as any) : {};

    const categories = {} as Record<AutomodCategory, CategorySettings>;
    const rawCategories =
        source.categories && typeof source.categories === "object"
            ? (source.categories as Record<string, unknown>)
            : {};

    // Iterating the known category list (rather than the stored keys) is what
    // drops categories that no longer exist in the product.
    for (const category of AUTOMOD_CATEGORIES) {
        const raw =
            rawCategories[category] && typeof rawCategories[category] === "object"
                ? (rawCategories[category] as Record<string, unknown>)
                : {};
        categories[category] = {
            enabled: automodBoolean(raw.enabled, true),
            thresholds: normalizeAutomodThresholds(
                raw.thresholds,
                DEFAULT_THRESHOLDS[category]
            ),
            timeoutLadderMs: normalizeAutomodLadder(raw.timeoutLadderMs),
        };
    }

    const enforceCategories: AutomodCategory[] = Array.isArray(
        source.enforceCategories
    )
        ? Array.from(
              new Set<AutomodCategory>(
                  source.enforceCategories.filter(
                      (entry: unknown): entry is AutomodCategory =>
                          typeof entry === "string" &&
                          AUTOMOD_CATEGORY_SET.has(entry)
                  )
              )
          )
        : [];

    const rawAi =
        source.ai && typeof source.ai === "object" ? (source.ai as any) : {};
    const rawNotify =
        source.notify && typeof source.notify === "object"
            ? (source.notify as any)
            : {};
    const rawLimits =
        source.limits && typeof source.limits === "object"
            ? (source.limits as any)
            : {};

    return {
        version: 1,
        mode: AUTOMOD_MODES.has(source.mode)
            ? (source.mode as GuildAutomodConfig["mode"])
            : defaultAutomodConfig.mode,
        enforceAfter: automodIsoTimestamp(source.enforceAfter),
        enforceCategories,
        categories,
        exemptRoleIds: automodIdList(source.exemptRoleIds),
        exemptChannelIds: automodIdList(source.exemptChannelIds),
        commerceChannelIds: automodIdList(source.commerceChannelIds),
        reportChannelIds: automodIdList(source.reportChannelIds),
        linkPolicy: normalizeAutomodLinkPolicy(source.linkPolicy),
        ai: {
            textEnabled: automodBoolean(
                rawAi.textEnabled,
                defaultAutomodConfig.ai.textEnabled
            ),
            visionEnabled: automodBoolean(
                rawAi.visionEnabled,
                defaultAutomodConfig.ai.visionEnabled
            ),
            hourlyTextBudget: clampAutomodNumber(
                rawAi.hourlyTextBudget,
                0,
                10_000,
                defaultAutomodConfig.ai.hourlyTextBudget
            ),
            hourlyVisionBudget: clampAutomodNumber(
                rawAi.hourlyVisionBudget,
                0,
                2_000,
                defaultAutomodConfig.ai.hourlyVisionBudget
            ),
        },
        notify: {
            dmUser: automodBoolean(
                rawNotify.dmUser,
                defaultAutomodConfig.notify.dmUser
            ),
            reviewChannelId:
                typeof rawNotify.reviewChannelId === "string" &&
                rawNotify.reviewChannelId.trim().length &&
                rawNotify.reviewChannelId.trim().length <= MAX_SNOWFLAKE_LENGTH
                    ? rawNotify.reviewChannelId.trim()
                    : null,
            quoteContentInDm: automodBoolean(
                rawNotify.quoteContentInDm,
                defaultAutomodConfig.notify.quoteContentInDm
            ),
        },
        limits: {
            maxActionsPer5Min: clampAutomodNumber(
                rawLimits.maxActionsPer5Min,
                1,
                500,
                defaultAutomodConfig.limits.maxActionsPer5Min
            ),
            maxActionsPerAuthorPer10Min: clampAutomodNumber(
                rawLimits.maxActionsPerAuthorPer10Min,
                1,
                100,
                defaultAutomodConfig.limits.maxActionsPerAuthorPer10Min
            ),
        },
        extraTerms: normalizeAutomodExtraTerms(source.extraTerms),
        allowTerms: normalizeAutomodAllowTerms(source.allowTerms),
        updatedAt: automodIsoTimestamp(source.updatedAt),
        updatedBy:
            typeof source.updatedBy === "string" &&
            source.updatedBy.trim().length &&
            source.updatedBy.trim().length <= MAX_SNOWFLAKE_LENGTH
                ? source.updatedBy.trim()
                : null,
    };
};

const parseAutomodConfig = (
    value: PrismaNamespace.JsonValue | null | undefined
): GuildAutomodConfig => {
    if (!value) return normalizeAutomodConfig(undefined);

    try {
        if (typeof value === "string") {
            return normalizeAutomodConfig(JSON.parse(value));
        }

        if (typeof value === "object") {
            return normalizeAutomodConfig(value);
        }
    } catch (error) {
        console.error("Failed to parse automod config:", error);
    }

    return normalizeAutomodConfig(undefined);
};

const buildCachedGuild = (guild: GuildRecord): CachedGuild => {
    const slug = guild.slug || normalizeSlug(guild.name);
    return {
        ...guild,
        slug,
        memberSnapshots: guild.memberSnapshots ?? [],
        marketplaceConfig: parseMarketplaceConfig(
            guild.marketplaceCategoryConfig as PrismaNamespace.JsonValue
        ),
        channelDirectory: parseChannelDirectory(
            guild.channelDirectory as PrismaNamespace.JsonValue
        ),
        skillRoleConfig: parseSkillRoleConfig(
            guild.skillRoleConfig as PrismaNamespace.JsonValue
        ),
        skillReviewerRoleIds:
            Array.isArray(guild.skillReviewerRoleIds) &&
            guild.skillReviewerRoleIds.length
                ? [...guild.skillReviewerRoleIds]
                : [...defaultSkillReviewerRoles],
        verificationConfig: parseVerificationConfig(
            guild.verificationConfig as PrismaNamespace.JsonValue
        ),
        premiumVoiceConfig: parsePremiumVoiceConfig(
            (guild as { premiumVoiceConfig?: PrismaNamespace.JsonValue })
                .premiumVoiceConfig
        ),
        classHostingConfig: parseClassHostingConfig(
            (guild as { classHostingConfig?: PrismaNamespace.JsonValue })
                .classHostingConfig
        ),
        staffDepartmentConfig: parseStaffDepartmentConfig(
            (guild as { staffDepartmentConfig?: PrismaNamespace.JsonValue })
                .staffDepartmentConfig
        ),
        automodConfig: parseAutomodConfig(
            (guild as { automodConfig?: PrismaNamespace.JsonValue })
                .automodConfig
        ),
    };
};

const seedGuildCache = (guilds: GuildRecord[]) => {
    guildCache.clear();
    for (const guild of guilds) {
        const cachedGuild = buildCachedGuild(guild);
        guildCache.set(cachedGuild.id, cachedGuild);
    }
    return guildCache;
};

const persistGuildCache = async () => {
    await persistentCacheStore.replaceNamespace(
        GUILD_CACHE_NAMESPACE,
        Array.from(guildCache.values()).map((guild) => ({
            key: guild.id,
            value: guild,
            ttlMs: GUILD_CACHE_TTL_MS,
            staleTtlMs: GUILD_CACHE_STALE_TTL_MS,
            tags: ["guild", `guild:${guild.id}`],
        }))
    );
};

const hydrateGuildCacheFromPersistentStore = async () => {
    const entries = await persistentCacheStore.getEntries<CachedGuild>(
        GUILD_CACHE_NAMESPACE,
        {
            allowStale: true,
        }
    );
    if (!entries.length) return false;

    guildCache.clear();
    for (const entry of entries) {
        guildCache.set(entry.key, entry.value);
    }

    return true;
};

const refreshGuildCacheFromDatabase = async () => {
    if (guildCacheRefreshPromise) return guildCacheRefreshPromise;

    guildCacheRefreshPromise = Prisma.guild.findMany({
        include: {
            memberSnapshots: true,
        },
    })
        .then(async (guilds) => {
            seedGuildCache(guilds);
            await persistGuildCache();
            return guildCache;
        })
        .finally(() => {
            guildCacheRefreshPromise = null;
        });

    return guildCacheRefreshPromise;
};

export async function loadGuildCache(force = false) {
    if (!force && guildCache.size) return guildCache;

    if (!force) {
        const hydrated = await hydrateGuildCacheFromPersistentStore();
        if (hydrated) {
            void refreshGuildCacheFromDatabase().catch((error) => {
                console.error("Failed to refresh guild cache from Prisma:", error);
            });
            return guildCache;
        }
    }

    return refreshGuildCacheFromDatabase();
}

export async function getAllGuilds() {
    await loadGuildCache();
    pruneInaccessibleGuilds();
    const removedGuildIds = new Set(await listRemovedGuildIds());
    const client = container.client;
    const accessibleGuilds =
        client?.guilds.cache.size > 0
            ? Array.from(guildCache.values()).filter(
                  (guild) =>
                      client.guilds.cache.has(guild.id) &&
                      !isGuildTemporarilyInaccessible(guild.id) &&
                      !removedGuildIds.has(guild.id)
              )
            : Array.from(guildCache.values()).filter(
                  (guild) =>
                      !isGuildTemporarilyInaccessible(guild.id) &&
                      !removedGuildIds.has(guild.id)
              );
    return filterVisibleGuildEntities(accessibleGuilds);
}

const fetchAndCacheGuildFromDiscord = async (guildId: string) => {
    if (isHiddenGuildId(guildId)) return null;
    if ((await listRemovedGuildIds()).includes(guildId)) return null;
    if (isGuildTemporarilyInaccessible(guildId)) {
        return null;
    }
    try {
        const client = container.client;
        const discordGuild =
            client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
        if (!discordGuild) return null;

        await ensureGuild({
            id: discordGuild.id,
            name: discordGuild.name,
            ownerId: (discordGuild as any).ownerId ?? discordGuild.ownerId ?? null,
        });

        await loadGuildCache(true);
        return guildCache.get(guildId) ?? null;
    } catch (error) {
        markGuildInaccessible(guildId);
        guildCache.delete(guildId);
        if (
            error instanceof DiscordAPIError &&
            (error.code === RESTJSONErrorCodes.UnknownGuild ||
                error.code === RESTJSONErrorCodes.MissingAccess)
        ) {
            return null;
        }
        console.error("Failed to fetch guild from Discord:", error);
        return null;
    }
};

export async function getGuildById(guildId: string) {
    if (isHiddenGuildId(guildId)) return null;
    if ((await listRemovedGuildIds()).includes(guildId)) return null;
    await loadGuildCache();
    return guildCache.get(guildId) ?? null;
}

export async function getGuildBySlug(slug: string) {
    await loadGuildCache();
    const removedGuildIds = new Set(await listRemovedGuildIds());

    for (const guild of guildCache.values()) {
        if (isHiddenGuildId(guild.id)) continue;
        if (removedGuildIds.has(guild.id)) continue;
        if (guild.slug === slug) return guild;
    }

    return null;
}

export async function ensureGuild(input: {
    id: string;
    name: string;
    ownerId?: string | null;
    staffRoleId?: string | null;
    middlemanRoleId?: string | null;
    classHostRoleId?: string | null;
    vinDevsStaffRoleId?: string | null;
    managementRoleId?: string | null;
    slug?: string | null;
    isMainServer?: boolean;
    skillReviewerRoleIds?: string[];
}) {
    const slug = normalizeSlug(input.slug ?? input.name);

    const guild = await Prisma.guild.upsert({
        where: {
            id: input.id,
        },
        update: {
            name: input.name,
            ownerId: input.ownerId ?? undefined,
            staffRoleId:
                input.staffRoleId !== undefined
                    ? input.staffRoleId
                    : undefined,
            middlemanRoleId:
                input.middlemanRoleId !== undefined
                    ? input.middlemanRoleId
                    : undefined,
            classHostRoleId:
                input.classHostRoleId !== undefined
                    ? input.classHostRoleId
                    : undefined,
            vinDevsStaffRoleId:
                input.vinDevsStaffRoleId !== undefined
                    ? input.vinDevsStaffRoleId
                    : undefined,
            managementRoleId:
                input.managementRoleId !== undefined
                    ? input.managementRoleId
                    : undefined,
            slug,
            isMainServer:
                typeof input.isMainServer === "boolean"
                    ? input.isMainServer
                    : undefined,
            skillReviewerRoleIds: Array.isArray(input.skillReviewerRoleIds)
                ? input.skillReviewerRoleIds
                : undefined,
        },
        create: {
            id: input.id,
            name: input.name,
            ownerId: input.ownerId ?? "unknown",
            slug,
            isMainServer: Boolean(input.isMainServer),
            staffRoleId: input.staffRoleId,
            middlemanRoleId: input.middlemanRoleId,
            classHostRoleId: input.classHostRoleId,
            vinDevsStaffRoleId: input.vinDevsStaffRoleId,
            managementRoleId: input.managementRoleId,
            marketplaceCategoryConfig: {
                ...defaultMarketplaceConfig,
                categories: { ...defaultMarketplaceConfig.categories },
            },
            channelDirectory: { ...defaultChannelDirectory },
            skillRoleConfig: { ...defaultSkillRoleConfig },
            skillReviewerRoleIds: Array.isArray(input.skillReviewerRoleIds)
                ? input.skillReviewerRoleIds
                : [...defaultSkillReviewerRoles],
            verificationConfig: { ...defaultVerificationConfig },
            premiumVoiceConfig: { ...defaultPremiumVoiceConfig },
            classHostingConfig: { ...defaultClassHostingConfig },
            staffDepartmentConfig: { ...defaultStaffDepartmentConfig },
            // `automodConfig` is deliberately NOT seeded here. A null column
            // reads back as `defaultAutomodConfig`, so guilds keep tracking the
            // shipped defaults instead of freezing today's thresholds into every
            // row the moment the bot joins.
        },
    });

    await loadGuildCache(true);
    return guild;
}

export async function setGuildVerificationConfig(
    guildId: string,
    config: GuildVerificationConfig
) {
    const normalizedConfig = normalizeVerificationConfig(config);
    await Prisma.guild.update({
        where: { id: guildId },
        data: {
            verificationConfig: normalizedConfig,
        },
    });

    if (normalizedConfig.roleCategories?.length) {
        try {
            const roleCategories = await provisionAndOrganizeRoleCategories(
                guildId,
                normalizedConfig.roleCategories
            );
            await Prisma.guild.update({
                where: { id: guildId },
                data: {
                    verificationConfig: {
                        ...normalizedConfig,
                        roleCategories,
                    },
                },
            });
        } catch (error) {
            console.error(
                `Failed to provision or organize role categories for ${guildId}:`,
                error
            );
        }
    }

    await loadGuildCache(true);
}

export async function setGuildPremiumVoiceConfig(
    guildId: string,
    config: GuildPremiumVoiceConfig
) {
    await Prisma.guild.update({
        where: { id: guildId },
        data: {
            premiumVoiceConfig: {
                ...defaultPremiumVoiceConfig,
                ...config,
            },
        },
    });

    await loadGuildCache(true);
}

export async function setGuildClassHostingConfig(
    guildId: string,
    config: GuildClassHostingConfig
) {
    await Prisma.guild.update({
        where: { id: guildId },
        data: {
            classHostingConfig: {
                ...defaultClassHostingConfig,
                ...config,
            },
        },
    });

    await loadGuildCache(true);
}

export function canManageVinDevsStaff(discordId: string) {
    return VINDEVS_SUPERUSER_IDS.has(discordId);
}

export function isVinDevsStaffMember(
    discordId: string,
    guild: CachedGuild | null
) {
    if (!guild) return false;
    if (canManageVinDevsStaff(discordId)) return true;

    if (guild.vinDevsStaffRoleId && guild.memberSnapshots?.length) {
        for (const entry of guild.memberSnapshots) {
            if (
                entry.discordId === discordId &&
                entry.roles.includes(guild.vinDevsStaffRoleId)
            ) {
                return true;
            }
        }
    }

    return false;
}

const mergeCategoryMaps = (
    current: Record<string, Record<string, string>>,
    updates?: Record<string, Record<string, string>>
) => {
    const merged = { ...current };
    if (!updates) return merged;

    for (const [category, roles] of Object.entries(updates)) {
        merged[category] = {
            ...(merged[category] ?? {}),
        };

        for (const [role, channelId] of Object.entries(roles)) {
            if (typeof channelId === "string" && channelId.length) {
                merged[category][role] = channelId;
            } else if (
                merged[category] &&
                Object.prototype.hasOwnProperty.call(merged[category], role)
            ) {
                delete merged[category][role];
            }
        }
    }

    return merged;
};

export async function updateMarketplaceConfig(
    guildId: string,
    updates: Partial<GuildMarketplaceConfig>
) {
    await loadGuildCache();
    const cachedGuild = guildCache.get(guildId);
    const current = cachedGuild?.marketplaceConfig ?? defaultMarketplaceConfig;

    const baseChannelDirectory =
        cachedGuild?.channelDirectory ?? defaultChannelDirectory;

    const merged: GuildMarketplaceConfig = {
        reviewChannelId:
            updates.reviewChannelId ?? current.reviewChannelId ?? undefined,
        loggingChannelId:
            updates.loggingChannelId ?? current.loggingChannelId ?? undefined,
        assetsChannelId:
            updates.assetsChannelId ?? current.assetsChannelId ?? undefined,
        categories: mergeCategoryMaps(current.categories, updates.categories),
    };

    await Prisma.guild.upsert({
        where: {
            id: guildId,
        },
        update: {
            marketplaceCategoryConfig: merged,
        },
        create: {
            id: guildId,
            name: cachedGuild?.name ?? guildId,
            ownerId: cachedGuild?.ownerId ?? "",
            slug: cachedGuild?.slug ?? normalizeSlug(guildId),
            marketplaceCategoryConfig: merged,
            channelDirectory: { ...baseChannelDirectory },
            premiumVoiceConfig: { ...defaultPremiumVoiceConfig },
            classHostingConfig: { ...defaultClassHostingConfig },
        },
    });

    await loadGuildCache(true);
    return merged;
}

export const getMarketplaceConfig = async (guildId: string) => {
    const guild = await getGuildById(guildId);
    return guild?.marketplaceConfig ?? { ...defaultMarketplaceConfig };
};

export const getChannelDirectory = async (guildId: string) => {
    const guild = await getGuildById(guildId);
    return guild?.channelDirectory ?? { ...defaultChannelDirectory };
};

export const getSkillRoleConfig = async (guildId: string) => {
    const guild = await getGuildById(guildId);
    return guild?.skillRoleConfig ?? { ...defaultSkillRoleConfig };
};

export const getSkillReviewerRoleIds = async (guildId: string) => {
    const guild = await getGuildById(guildId);
    return guild?.skillReviewerRoleIds ?? [...defaultSkillReviewerRoles];
};

export const getGuildPremiumVoiceConfig = async (guildId: string) => {
    const guild = await getGuildById(guildId);
    return guild?.premiumVoiceConfig ?? { ...defaultPremiumVoiceConfig };
};

export const getGuildClassHostingConfig = async (guildId: string) => {
    const guild = await getGuildById(guildId);
    return guild?.classHostingConfig ?? { ...defaultClassHostingConfig };
};

/**
 * Read a guild's automod config.
 *
 * GOTCHA: `loadGuildCache()` can hydrate from the persistent cache, whose stored
 * objects were serialised by an older build and never pass through
 * `buildCachedGuild`. For up to the cache TTL after a deploy, `automodConfig`
 * therefore reads back `undefined` on guilds that have not been refreshed yet,
 * so this must re-normalize rather than trust the cached shape.
 *
 * The failure mode is deliberately safe: the default is `mode: "off"`, so a
 * stale hydrate means "automod does nothing" for a few minutes, never "automod
 * enforces something nobody configured".
 */
export const getGuildAutomodConfig = async (
    guildId: string
): Promise<GuildAutomodConfig> => {
    const guild = await getGuildById(guildId);
    return normalizeAutomodConfig(
        (guild as { automodConfig?: unknown } | null)?.automodConfig
    );
};

export async function setGuildAutomodConfig(
    guildId: string,
    config: GuildAutomodConfig,
    updatedBy?: string | null
) {
    const normalized = normalizeAutomodConfig({
        ...config,
        updatedAt: new Date().toISOString(),
        updatedBy: updatedBy ?? config.updatedBy ?? null,
    });

    await Prisma.guild.update({
        where: { id: guildId },
        data: {
            automodConfig: normalized as unknown as PrismaNamespace.InputJsonValue,
        },
    });

    await loadGuildCache(true);
    return normalized;
}

export const getStaffDepartmentConfig = async (guildId: string) => {
    const guild = await getGuildById(guildId);
    return guild?.staffDepartmentConfig ?? { ...defaultStaffDepartmentConfig };
};

export async function setGuildStaffDepartmentConfig(
    guildId: string,
    config: GuildStaffDepartmentConfig
) {
    await Prisma.guild.update({
        where: { id: guildId },
        data: {
            staffDepartmentConfig: normalizeStaffDepartmentConfig(config),
        },
    });

    await loadGuildCache(true);
}

export type GuildChannelKey = keyof GuildChannelDirectory;

const mergeChannelDirectory = (
    current: GuildChannelDirectory,
    updates: Partial<GuildChannelDirectory>
) => {
    const merged: GuildChannelDirectory = { ...current };

    for (const [key, value] of Object.entries(updates)) {
        const typedKey = key as keyof GuildChannelDirectory;

        if (typeof value === "string" && value.length) {
            merged[typedKey] = value;
        } else {
            delete merged[typedKey];
        }
    }

    return merged;
};

export async function updateGuildChannelDirectory(
    guildId: string,
    updates: Partial<GuildChannelDirectory>
) {
    await loadGuildCache();
    const cachedGuild = guildCache.get(guildId);
    const current = cachedGuild?.channelDirectory ?? defaultChannelDirectory;
    const merged = mergeChannelDirectory(current, updates);

    const baseMarketplaceConfig =
        cachedGuild?.marketplaceConfig ?? defaultMarketplaceConfig;
    const baseChannelDirectory =
        cachedGuild?.channelDirectory ?? defaultChannelDirectory;

    await Prisma.guild.upsert({
        where: {
            id: guildId,
        },
        update: {
            channelDirectory: merged,
        },
        create: {
            id: guildId,
            name: cachedGuild?.name ?? guildId,
            ownerId: cachedGuild?.ownerId ?? "",
            slug: cachedGuild?.slug ?? normalizeSlug(guildId),
            channelDirectory: merged,
            marketplaceCategoryConfig: {
                ...baseMarketplaceConfig,
                categories: { ...baseMarketplaceConfig.categories },
            },
            premiumVoiceConfig: { ...defaultPremiumVoiceConfig },
            classHostingConfig: { ...defaultClassHostingConfig },
            staffDepartmentConfig: { ...defaultStaffDepartmentConfig },
        },
    });

    await loadGuildCache(true);
    return merged;
}

export async function getMainServer() {
    const guilds = await getAllGuilds();
    return guilds.find((guild) => guild.isMainServer) ?? guilds[0] ?? null;
}

export const getPremiumVoiceHosts = async () => {
    const guilds = await getAllGuilds();
    return guilds
        .filter((guild) => guild.premiumVoiceConfig?.enabled)
        .map((guild) => ({
            guildId: guild.id,
            name: guild.name,
            ...guild.premiumVoiceConfig,
        }));
};

export const getPremiumVoiceHost = async () => {
    const hosts = await getPremiumVoiceHosts();
    if (!hosts.length) return null;
    const mainServer = await getMainServer();
    const mainHost =
        (mainServer && hosts.find((host) => host.guildId === mainServer.id)) ??
        hosts[0];
    return mainHost ?? null;
};

export async function resolveGuildChannelId(
    guildId: string | null | undefined,
    key: GuildChannelKey
) {
    let targetGuildId = guildId ?? undefined;
    if (!targetGuildId) {
        const mainServer = await getMainServer();
        targetGuildId = mainServer?.id;
    }

    if (!targetGuildId) return null;

    const directory = await getChannelDirectory(targetGuildId);
    return directory[key] ?? null;
}

export type { CachedGuild };

export const initializeServerDirectory = async () => {
    const seeds = getMainServerSeeds();
    const removedGuildIds = new Set(await listRemovedGuildIds());

    for (const seed of seeds) {
        if (removedGuildIds.has(seed.id)) continue;
        const cached = await fetchAndCacheGuildFromDiscord(seed.id);
        if (!cached) {
            continue;
        }

        const updates: PrismaNamespace.GuildUpdateInput = {};

        if (seed.isMainServer && !cached.isMainServer) {
            updates.isMainServer = true;
        }

        if (!cached.slug || cached.slug === cached.id) {
            updates.slug = normalizeSlug(seed.slug ?? seed.name ?? cached.name);
        }

        if (seed.name && cached.name === cached.id) {
            updates.name = seed.name;
        }

        if (Object.keys(updates).length) {
            await Prisma.guild.update({
                where: { id: seed.id },
                data: updates,
            });
        }
    }

    const configuredServerIds = (await getConfiguredServerIds()).filter(
        (guildId) => !removedGuildIds.has(guildId)
    );
    await Promise.all(
        configuredServerIds.map((id) => fetchAndCacheGuildFromDiscord(id))
    );
};

export const pruneUnregisteredGuilds = async () => {
    try {
        const registered = await getAllGuilds();
        const removedGuildIds = new Set(await listRemovedGuildIds());
        const allowed = new Set<string>([
            ...(await getConfiguredServerIds())
                .filter(Boolean)
                .filter((guildId) => !removedGuildIds.has(guildId)),
            ...registered.map((guild) => guild.id),
            ...getHiddenGuildIds(),
        ]);

        const client = container.client;
        const leaves: string[] = [];

        for (const guild of client.guilds.cache.values()) {
            if (!allowed.has(guild.id)) {
                leaves.push(guild.id);
                await guild.leave().catch((error) =>
                    console.warn("Failed to leave unregistered guild", guild.id, error)
                );
            }
        }

        if (leaves.length) {
            console.warn(
                `Left ${leaves.length} unregistered guild(s): ${leaves.join(", ")}`
            );
        }
    } catch (error) {
        console.error("Failed to prune unregistered guilds:", error);
    }
};
