import { container } from "@sapphire/framework";
import { ChannelType } from "discord.js";
import { type GuildChannelDirectory } from "@/services/GuildService";
import { MARKETPLACE_CATEGORY_PRESETS } from "@/services/MarketplaceService/config";
import { callGeminiJson } from "@/services/AiAssistService";
import { listSkillRolesByGuild } from "@/services/SkillRoleService";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_RANK_DEFINITIONS,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";

type GuildChannelOption = {
    id: string;
    name: string;
    parentName: string | null;
    type: "text" | "voice" | "category";
};

type GuildRoleOption = {
    id: string;
    name: string;
};

type MarketplaceSuggestions = {
    reviewChannelId: string | null;
    loggingChannelId: string | null;
    assetsChannelId: string | null;
    categories: Record<string, Record<string, string>>;
};

export type StaffSetupAutofillSuggestions = {
    usedAi: boolean;
    source: "heuristic" | "hybrid";
    skillReviewerRoleIds: string[];
    roles: {
        staffRoleId: string | null;
        vinDevsStaffRoleId: string | null;
        managementRoleId: string | null;
        middlemanRoleId: string | null;
    };
    verification: {
        verifiedRoleId: string | null;
        unverifiedRoleId: string | null;
        verifiedSeparatorRoleId: string | null;
        unverifiedSeparatorRoleId: string | null;
        handpickedRoleId: string | null;
    };
    channels: {
        staffChannelId: string | null;
        scamLogChannelId: string | null;
    };
    skillRoles: Record<string, string>;
    staffDepartments: Partial<
        Record<StaffDepartmentKey, Partial<Record<StaffRankKey, string>>>
    >;
    staffServers: {
        allStaffServerId: string | null;
        allStaffLogChannelId: string | null;
        departmentServers: Partial<
            Record<
                StaffDepartmentKey,
                {
                    serverId: string | null;
                    logChannelId: string | null;
                }
            >
        >;
    };
    channelDirectory: Partial<GuildChannelDirectory>;
    marketplace: MarketplaceSuggestions;
};

const CHANNEL_DIRECTORY_PATTERNS: Record<
    keyof GuildChannelDirectory,
    RegExp[]
> = {
    altDetection: [/alt/i, /alts/i, /detect/i],
    partnershipApplications: [/partner/i, /application/i],
    partnershipLogs: [/partner/i, /log/i],
    verificationLogs: [/verif/i, /link/i, /onboard/i],
    moderationLogs: [/mod/i, /moderation/i, /log/i],
    staffDiscussions: [/staff/i, /(chat|discussion|general|talk|team)/i],
    scamlogAlerts: [/(scam|fraud)/i, /(alert|log|case)/i],
    activitiesAnnouncements: [/(activities|activity|event|giveaway)/i, /announce/i],
    staffServerLogs: [/staff/i, /(server|setup|audit|appeal|log)/i],
};

const ROLE_PATTERNS = {
    staffRoleId: [/^staff$/i, /\bstaff\b/i, /\bteam\b/i],
    vinDevsStaffRoleId: [/vindevs/i, /vin devs/i, /\bhq\b/i, /\bnetwork\b/i],
    managementRoleId: [/management/i, /\bmanager\b/i, /\badmin team\b/i],
    middlemanRoleId: [/middleman/i, /\bmm\b/i],
    verifiedRoleId: [/^verified$/i, /\bverified\b/i],
    unverifiedRoleId: [/^unverified$/i, /\bunverified\b/i],
    verifiedSeparatorRoleId: [/verified/i, /separator/i],
    unverifiedSeparatorRoleId: [/unverified/i, /separator/i],
    handpickedRoleId: [/handpicked/i, /\bhpr\b/i],
    skillReviewerRoleIds: [
        /skill/i,
        /review/i,
        /reviewer/i,
        /admission/i,
        /evaluator/i,
    ],
};

const STAFF_DEPARTMENT_PATTERNS: Record<StaffDepartmentKey, RegExp[]> = {
    moderation: [/\bmod\b/i, /moderation/i, /moderator/i],
    administration: [/\badmin\b/i, /administration/i],
    scam_investigation: [/scam/i, /fraud/i, /investigat/i],
    marketplace: [/market/i, /marketplace/i],
    community_representatives: [/community/i, /representative/i, /\brep\b/i],
    admissions_evaluators: [/admission/i, /evaluator/i, /reviewer/i],
    class_hosting: [/class/i, /host/i, /workshop/i, /teacher/i, /instructor/i],
};

