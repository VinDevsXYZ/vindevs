// The /staff/setup form: every per-guild staff configuration write — staff
// servers and log channels, department role mappings, reviewer roles, skill
// role config.
//
// Ported from the POST half of src/routes/staff/setup.ts in Phase 2 of
// docs/frontend-rebuild-plan.md. This is the single largest write in the page
// layer and it has exactly three outcomes: two refusals and one redirect back
// to the form, which is why the body below reads as one long pass over the
// submitted guilds rather than a branch per action.

import {
    getAllGuilds,
    type GuildChannelDirectory,
    updateGuildChannelDirectory,
    canManageVinDevsStaff,
    setGuildClassHostingConfig,
    setGuildPremiumVoiceConfig,
    setGuildVerificationConfig,
    setGuildStaffDepartmentConfig,
} from "@/services/GuildService";
import { setGuildMarketplaceSettings } from "@services/MarketplaceService/config";
import {
    getAutomodConfig,
    saveAutomodConfig,
} from "@/services/AutomodService/config";
import {
    AUTOMOD_CATEGORIES,
    type AutomodCategory,
    type CategorySettings,
} from "@/services/AutomodService/types";
import { Prisma } from "@utils/prisma";
import { STAFF_DEPARTMENT_DEFINITIONS } from "@/services/StaffService/definitions";
import { hasDepartment } from "@/services/StaffService/permissions";
import { resolveSessionStaffContext } from "@/services/StaffService/sessionContext";
import { normalizeRoleCategories } from "@/services/RoleCategoryService";
import {
    AUTOMOD_INVITE_VALUES,
    AUTOMOD_LINK_MODE_VALUES,
    AUTOMOD_LOCKED_CATEGORIES,
    AUTOMOD_MODE_VALUES,
    CHANNEL_FIELD_DEFINITIONS,
} from "@/utils/staffSetupOptions";
import { logError } from "@/utils/logger";
import { done, reject, type Action } from "../_types";