const STAFF_SERVER_LOG_PATTERNS: Record<StaffDepartmentKey, RegExp[]> = {
    moderation: [/mod/i, /moderation/i, /case/i, /appeal/i, /log/i],
    administration: [/admin/i, /management/i, /staff/i, /audit/i, /log/i],
    scam_investigation: [/scam/i, /fraud/i, /banlog/i, /appeal/i, /log/i],
    marketplace: [/market/i, /asset/i, /listing/i, /appeal/i, /log/i],
    community_representatives: [/community/i, /support/i, /ticket/i, /log/i],
    admissions_evaluators: [/admission/i, /application/i, /review/i, /log/i],
    class_hosting: [/class/i, /host/i, /workshop/i, /session/i, /log/i],
};

const STAFF_RANK_PATTERNS: Record<StaffRankKey, RegExp[]> = {
    department_leader: [/department lead/i, /dept lead/i, /head/i, /director/i],
    team_leader: [/team lead/i, /\blead\b/i],
    management: [/management/i, /\bmanager\b/i],
    senior: [/\bsenior\b/i, /\bsr\b/i],
    base: [/\bstaff\b/i, /\bteam\b/i, /\bmember\b/i],
    trial: [/\btrial\b/i, /trainee/i, /intern/i],
};

const SKILL_ROLE_PATTERNS: Record<string, RegExp[]> = {
    scripter: [/script/i, /scripter/i, /luau/i],
    builder: [/builder/i, /\bbuild\b/i],
    modeler: [/model/i, /\b3d\b/i, /mesh/i],
    designer: [/design/i, /ui/i, /ux/i],
    vfx: [/vfx/i, /effect/i, /fx\b/i],
    animator: [/animat/i],
    graphics: [/graphic/i, /gfx/i, /thumbnail/i],
    artist: [/artist/i, /art\b/i, /illustrat/i],
    clothing: [/cloth/i, /ugc/i, /fashion/i],
    sound: [/sound/i, /music/i, /\bsfx\b/i, /audio/i],
    voice: [/voice/i, /\bvo\b/i, /actor/i],
    programmer: [/program/i, /developer/i, /engineer/i, /systems/i],
    business: [/business/i, /production/i, /producer/i, /manager/i],
    qa: [/\bqa\b/i, /quality/i, /tester/i, /test/i],
    community: [/community/i, /support/i],
    marketing: [/marketing/i, /growth/i],
    creator: [/creator/i, /content/i, /influencer/i],
    writer: [/writer/i, /writing/i, /narrative/i, /story/i],
};

const MARKETPLACE_PATTERNS = {
    reviewChannelId: [/market/i, /(review|queue|approval)/i],
    loggingChannelId: [/market/i, /(log|audit|history)/i],
    assetsChannelId: [/market/i, /(asset|listing|delivery|download)/i],
};

const MARKETPLACE_CATEGORY_ALIASES: Record<string, string[]> = {
    hiring: [
        "hiring",
        "lfd",
        "looking for devs",
        "looking for developers",
        "need devs",
        "need developers",
        "recruiting",
    ],
    "for-hire": [
        "for hire",
        "fh",
        "hireable",
        "available for hire",
        "open for work",
        "open for hire",
    ],
};

const normalizeText = (value: string) =>
    value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();

const escapeRegex = (value: string) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const uniqueStrings = (values: Array<string | null | undefined>) =>
    Array.from(
        new Set(
            values
                .map((value) => String(value ?? "").trim())
                .filter((value) => value.length > 0)
        )
    );

const includesNormalizedPhrase = (haystack: string, needle: string) =>
    new RegExp(`(?:^| )${escapeRegex(needle)}(?:$| )`).test(haystack);

const sanitizeId = (value: unknown, validIds: Set<string>) => {
    const candidate = String(value ?? "").trim();
    return candidate && validIds.has(candidate) ? candidate : null;
};

const scoreMatch = (name: string, patterns: RegExp[]) =>
    patterns.reduce((score, pattern) => score + (pattern.test(name) ? 1 : 0), 0);

const inferRoleId = (roles: GuildRoleOption[], patterns: RegExp[]) => {
    const scored = roles
        .map((role) => ({
            id: role.id,
            score: scoreMatch(normalizeText(role.name), patterns),
        }))
        .filter((entry) => entry.score > 0)
        .sort((left, right) => right.score - left.score);
    return scored[0]?.id ?? null;
};

const scoreVerifiedMemberRole = (roleName: string) => {
    const normalized = normalizeText(roleName);
    if (!normalized.length) return Number.NEGATIVE_INFINITY;

    let score = 0;
    if (/^members?$/i.test(normalized)) score += 18;
    if (/^verified$/i.test(normalized)) score += 16;
    if (/^verified members?$/i.test(normalized)) score += 18;
    if (/\bmembers?\b/i.test(normalized) && normalized.split(" ").length <= 2) {
        score += 6;
    }
    if (/\bverified\b/i.test(normalized)) score += 5;
    if (/\bcommunity\b/i.test(normalized) && /\bmembers?\b/i.test(normalized)) {
        score += 2;
    }

    if (/\bunverified\b/i.test(normalized)) score -= 30;
    if (/\bseparator\b/i.test(normalized)) score -= 30;
    if (/\broblox\b/i.test(normalized)) score -= 20;
    if (/\brover\b/i.test(normalized)) score -= 20;
    if (/\bbloxlink\b/i.test(normalized)) score -= 20;
    if (/\blink(?:ed|ing)?\b/i.test(normalized)) score -= 12;
    if (/\blegacy\b/i.test(normalized)) score -= 6;
    if (/\bvip\b/i.test(normalized)) score -= 6;
    if (/\bpremium\b/i.test(normalized)) score -= 6;
    if (/\bbooster\b/i.test(normalized)) score -= 6;
    if (/\bstaff\b/i.test(normalized)) score -= 6;
    if (/\bteam\b/i.test(normalized)) score -= 6;
    if (/\bdev(?:eloper)?s?\b/i.test(normalized)) score -= 4;

    return score;
};

const inferVerifiedMemberRoleId = (roles: GuildRoleOption[]) => {
    const scored = roles
        .map((role) => ({
            id: role.id,
            name: role.name,
            score: scoreVerifiedMemberRole(role.name),
        }))
        .filter((entry) => entry.score > 0)
        .sort(
            (left, right) =>
                right.score - left.score || left.name.length - right.name.length
        );
    return scored[0]?.id ?? null;
};

const resolveVerifiedRoleSuggestion = (
    candidateId: string | null,
    fallbackId: string | null,
    roleNameById: Map<string, string>
) => {
    const candidateScore = candidateId
        ? scoreVerifiedMemberRole(roleNameById.get(candidateId) ?? "")
        : Number.NEGATIVE_INFINITY;
    const fallbackScore = fallbackId
        ? scoreVerifiedMemberRole(roleNameById.get(fallbackId) ?? "")
        : Number.NEGATIVE_INFINITY;

    if (candidateScore <= 0) {
        return fallbackId ?? candidateId;
    }
    if (fallbackScore > candidateScore) {
        return fallbackId;
    }
    return candidateId ?? fallbackId;
};

const inferRoleIds = (
    roles: GuildRoleOption[],
    patterns: RegExp[],
    options?: { limit?: number; minScore?: number }
) =>
    roles
        .map((role) => ({
            id: role.id,
            score: scoreMatch(normalizeText(role.name), patterns),
        }))
        .filter((entry) => entry.score >= (options?.minScore ?? 1))
        .sort((left, right) => right.score - left.score)
        .slice(0, options?.limit ?? roles.length)
        .map((entry) => entry.id);

const inferDepartmentRoleId = (
    roles: GuildRoleOption[],
    departmentKey: StaffDepartmentKey,
    rankKey: StaffRankKey
) => {
    const departmentPatterns = STAFF_DEPARTMENT_PATTERNS[departmentKey];
    const rankPatterns = STAFF_RANK_PATTERNS[rankKey];
    const otherRankPatterns = STAFF_RANK_DEFINITIONS.filter(
        (rank) => rank.key !== rankKey
    ).flatMap((rank) => STAFF_RANK_PATTERNS[rank.key]);

    const scored = roles
        .map((role) => {
            const normalized = normalizeText(role.name);
            const departmentScore = scoreMatch(normalized, departmentPatterns);
            const rankScore = scoreMatch(normalized, rankPatterns);
            const otherRankScore = scoreMatch(normalized, otherRankPatterns);
            let score = departmentScore * 4 + rankScore * 3 - otherRankScore * 2;
            if (rankKey === "base" && departmentScore > 0 && rankScore === 0) {
                score += 2;
            }
            return { id: role.id, score };
        })
        .filter((entry) => entry.score > 3)
        .sort((left, right) => right.score - left.score);
    return scored[0]?.id ?? null;
};