export const saveStaffSetup: Action = async (ctx) => {
    const isSuperuser = canManageVinDevsStaff(ctx.session.user.id);
    const staffContext = await resolveSessionStaffContext(ctx.session);
    const resolvedStaffGuilds = staffContext.staffGuilds;
    const access = staffContext.staffAccess;
    const hasAdminAccess = access
        ? hasDepartment(access, "administration")
        : false;
    const accessibleGuildIds = new Set(resolvedStaffGuilds.map((guild) => guild.id));
    const ownerGuildIds = new Set(
        ctx.session.guilds
            ?.filter((guild: { owner?: boolean }) => guild.owner)
            .map((guild: { id: string }) => guild.id) ?? []
    );
    const activeGuildId =
        typeof ctx.body._activeGuildId === "string" &&
        ctx.body._activeGuildId.trim().length
            ? ctx.body._activeGuildId.trim()
            : "";

    // Server owners get in without a staff department: setting a server up is
    // how it becomes a staff server in the first place.
    if (!isSuperuser && !hasAdminAccess && ownerGuildIds.size === 0) {
        return reject(403, "VinDevs staff access required.");
    }

    const submittedGuilds = ctx.body.guilds ?? {};

    const toOptionalString = (value: unknown) => {
        if (typeof value !== "string") return null;
        const trimmed = value.trim();
        return trimmed.length ? trimmed : null;
    };

    const parseReviewerRoles = (value: unknown): string[] => {
        if (Array.isArray(value)) {
            return value
                .map((entry) =>
                    typeof entry === "string" ? entry.trim() : ""
                )
                .filter((entry) => entry.length > 0);
        }

        if (typeof value === "string") {
            return value
                .split(/[,\\s]+/)
                .map((entry) => entry.trim())
                .filter((entry) => entry.length > 0);
        }

        return [];
    };

    const parseStaffServerConfig = (
        staffServersInput?: unknown
    ): {
        departments: Partial<
            Record<string, Partial<Record<string, string[]>>>
        >;
        staffServers?: {
            allStaffServerId?: string;
            allStaffLogChannelId?: string;
            departmentServers?: Partial<
                Record<string, { serverId?: string; logChannelId?: string }>
            >;
        };
    } => {
        const rawStaffServers =
            staffServersInput && typeof staffServersInput === "object"
                ? (staffServersInput as Record<string, unknown>)
                : {};
        const rawDepartmentServers =
            rawStaffServers.departmentServers &&
            typeof rawStaffServers.departmentServers === "object"
                ? (rawStaffServers.departmentServers as Record<string, unknown>)
                : {};
        const departmentServers: Record<
            string,
            { serverId?: string; logChannelId?: string }
        > = {};

        for (const department of STAFF_DEPARTMENT_DEFINITIONS) {
            const rawServer = rawDepartmentServers[department.key];
            if (!rawServer || typeof rawServer !== "object") continue;
            const serverId = toOptionalString(
                (rawServer as Record<string, unknown>).serverId
            );
            const logChannelId = toOptionalString(
                (rawServer as Record<string, unknown>).logChannelId
            );
            if (serverId || logChannelId) {
                departmentServers[department.key] = {
                    ...(serverId ? { serverId } : {}),
                    ...(logChannelId ? { logChannelId } : {}),
                };
            }
        }

        const allStaffServerId = toOptionalString(
            rawStaffServers.allStaffServerId
        );
        const allStaffLogChannelId = toOptionalString(
            rawStaffServers.allStaffLogChannelId
        );

        return {
            departments: {},
            staffServers: {
                ...(allStaffServerId ? { allStaffServerId } : {}),
                ...(allStaffLogChannelId ? { allStaffLogChannelId } : {}),
                departmentServers,
            },
        };
    };

    const parseOptionalNumber = (value: unknown) => {
        if (typeof value === "number" && Number.isFinite(value)) return value;
        if (typeof value === "string" && value.trim().length) {
            const parsed = Number(value);
            return Number.isFinite(parsed) ? parsed : null;
        }
        return null;
    };

    const parseCheckbox = (value: unknown) => {
        if (typeof value === "boolean") return value;
        if (typeof value === "string") {
            const normalized = value.trim().toLowerCase();
            return (
                normalized === "true" ||
                normalized === "on" ||
                normalized === "1" ||
                normalized === "yes"
            );
        }
        return false;
    };

    /** Comma/space separated snowflakes, deduped. The GuildService normalizer
     *  still caps the list length and per-id length after this. */
    const parseIdList = (value: unknown): string[] => {
        const entries = Array.isArray(value)
            ? value
            : typeof value === "string"
              ? value.split(/[\s,]+/)
              : [];
        return Array.from(
            new Set(
                entries
                    .map((entry) => String(entry ?? "").trim())
                    .filter((entry) => entry.length > 0)
            )
        );
    };

    /** Form numbers are clamped here as well as in the normalizer: this keeps
     *  the bound next to the input that advertises it, so a hand-posted 10^9
     *  budget cannot ride in on a field the UI shows as 0-10000. */
    const clampSubmittedNumber = (
        value: unknown,
        min: number,
        max: number,
        fallback: number
    ) => {
        const parsed = parseOptionalNumber(value);
        if (parsed === null) return fallback;
        return Math.min(max, Math.max(min, Math.round(parsed)));
    };

    const guildEntries = Object.entries(submittedGuilds) as Array<
        [
            string,
            {
                reviewChannelId?: string;
                loggingChannelId?: string;
                assetsChannelId?: string;
                categories?: Record<string, Record<string, string>>;
                channels?: Partial<GuildChannelDirectory>;
                skillRoles?: Record<string, string>;
                staffRoleId?: string;
                middlemanRoleId?: string;
                classHostRoleId?: string;
                vinDevsStaffRoleId?: string;
                verifiedRoleId?: string;
                unverifiedRoleId?: string;
                verifiedSeparatorRoleId?: string;
                unverifiedSeparatorRoleId?: string;
                separatorRoleIds?: string | string[];
                roleCategories?: unknown;
                handpickedRoleId?: string;
                autoAssignUnverified?: string | boolean;
                staffChannelId?: string;
                scamLogChannelId?: string;
                name?: string;
                slug?: string;
                managementRoleId?: string;
                skillReviewerRoleIds?: string | string[];
                staffServers?: {
                    allStaffServerId?: string;
                    allStaffLogChannelId?: string;
                    departmentServers?: Record<
                        string,
                        { serverId?: string; logChannelId?: string }
                    >;
                };
                premiumVoice?: {
                    enabled?: string | boolean;
                    categoryId?: string;
                    archiveCategoryId?: string;
                    createChannelId?: string;
                    bitrate?: string | number;
                };
                classHosting?: {
                    enabled?: string | boolean;
                    botAutoJoin?: string | boolean;
                    checkStream?: string | boolean;
                    checkAudio?: string | boolean;
                    showStreamOnWebsite?: string | boolean;
                    showAttendees?: string | boolean;
                    collectRatings?: string | boolean;
                    autoLogOnEnd?: string | boolean;
                    streamPreviewUrl?: string;
                    logChannelId?: string;
                };
                automod?: {
                    mode?: string;
                    categories?: Record<string, { enabled?: string | boolean }>;
                    exemptRoleIds?: string | string[];
                    exemptChannelIds?: string | string[];
                    commerceChannelIds?: string | string[];
                    reportChannelIds?: string | string[];
                    linkPolicy?: {
                        mode?: string;
                        allowRoleIds?: string | string[];
                        minAccountAgeDays?: string | number;
                        minGuildTenureHours?: string | number;
                        allowInvites?: string;
                    };
                    notify?: {
                        dmUser?: string | boolean;
                        quoteContentInDm?: string | boolean;
                    };
                    ai?: {
                        textEnabled?: string | boolean;
                        hourlyTextBudget?: string | number;
                        hourlyVisionBudget?: string | number;
                    };
                };
            }
        ]
    >;

    const registeredGuilds = await getAllGuilds();
    const registeredGuildIds = new Set(registeredGuilds.map((guild) => guild.id));

    for (const [guildId, config] of guildEntries) {
        if (
            !isSuperuser &&
            !hasAdminAccess &&
            !accessibleGuildIds.has(guildId) &&
            !ownerGuildIds.has(guildId)
        ) {
            console.warn(
                "Skipping guild configuration without access:",
                guildId,
                "for",
                ctx.session.user.id
            );
            continue;
        }

        if (!registeredGuildIds.has(guildId)) {
            console.warn(
                "Skipping unregistered guild configuration attempt:",
                guildId,
                "for",
                ctx.session.user.id
            );
            continue;
        }

        const desiredName = toOptionalString(config.name) ?? guildId;
        const desiredSlug = toOptionalString(config.slug) ?? undefined;
        const staffRoleId = toOptionalString(config.staffRoleId);
        const middlemanRoleId = toOptionalString(config.middlemanRoleId);
        const classHostRoleId = toOptionalString(config.classHostRoleId);
        const vinDevsStaffRoleId = toOptionalString(config.vinDevsStaffRoleId);
        const managementRoleId = toOptionalString(config.managementRoleId);
        const verifiedRoleId = toOptionalString(config.verifiedRoleId);
        const unverifiedRoleId = toOptionalString(config.unverifiedRoleId);
        const verifiedSeparatorRoleId = toOptionalString(config.verifiedSeparatorRoleId);
        const unverifiedSeparatorRoleId = toOptionalString(config.unverifiedSeparatorRoleId);
        const separatorRoleIds = Array.from(
            new Set(
                (Array.isArray(config.separatorRoleIds)
                    ? config.separatorRoleIds
                    : typeof config.separatorRoleIds === "string"
                    ? config.separatorRoleIds.split(",")
                    : []
                )
                    .map((roleId) => String(roleId ?? "").trim())
                    .filter((roleId) => roleId.length > 0)
            )
        );
        const roleCategories = normalizeRoleCategories(config.roleCategories);
        const handpickedRoleId = toOptionalString(config.handpickedRoleId);
        const rawAutoAssign = config.autoAssignUnverified;
        const autoAssignUnverified =
            typeof rawAutoAssign === "boolean"
                ? rawAutoAssign
                : typeof rawAutoAssign === "string"
                ? rawAutoAssign.toLowerCase() === "true"
                : undefined;
        const staffChannelId = toOptionalString(config.staffChannelId);
        const scamLogChannelId = toOptionalString(config.scamLogChannelId);
        const skillReviewerRoleIds = parseReviewerRoles(
            config.skillReviewerRoleIds
        );
        const generalUpdate: Record<string, unknown> = {
            staffRoleId,
            middlemanRoleId,
            classHostRoleId,
            vinDevsStaffRoleId,
            managementRoleId,
            staffChannelId,
            scamLogChannelId,
            skillReviewerRoleIds,
        };

        let guildName = desiredName;
        try {
            guildName = desiredName;
            generalUpdate.name = desiredName;
            generalUpdate.slug = desiredSlug;
            await Prisma.guild.update({
                where: { id: guildId },
                data: generalUpdate,
            });
        } catch (error) {
            logError("Failed to update guild metadata:", error);
        }

        const categories = config.categories ?? {};
        const reviewChannelId = toOptionalString(config.reviewChannelId) ?? undefined;
        const loggingChannelId = toOptionalString(config.loggingChannelId) ?? undefined;
        const assetsChannelId = toOptionalString(config.assetsChannelId) ?? undefined;
        await setGuildMarketplaceSettings(guildId, {
            reviewChannelId,
            loggingChannelId,
            assetsChannelId,
            categories,
        });

        await setGuildVerificationConfig(guildId, {
            verifiedRoleId: verifiedRoleId ?? undefined,
            unverifiedRoleId: unverifiedRoleId ?? undefined,
            verifiedSeparatorRoleId: verifiedSeparatorRoleId ?? undefined,
            unverifiedSeparatorRoleId: unverifiedSeparatorRoleId ?? undefined,
            separatorRoleIds: separatorRoleIds.length ? separatorRoleIds : undefined,
            roleCategories,
            handpickedRoleId: handpickedRoleId ?? undefined,
            autoAssignUnverified:
                autoAssignUnverified !== undefined
                    ? autoAssignUnverified
                    : undefined,
        });

        // Staff-server mapping moved to /staff/server; the setup form no longer
        // submits staffServers fields. Only write when a client still sends
        // them so absent input preserves the stored config instead of wiping it.
        if (config.staffServers !== undefined) {
            await setGuildStaffDepartmentConfig(
                guildId,
                parseStaffServerConfig(config.staffServers)
            );
        }

        const premiumVoiceInput = config.premiumVoice ?? {};
        const premiumVoiceEnabled = parseCheckbox(premiumVoiceInput.enabled);
        const premiumVoiceCategoryId = toOptionalString(
            premiumVoiceInput.categoryId
        );
        const premiumVoiceArchiveCategoryId = toOptionalString(
            premiumVoiceInput.archiveCategoryId
        );
        const premiumVoiceCreateChannelId = toOptionalString(
            premiumVoiceInput.createChannelId
        );
        const bitrateKbps = parseOptionalNumber(premiumVoiceInput.bitrate);
        const premiumVoiceBitrate =
            bitrateKbps && bitrateKbps > 0
                ? Math.round(bitrateKbps * 1000)
                : null;

        await setGuildPremiumVoiceConfig(guildId, {
            enabled: premiumVoiceEnabled,
            categoryId: premiumVoiceCategoryId ?? undefined,
            archiveCategoryId: premiumVoiceArchiveCategoryId ?? undefined,
            createChannelId: premiumVoiceCreateChannelId ?? undefined,
            bitrate: premiumVoiceBitrate ?? undefined,
        });

        const classHostingInput = config.classHosting ?? {};
        await setGuildClassHostingConfig(guildId, {
            enabled: parseCheckbox(classHostingInput.enabled),
            botAutoJoin: parseCheckbox(classHostingInput.botAutoJoin),
            checkStream: parseCheckbox(classHostingInput.checkStream),
            checkAudio: parseCheckbox(classHostingInput.checkAudio),
            showStreamOnWebsite: parseCheckbox(
                classHostingInput.showStreamOnWebsite
            ),
            showAttendees: parseCheckbox(classHostingInput.showAttendees),
            collectRatings: parseCheckbox(classHostingInput.collectRatings),
            autoLogOnEnd: parseCheckbox(classHostingInput.autoLogOnEnd),
            streamPreviewUrl:
                toOptionalString(classHostingInput.streamPreviewUrl) ?? undefined,
            logChannelId:
                toOptionalString(classHostingInput.logChannelId) ?? undefined,
        });

        // Only write when the client actually submitted the automod block.
        // Every checkbox here reads as `false` when absent, so a partial POST
        // (an integration sending just a name, say) would otherwise silently
        // disable categories and member notifications.
        if (config.automod !== undefined) {
            const automodInput = config.automod;
            const currentAutomod = await getAutomodConfig(guildId);

            // An unrecognised mode falls back to what is stored rather than to
            // a default: a malformed field must never move a guild between
            // shadow and enforce in either direction.
            const automodMode =
                typeof automodInput.mode === "string" &&
                AUTOMOD_MODE_VALUES.has(automodInput.mode)
                    ? (automodInput.mode as typeof currentAutomod.mode)
                    : currentAutomod.mode;

            const submittedCategories = automodInput.categories ?? {};
            const automodCategories = {} as Record<
                AutomodCategory,
                CategorySettings
            >;
            // Iterating the known category list is what drops anything the form
            // invented; thresholds and ladders are carried over untouched since
            // this page does not edit them.
            for (const category of AUTOMOD_CATEGORIES) {
                const current = currentAutomod.categories[category];
                automodCategories[category] = {
                    ...current,
                    enabled: AUTOMOD_LOCKED_CATEGORIES.has(category)
                        ? true
                        : parseCheckbox(submittedCategories[category]?.enabled),
                };
            }

            const linkPolicyInput = automodInput.linkPolicy ?? {};
            const aiInput = automodInput.ai ?? {};
            const notifyInput = automodInput.notify ?? {};

            await saveAutomodConfig(
                guildId,
                {
                    mode: automodMode,
                    categories: automodCategories,
                    exemptRoleIds: parseIdList(automodInput.exemptRoleIds),
                    exemptChannelIds: parseIdList(
                        automodInput.exemptChannelIds
                    ),
                    commerceChannelIds: parseIdList(
                        automodInput.commerceChannelIds
                    ),
                    reportChannelIds: parseIdList(
                        automodInput.reportChannelIds
                    ),
                    linkPolicy: {
                        mode:
                            typeof linkPolicyInput.mode === "string" &&
                            AUTOMOD_LINK_MODE_VALUES.has(linkPolicyInput.mode)
                                ? (linkPolicyInput.mode as typeof currentAutomod.linkPolicy.mode)
                                : currentAutomod.linkPolicy.mode,
                        allowRoleIds: parseIdList(linkPolicyInput.allowRoleIds),
                        minAccountAgeDays: clampSubmittedNumber(
                            linkPolicyInput.minAccountAgeDays,
                            0,
                            365,
                            currentAutomod.linkPolicy.minAccountAgeDays
                        ),
                        minGuildTenureHours: clampSubmittedNumber(
                            linkPolicyInput.minGuildTenureHours,
                            0,
                            24 * 365,
                            currentAutomod.linkPolicy.minGuildTenureHours
                        ),
                        allowInvites:
                            typeof linkPolicyInput.allowInvites === "string" &&
                            AUTOMOD_INVITE_VALUES.has(
                                linkPolicyInput.allowInvites
                            )
                                ? (linkPolicyInput.allowInvites as typeof currentAutomod.linkPolicy.allowInvites)
                                : currentAutomod.linkPolicy.allowInvites,
                    },
                    ai: {
                        textEnabled: parseCheckbox(aiInput.textEnabled),
                        // The vision control is inert until the vision layer
                        // ships, so the stored value is preserved instead of
                        // being cleared by the absent field.
                        visionEnabled: currentAutomod.ai.visionEnabled,
                        hourlyTextBudget: clampSubmittedNumber(
                            aiInput.hourlyTextBudget,
                            0,
                            10_000,
                            currentAutomod.ai.hourlyTextBudget
                        ),
                        hourlyVisionBudget: clampSubmittedNumber(
                            aiInput.hourlyVisionBudget,
                            0,
                            2_000,
                            currentAutomod.ai.hourlyVisionBudget
                        ),
                    },
                    notify: {
                        dmUser: parseCheckbox(notifyInput.dmUser),
                        quoteContentInDm: parseCheckbox(
                            notifyInput.quoteContentInDm
                        ),
                        // Not editable from this page, the tuning dashboard
                        // owns the review destination.
                        reviewChannelId: currentAutomod.notify.reviewChannelId,
                    },
                },
                ctx.session.user.id
            );
        }

        const rawChannels = config.channels ?? {};
        const channelUpdates: Partial<GuildChannelDirectory> = {};

        for (const field of CHANNEL_FIELD_DEFINITIONS) {
            const rawValue = (rawChannels as Record<string, unknown>)[
                field.key
            ];
            const normalized = toOptionalString(rawValue);
            channelUpdates[field.key] = normalized ?? undefined;
        }

        await updateGuildChannelDirectory(guildId, channelUpdates);

        if (config.skillRoles) {
            const filtered = Object.entries(config.skillRoles).reduce(
                (acc, [key, value]) => {
                    if (typeof value === "string" && value.trim().length) {
                        acc[key] = value.trim();
                    }
                    return acc;
                },
                {} as Record<string, string>
            );

            try {
                await Prisma.guild.update({
                    where: { id: guildId },
                    data: {
                        skillRoleConfig: filtered,
                        name: guildName,
                    },
                });
            } catch (error) {
                logError("Failed to update skill role config", error);
            }
        }
    }

    const redirectParams = new URLSearchParams({ success: "1" });
    if (activeGuildId) {
        redirectParams.set("guild", activeGuildId);
    }

    return done(`/staff/setup?${redirectParams.toString()}`, {
        guildId: activeGuildId || null,
    });
};