const inferChannelId = (channels: GuildChannelOption[], patterns: RegExp[]) => {
    const scored = channels
        .map((channel) => {
            const haystack = normalizeText(
                `${channel.parentName ?? ""} ${channel.name}`.trim()
            );
            return {
                id: channel.id,
                score: scoreMatch(haystack, patterns),
            };
        })
        .filter((entry) => entry.score > 0)
        .sort((left, right) => right.score - left.score);
    return scored[0]?.id ?? null;
};

const inferMarketplaceCategoryMap = (channels: GuildChannelOption[]) => {
    const categories: MarketplaceSuggestions["categories"] = Object.fromEntries(
        Object.entries(MARKETPLACE_CATEGORY_PRESETS).map(([category, roles]) => [
            category,
            Object.fromEntries(roles.map((role) => [role, ""])),
        ])
    );

    for (const [category, roles] of Object.entries(MARKETPLACE_CATEGORY_PRESETS)) {
        const categoryNeedles = uniqueStrings([
            category,
            ...(MARKETPLACE_CATEGORY_ALIASES[category] ?? []),
        ]).map((value) => normalizeText(value));
        for (const role of roles) {
            const roleNeedles = normalizeText(role).split(" ").filter(Boolean);
            const best = channels
                .map((channel) => {
                    const haystack = normalizeText(
                        `${channel.parentName ?? ""} ${channel.name}`.trim()
                    );
                    let score = 0;
                    for (const needle of categoryNeedles) {
                        if (needle && includesNormalizedPhrase(haystack, needle)) {
                            score += needle.length + 2;
                        }
                    }
                    for (const needle of roleNeedles) {
                        if (needle && includesNormalizedPhrase(haystack, needle)) {
                            score += needle.length + 1;
                        }
                    }
                    return { id: channel.id, score };
                })
                .filter((entry) => entry.score > 0)
                .sort((left, right) => right.score - left.score)[0];
            if (best?.id) {
                categories[category]![role] = best.id;
            }
        }
    }

    return categories;
};

const buildHeuristicSuggestions = (
    roles: GuildRoleOption[],
    channels: GuildChannelOption[],
    skillDefinitions: Array<{ key: string; label: string }>
): StaffSetupAutofillSuggestions => {
    const staffDepartments = STAFF_DEPARTMENT_DEFINITIONS.reduce(
        (accumulator, department) => {
            const rankMap = STAFF_RANK_DEFINITIONS.reduce(
                (rankAccumulator, rank) => {
                    const roleId = inferDepartmentRoleId(
                        roles,
                        department.key,
                        rank.key
                    );
                    if (roleId) {
                        rankAccumulator[rank.key] = roleId;
                    }
                    return rankAccumulator;
                },
                {} as Partial<Record<StaffRankKey, string>>
            );
            if (Object.keys(rankMap).length) {
                accumulator[department.key] = rankMap;
            }
            return accumulator;
        },
        {} as Partial<
            Record<StaffDepartmentKey, Partial<Record<StaffRankKey, string>>>
        >
    );

    const skillRoles = Object.fromEntries(
        skillDefinitions.map((definition) => [
            definition.key,
            inferRoleId(
                roles,
                SKILL_ROLE_PATTERNS[definition.key] ?? [
                    new RegExp(escapeRegex(definition.key), "i"),
                    new RegExp(escapeRegex(definition.label), "i"),
                ]
            ) ?? "",
        ])
    );

    return {
        usedAi: false,
        source: "heuristic",
        skillReviewerRoleIds: inferRoleIds(roles, ROLE_PATTERNS.skillReviewerRoleIds, {
            limit: 3,
            minScore: 2,
        }),
        roles: {
            staffRoleId: inferRoleId(roles, ROLE_PATTERNS.staffRoleId),
            vinDevsStaffRoleId: inferRoleId(roles, ROLE_PATTERNS.vinDevsStaffRoleId),
            managementRoleId: inferRoleId(roles, ROLE_PATTERNS.managementRoleId),
            middlemanRoleId: inferRoleId(roles, ROLE_PATTERNS.middlemanRoleId),
        },
        verification: {
            verifiedRoleId: inferVerifiedMemberRoleId(roles),
            unverifiedRoleId: inferRoleId(roles, ROLE_PATTERNS.unverifiedRoleId),
            verifiedSeparatorRoleId: inferRoleId(
                roles,
                ROLE_PATTERNS.verifiedSeparatorRoleId
            ),
            unverifiedSeparatorRoleId: inferRoleId(
                roles,
                ROLE_PATTERNS.unverifiedSeparatorRoleId
            ),
            handpickedRoleId: inferRoleId(roles, ROLE_PATTERNS.handpickedRoleId),
        },
        channels: {
            staffChannelId: inferChannelId(
                channels,
                CHANNEL_DIRECTORY_PATTERNS.staffDiscussions
            ),
            scamLogChannelId: inferChannelId(
                channels,
                CHANNEL_DIRECTORY_PATTERNS.scamlogAlerts
            ),
        },
        skillRoles,
        staffDepartments,
        staffServers: {
            allStaffServerId: null,
            allStaffLogChannelId:
                inferChannelId(channels, CHANNEL_DIRECTORY_PATTERNS.staffDiscussions) ??
                inferChannelId(channels, CHANNEL_DIRECTORY_PATTERNS.moderationLogs),
            departmentServers: Object.fromEntries(
                STAFF_DEPARTMENT_DEFINITIONS.map((department) => [
                    department.key,
                    {
                        serverId: null,
                        logChannelId:
                            inferChannelId(
                                channels,
                                STAFF_SERVER_LOG_PATTERNS[department.key]
                            ) ?? "",
                    },
                ]).filter(([, value]) =>
                    Boolean((value as { logChannelId?: string }).logChannelId)
                )
            ) as StaffSetupAutofillSuggestions["staffServers"]["departmentServers"],
        },
        channelDirectory: Object.fromEntries(
            Object.entries(CHANNEL_DIRECTORY_PATTERNS)
                .map(([key, patterns]) => [key, inferChannelId(channels, patterns)])
                .filter(
                    ([, channelId]) =>
                        typeof channelId === "string" && channelId.length > 0
                )
        ) as Partial<GuildChannelDirectory>,
        marketplace: {
            reviewChannelId: inferChannelId(
                channels,
                MARKETPLACE_PATTERNS.reviewChannelId
            ),
            loggingChannelId: inferChannelId(
                channels,
                MARKETPLACE_PATTERNS.loggingChannelId
            ),
            assetsChannelId: inferChannelId(
                channels,
                MARKETPLACE_PATTERNS.assetsChannelId
            ),
            categories: inferMarketplaceCategoryMap(channels),
        },
    };
};

const buildAiPrompt = (
    channels: GuildChannelOption[],
    roles: GuildRoleOption[],
    skillDefinitions: Array<{ key: string; label: string }>
) => {
    const channelLines = channels.map(
        (channel) =>
            `${channel.id} | ${channel.type} | ${channel.parentName ?? "no-parent"} / ${channel.name}`
    );
    const roleLines = roles.map((role) => `${role.id} | ${role.name}`);

    return [
        "Fill a Discord staff setup form using the provided roles and channels.",
        "Return strict JSON only. Use only IDs from the provided lists. Leave fields null when unsure.",
        "Servers may use different naming and hierarchy. Infer by meaning, not by exact label matches.",
        "Member usually means the main verified role.",
        "Roblox Verified, Rover Verified, Bloxlink Verified, linked roles, and separator roles are not the main verified role unless there is no better member/verified role.",
        "Marketplace shorthand: FH / For Hire / Hireable means the for-hire category.",
        "Marketplace shorthand: LFD / Looking for Devs / Hiring means the hiring category.",
        "For staffServers, only fill log channel IDs from the channel list. Leave server IDs null unless the server ID is explicitly visible in the input.",
        JSON.stringify({
            skillReviewerRoleIds: [],
            roles: {
                staffRoleId: null,
                vinDevsStaffRoleId: null,
                managementRoleId: null,
                middlemanRoleId: null,
            },
            verification: {
                verifiedRoleId: null,
                unverifiedRoleId: null,
                verifiedSeparatorRoleId: null,
                unverifiedSeparatorRoleId: null,
                handpickedRoleId: null,
            },
            channels: {
                staffChannelId: null,
                scamLogChannelId: null,
            },
            skillRoles: Object.fromEntries(
                skillDefinitions.map((definition) => [definition.key, null])
            ),
            staffDepartments: Object.fromEntries(
                STAFF_DEPARTMENT_DEFINITIONS.map((department) => [
                    department.key,
                    Object.fromEntries(
                        STAFF_RANK_DEFINITIONS.map((rank) => [rank.key, null])
                    ),
                ])
            ),
            staffServers: {
                allStaffServerId: null,
                allStaffLogChannelId: null,
                departmentServers: Object.fromEntries(
                    STAFF_DEPARTMENT_DEFINITIONS.map((department) => [
                        department.key,
                        { serverId: null, logChannelId: null },
                    ])
                ),
            },
            channelDirectory: {
                altDetection: null,
                partnershipApplications: null,
                partnershipLogs: null,
                verificationLogs: null,
                moderationLogs: null,
                staffDiscussions: null,
                scamlogAlerts: null,
                activitiesAnnouncements: null,
            },
            marketplace: {
                reviewChannelId: null,
                loggingChannelId: null,
                assetsChannelId: null,
                categories: Object.fromEntries(
                    Object.entries(MARKETPLACE_CATEGORY_PRESETS).map(
                        ([category, categoryRoles]) => [
                            category,
                            Object.fromEntries(
                                categoryRoles.map((role) => [role, null])
                            ),
                        ]
                    )
                ),
            },
        }),
        "",
        "Roles:",
        ...roleLines,
        "",
        "Channels:",
        ...channelLines,
    ].join("\n");
};

const sanitizeCategorySuggestions = (
    value: unknown,
    validChannelIds: Set<string>
): MarketplaceSuggestions["categories"] => {
    const next = Object.fromEntries(
        Object.entries(MARKETPLACE_CATEGORY_PRESETS).map(([category, roles]) => [
            category,
            Object.fromEntries(roles.map((role) => [role, ""])),
        ])
    ) as MarketplaceSuggestions["categories"];
    if (!value || typeof value !== "object") {
        return next;
    }

    for (const [category, roles] of Object.entries(MARKETPLACE_CATEGORY_PRESETS)) {
        const sourceCategory = (value as Record<string, unknown>)[category];
        if (!sourceCategory || typeof sourceCategory !== "object") continue;
        for (const role of roles) {
            const candidate = sanitizeId(
                (sourceCategory as Record<string, unknown>)[role],
                validChannelIds
            );
            if (candidate) {
                next[category]![role] = candidate;
            }
        }
    }

    return next;
};

const mergeSuggestions = (
    heuristic: StaffSetupAutofillSuggestions,
    aiPayload: Record<string, unknown> | null,
    roleNameById: Map<string, string>,
    validRoleIds: Set<string>,
    validChannelIds: Set<string>
): StaffSetupAutofillSuggestions => {
    if (!aiPayload) {
        return heuristic;
    }

    const roles = (aiPayload.roles ?? {}) as Record<string, unknown>;
    const verification = (aiPayload.verification ?? {}) as Record<string, unknown>;
    const channels = (aiPayload.channels ?? {}) as Record<string, unknown>;
    const skillRoles = (aiPayload.skillRoles ?? {}) as Record<string, unknown>;
    const staffDepartments = (aiPayload.staffDepartments ?? {}) as Record<
        string,
        unknown
    >;
    const staffServers = (aiPayload.staffServers ?? {}) as Record<string, unknown>;
    const staffServerDepartments =
        staffServers.departmentServers &&
        typeof staffServers.departmentServers === "object"
            ? (staffServers.departmentServers as Record<string, unknown>)
            : {};
    const directory = (aiPayload.channelDirectory ?? {}) as Record<string, unknown>;
    const marketplace = (aiPayload.marketplace ?? {}) as Record<string, unknown>;
    const aiSkillReviewerRoleIds = Array.isArray(aiPayload.skillReviewerRoleIds)
        ? aiPayload.skillReviewerRoleIds
        : [];

    return {
        ...heuristic,
        usedAi: true,
        source: "hybrid",
        skillReviewerRoleIds: Array.from(
            new Set([
                ...aiSkillReviewerRoleIds
                    .map((value) => sanitizeId(value, validRoleIds))
                    .filter((value): value is string => Boolean(value)),
                ...heuristic.skillReviewerRoleIds,
            ])
        ),
        roles: {
            staffRoleId:
                sanitizeId(roles.staffRoleId, validRoleIds) ??
                heuristic.roles.staffRoleId,
            vinDevsStaffRoleId:
                sanitizeId(roles.vinDevsStaffRoleId, validRoleIds) ??
                heuristic.roles.vinDevsStaffRoleId,
            managementRoleId:
                sanitizeId(roles.managementRoleId, validRoleIds) ??
                heuristic.roles.managementRoleId,
            middlemanRoleId:
                sanitizeId(roles.middlemanRoleId, validRoleIds) ??
                heuristic.roles.middlemanRoleId,
        },
        verification: {
            verifiedRoleId: resolveVerifiedRoleSuggestion(
                sanitizeId(verification.verifiedRoleId, validRoleIds),
                heuristic.verification.verifiedRoleId,
                roleNameById
            ),
            unverifiedRoleId:
                sanitizeId(verification.unverifiedRoleId, validRoleIds) ??
                heuristic.verification.unverifiedRoleId,
            verifiedSeparatorRoleId:
                sanitizeId(verification.verifiedSeparatorRoleId, validRoleIds) ??
                heuristic.verification.verifiedSeparatorRoleId,
            unverifiedSeparatorRoleId:
                sanitizeId(
                    verification.unverifiedSeparatorRoleId,
                    validRoleIds
                ) ?? heuristic.verification.unverifiedSeparatorRoleId,
            handpickedRoleId:
                sanitizeId(verification.handpickedRoleId, validRoleIds) ??
                heuristic.verification.handpickedRoleId,
        },
        channels: {
            staffChannelId:
                sanitizeId(channels.staffChannelId, validChannelIds) ??
                heuristic.channels.staffChannelId,
            scamLogChannelId:
                sanitizeId(channels.scamLogChannelId, validChannelIds) ??
                heuristic.channels.scamLogChannelId,
        },
        skillRoles: Object.fromEntries(
            Object.keys(heuristic.skillRoles).map((key) => [
                key,
                sanitizeId(skillRoles[key], validRoleIds) ??
                    heuristic.skillRoles[key] ??
                    "",
            ])
        ),
        staffDepartments: Object.fromEntries(
            STAFF_DEPARTMENT_DEFINITIONS.map((department) => [
                department.key,
                Object.fromEntries(
                    STAFF_RANK_DEFINITIONS.map((rank) => [
                        rank.key,
                        sanitizeId(
                            (staffDepartments[department.key] as Record<string, unknown> | undefined)?.[
                                rank.key
                            ],
                            validRoleIds
                        ) ??
                            heuristic.staffDepartments[department.key]?.[rank.key] ??
                            "",
                    ]).filter(([, value]) => Boolean(value))
                ),
            ]).filter(([, value]) => Object.keys(value).length > 0)
        ) as Partial<
            Record<StaffDepartmentKey, Partial<Record<StaffRankKey, string>>>
        >,
        staffServers: {
            allStaffServerId:
                typeof staffServers.allStaffServerId === "string"
                    ? staffServers.allStaffServerId.trim() || null
                    : heuristic.staffServers.allStaffServerId,
            allStaffLogChannelId:
                sanitizeId(staffServers.allStaffLogChannelId, validChannelIds) ??
                heuristic.staffServers.allStaffLogChannelId,
            departmentServers: Object.fromEntries(
                STAFF_DEPARTMENT_DEFINITIONS.map((department) => {
                    const raw =
                        staffServerDepartments[department.key] &&
                        typeof staffServerDepartments[department.key] === "object"
                            ? (staffServerDepartments[department.key] as Record<
                                  string,
                                  unknown
                              >)
                            : {};
                    const serverId =
                        typeof raw.serverId === "string"
                            ? raw.serverId.trim() || null
                            : heuristic.staffServers.departmentServers?.[
                                  department.key
                              ]?.serverId ?? null;
                    const logChannelId =
                        sanitizeId(raw.logChannelId, validChannelIds) ??
                        heuristic.staffServers.departmentServers?.[department.key]
                            ?.logChannelId ??
                        null;
                    return [
                        department.key,
                        {
                            serverId,
                            logChannelId,
                        },
                    ];
                }).filter(([, value]) => {
                    const entry = value as {
                        serverId?: string | null;
                        logChannelId?: string | null;
                    };
                    return Boolean(entry.serverId || entry.logChannelId);
                })
            ) as StaffSetupAutofillSuggestions["staffServers"]["departmentServers"],
        },
        channelDirectory: {
            ...heuristic.channelDirectory,
            ...Object.fromEntries(
                Object.keys(CHANNEL_DIRECTORY_PATTERNS)
                    .map((key) => [
                        key,
                        sanitizeId(directory[key], validChannelIds) ??
                            heuristic.channelDirectory[
                                key as keyof GuildChannelDirectory
                            ] ??
                            null,
                    ])
                    .filter(([, value]) => Boolean(value))
            ),
        },
        marketplace: {
            reviewChannelId:
                sanitizeId(marketplace.reviewChannelId, validChannelIds) ??
                heuristic.marketplace.reviewChannelId,
            loggingChannelId:
                sanitizeId(marketplace.loggingChannelId, validChannelIds) ??
                heuristic.marketplace.loggingChannelId,
            assetsChannelId:
                sanitizeId(marketplace.assetsChannelId, validChannelIds) ??
                heuristic.marketplace.assetsChannelId,
            categories: Object.fromEntries(
                Object.entries(MARKETPLACE_CATEGORY_PRESETS).map(
                    ([category, rolesForCategory]) => [
                        category,
                        Object.fromEntries(
                            rolesForCategory.map((role) => {
                                const aiValue = sanitizeCategorySuggestions(
                                    marketplace.categories,
                                    validChannelIds
                                )[category]?.[role];
                                return [
                                    role,
                                    aiValue ||
                                        heuristic.marketplace.categories[category]?.[
                                            role
                                        ] ||
                                        "",
                                ];
                            })
                        ),
                    ]
                )
            ),
        },
    };
};

export const buildStaffSetupAutofillSuggestions = async (
    guildId: string
): Promise<StaffSetupAutofillSuggestions> => {
    const guild =
        container.client.guilds.cache.get(guildId) ??
        (await container.client.guilds.fetch(guildId));
    const [channelCollection, roleCollection] = await Promise.all([
        guild.channels.fetch(),
        guild.roles.fetch(),
    ]);

    const channels: GuildChannelOption[] = Array.from(channelCollection.values()).reduce(
        (accumulator, channel) => {
            if (!channel) return accumulator;
            if (channel.type === ChannelType.GuildText) {
                accumulator.push({
                    id: channel.id,
                    name: channel.name,
                    parentName: (channel as any).parent?.name ?? null,
                    type: "text",
                });
                return accumulator;
            }
            if (channel.type === ChannelType.GuildVoice) {
                accumulator.push({
                    id: channel.id,
                    name: channel.name,
                    parentName: (channel as any).parent?.name ?? null,
                    type: "voice",
                });
                return accumulator;
            }
            if (channel.type === ChannelType.GuildCategory) {
                accumulator.push({
                    id: channel.id,
                    name: channel.name,
                    parentName: null,
                    type: "category",
                });
            }
            return accumulator;
        },
        [] as GuildChannelOption[]
    )
        .sort((left, right) => left.name.localeCompare(right.name));

    const roles = Array.from(roleCollection.values())
        .filter((role): role is NonNullable<typeof role> => Boolean(role))
        .filter((role) => !role.managed)
        .map((role) => ({
            id: role.id,
            name: role.name,
        }))
        .sort((left, right) => left.name.localeCompare(right.name));

    const skillDefinitions = listSkillRolesByGuild(guildId).map((role) => ({
        key: role.key,
        label: role.label,
    }));
    const heuristic = buildHeuristicSuggestions(roles, channels, skillDefinitions);
    const roleNameById = new Map(roles.map((role) => [role.id, role.name]));
    const validRoleIds = new Set(roles.map((role) => role.id));
    const validChannelIds = new Set(channels.map((channel) => channel.id));
    const aiPayload = await callGeminiJson(
        buildAiPrompt(channels, roles, skillDefinitions),
        `staff-setup:${guildId}`
    ).catch(() => null);

    return mergeSuggestions(
        heuristic,
        aiPayload,
        roleNameById,
        validRoleIds,
        validChannelIds
    );
};
