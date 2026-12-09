// View model for /staff/setup — the per-guild Discord configuration workspace.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THREE ANSWERS, TWO STATUSES. The page has always replied in three ways and
// only one of them is a refusal, so the shapes are not interchangeable: the
// "still syncing" screen is a 200 and travels as a view state, while the staff
// gate is a 403 and travels as an error the surface renders in this page's own
// refusal chrome.
//
// ONE GUILD'S WIRING, NOT EVERY GUILD'S. The page builds a single panel, for
// the guild named by ?guild= or the first accessible one. The model carries the
// same single guild: `guilds` is a rail of ids and names, and only
// `activeGuild` holds role ids, channel ids, automod exemptions and API key
// prefixes. A model that carried all of them would hand a JSON caller the whole
// network's Discord wiring in one response, which the HTML page never did.
//
// EVERY OPTION LIST AND LABEL TRAVELS. The selects, hints, keyword presets and
// marketplace routes are built from service constants (SKILL_ROLES,
// MARKETPLACE_CATEGORY_PRESETS, CHANNEL_FIELD_DEFINITIONS, the automod category
// table). A rebuilt surface may not import those, so they are projected here
// rather than left for the template to look up.

import {
    getAllGuilds,
    canManageVinDevsStaff,
    initializeServerDirectory,
} from "@/services/GuildService";
import { MARKETPLACE_CATEGORY_PRESETS } from "@services/MarketplaceService/config";
import { getAutomodConfig } from "@/services/AutomodService/config";
import {
    AUTOMOD_CATEGORIES,
    AUTOMOD_CATEGORY_LABELS,
} from "@/services/AutomodService/types";
import { listSkillRolesByGuild } from "@/services/SkillRoleService";
import { hasDepartment } from "@/services/StaffService/permissions";
import {
    resolveSessionStaffContext,
    warmSessionStaffContext,
} from "@/services/StaffService/sessionContext";
import { listExternalIntegrationsForGuild } from "@/services/ExternalBotIntegrationService";
import {
    AUTOMOD_INVITE_OPTIONS,
    AUTOMOD_LINK_MODE_OPTIONS,
    AUTOMOD_LOCKED_CATEGORIES,
    AUTOMOD_MODE_OPTIONS,
    CHANNEL_FIELD_DEFINITIONS,
    CHANNEL_KEYWORD_PRESETS,
    FIELD_CHANNEL_CREATE_NAMES,
} from "@/utils/staffSetupOptions";
import type {
    StaffSetupChoice,
    StaffSetupGuildView,
    StaffSetupSelectOption,
    StaffSetupViewData,
} from "@contracts/staff-setup";
import { queryString } from "../_context";
import type { ViewContext, ViewResult, ViewShell } from "../_types";

type CachedGuild = Awaited<ReturnType<typeof getAllGuilds>>[number];

type GuildMetadata = {
    channels: StaffSetupSelectOption[];
    forumChannels: StaffSetupSelectOption[];
    voiceChannels: StaffSetupSelectOption[];
    categories: StaffSetupSelectOption[];
    roles: StaffSetupSelectOption[];
};

const emptyMetadata = (): GuildMetadata => ({
    channels: [],
    forumChannels: [],
    voiceChannels: [],
    categories: [],
    roles: [],
});

const isTruthyEnv = (value: string | undefined) =>
    /^(1|true|yes|on)$/i.test(value ?? "");

const isLocalDiscordDisabled = () =>
    process.env.NODE_ENV === "development" &&
    isTruthyEnv(process.env.STARTUP_DISABLE_DISCORD_BOOT);

/**
 * The channel and role pickers, read off the live Discord client. Degrades to
 * empty lists rather than failing the page: a setup form with no options is
 * still a form that shows what is currently stored.
 */
const fetchGuildMetadata = async (guildId: string): Promise<GuildMetadata> => {
    try {
        if (isLocalDiscordDisabled()) {
            return emptyMetadata();
        }
        const [{ container }, { ChannelType }] = await Promise.all([
            import("@sapphire/framework"),
            import("discord.js"),
        ]);
        const guild =
            container.client.guilds.cache.get(guildId) ??
            (await container.client.guilds.fetch(guildId));
        if (!guild) {
            return emptyMetadata();
        }

        const channels = await guild.channels.fetch();
        const filteredChannels: StaffSetupSelectOption[] = [];
        const filteredForumChannels: StaffSetupSelectOption[] = [];
        const filteredVoiceChannels: StaffSetupSelectOption[] = [];
        const filteredCategories: StaffSetupSelectOption[] = [];

        channels.forEach((channel) => {
            if (!channel) return;
            if (channel.type === ChannelType.GuildText) {
                filteredChannels.push({
                    id: channel.id,
                    name: `#${channel.name}`,
                });
            }
            if (channel.type === ChannelType.GuildForum) {
                filteredForumChannels.push({
                    id: channel.id,
                    name: `Forum: ${channel.name}`,
                });
            }
            if (channel.type === ChannelType.GuildVoice) {
                filteredVoiceChannels.push({
                    id: channel.id,
                    name: `Voice: ${channel.name}`,
                });
            }
            if (channel.type === ChannelType.GuildCategory) {
                filteredCategories.push({
                    id: channel.id,
                    name: channel.name,
                });
            }
        });

        const roles = await guild.roles.fetch();
        const filteredRoles: StaffSetupSelectOption[] = [];
        roles.forEach((role) => {
            if (!role) return;
            if (role.managed) return;
            filteredRoles.push({
                id: role.id,
                name: `@${role.name}`,
            });
        });

        filteredRoles.sort((a, b) => a.name.localeCompare(b.name));
        filteredChannels.sort((a, b) => a.name.localeCompare(b.name));
        filteredForumChannels.sort((a, b) => a.name.localeCompare(b.name));
        filteredVoiceChannels.sort((a, b) => a.name.localeCompare(b.name));
        filteredCategories.sort((a, b) => a.name.localeCompare(b.name));

        return {
            channels: filteredChannels,
            forumChannels: filteredForumChannels,
            voiceChannels: filteredVoiceChannels,
            categories: filteredCategories,
            roles: filteredRoles,
        };
    } catch (error) {
        console.error("Failed to fetch guild channels: ", error);
        return emptyMetadata();
    }
};

const countFilledValues = (values: unknown[]) =>
    values.filter((value) =>
        typeof value === "string" ? value.trim().length > 0 : Boolean(value),
    ).length;

const humanizeToken = (value: string) =>
    value
        .split(/[-_]/)
        .filter(Boolean)
        .map(
            (part) =>
                part.charAt(0).toUpperCase() + part.slice(1).toLowerCase(),
        )
        .join(" ");

/** Fixed option tuples, as the surface wants them: value plus label. */
const choices = (options: Array<[string, string]>): StaffSetupChoice[] =>
    options.map(([value, label]) => ({ value, label }));

/** `string | undefined` from the stored config, `null` across JSON. */
const selected = (value: string | null | undefined) => value ?? null;

const buildGuildView = async (
    guild: CachedGuild,
    metadata: GuildMetadata,
    canRemove: boolean,
): Promise<StaffSetupGuildView> => {
    const currentConfig = guild.marketplaceConfig;
    const externalIntegrations = await listExternalIntegrationsForGuild(
        guild.id,
    ).catch(() => []);
    // Read through the automod service rather than `guild.automodConfig`: a
    // guild hydrated from the persistent cache by an older build can carry an
    // undefined column, and this accessor always re-normalizes (and never
    // throws, it degrades to mode "off").
    const automodConfig = await getAutomodConfig(guild.id);
    const channelDirectory = guild.channelDirectory ?? {};
    const verificationConfig = guild.verificationConfig ?? {};
    const premiumVoiceConfig = guild.premiumVoiceConfig ?? {};
    const classHostingConfig = guild.classHostingConfig ?? {};
    const skillDefinitions = listSkillRolesByGuild(guild.id);
    // Declared on the Guild model but absent from the generated client on an
    // older build, which is why the page reads it through a cast.
    const classHostRoleId = (guild as { classHostRoleId?: string | null })
        .classHostRoleId;

    return {
        id: guild.id,
        name: guild.name ?? "",
        slug: guild.slug ?? "",
        displayName: guild.name ?? guild.id,
        nameForCreate: guild.name?.trim() || "server",
        canRemove,
        options: {
            channels: metadata.channels,
            forumChannels: metadata.forumChannels,
            voiceChannels: metadata.voiceChannels,
            categories: metadata.categories,
            roles: metadata.roles,
        },
        counts: {
            coreRoles: countFilledValues([
                guild.staffRoleId,
                guild.vinDevsStaffRoleId,
                guild.managementRoleId,
                guild.middlemanRoleId,
                classHostRoleId,
            ]),
            verificationRoles: countFilledValues([
                verificationConfig.verifiedRoleId,
                verificationConfig.unverifiedRoleId,
                verificationConfig.verifiedSeparatorRoleId,
                verificationConfig.unverifiedSeparatorRoleId,
                verificationConfig.handpickedRoleId,
                ...(verificationConfig.roleCategories ?? []).flatMap(
                    (category) => [
                        category.separatorRoleId,
                        ...category.onboardingRoleIds,
                    ],
                ),
            ]),
            alertChannels: countFilledValues([
                guild.staffChannelId,
                guild.scamLogChannelId,
            ]),
            marketplaceChannels: countFilledValues([
                currentConfig.reviewChannelId,
                currentConfig.loggingChannelId,
                currentConfig.assetsChannelId,
                ...Object.values(currentConfig.categories ?? {}).flatMap(
                    (roleMap) => Object.values(roleMap ?? {}),
                ),
            ]),
            directory: countFilledValues(
                CHANNEL_FIELD_DEFINITIONS.map(
                    (field) => channelDirectory[field.key],
                ),
            ),
            skillRoles: countFilledValues(
                skillDefinitions.map(
                    (role) => guild.skillRoleConfig?.[role.key],
                ),
            ),
        },
        coreRoles: {
            staffRoleId: selected(guild.staffRoleId),
            vinDevsStaffRoleId: selected(guild.vinDevsStaffRoleId),
            managementRoleId: selected(guild.managementRoleId),
            middlemanRoleId: selected(guild.middlemanRoleId),
            classHostRoleId: selected(classHostRoleId),
        },
        alertChannels: {
            staffChannelId: selected(guild.staffChannelId),
            scamLogChannelId: selected(guild.scamLogChannelId),
        },
        marketplaceCore: {
            reviewChannelId: selected(currentConfig.reviewChannelId),
            loggingChannelId: selected(currentConfig.loggingChannelId),
            assetsChannelId: selected(currentConfig.assetsChannelId),
        },
        createNames: { ...FIELD_CHANNEL_CREATE_NAMES },
        marketplaceRoutes: Object.entries(MARKETPLACE_CATEGORY_PRESETS).map(
            ([categoryKey, roleKeys]) => ({
                categoryKey,
                title: humanizeToken(categoryKey),
                filled: countFilledValues(
                    roleKeys.map(
                        (roleKey) =>
                            currentConfig.categories?.[categoryKey]?.[roleKey],
                    ),
                ),
                total: roleKeys.length,
                roles: roleKeys.map((roleKey) => {
                    const definition = skillDefinitions.find(
                        (item) => item.key === roleKey,
                    );
                    return {
                        roleKey,
                        label: definition?.label ?? humanizeToken(roleKey),
                        hint:
                            definition?.description ??
                            `${humanizeToken(roleKey)} marketplace routing.`,
                        selected: selected(
                            currentConfig.categories?.[categoryKey]?.[roleKey],
                        ),
                    };
                }),
            }),
        ),
        directoryFields: CHANNEL_FIELD_DEFINITIONS.map((field) => ({
            key: field.key,
            label: field.label,
            description: field.description,
            selected: selected(channelDirectory[field.key]),
            keywords: CHANNEL_KEYWORD_PRESETS[field.key] ?? [],
        })),
        skillRoles: skillDefinitions.map((role) => ({
            key: role.key,
            label: role.label,
            description: role.description,
            selected: selected(guild.skillRoleConfig?.[role.key]),
        })),
        skillReviewerRoleIds: guild.skillReviewerRoleIds ?? [],
        verification: {
            verifiedRoleId: selected(verificationConfig.verifiedRoleId),
            unverifiedRoleId: selected(verificationConfig.unverifiedRoleId),
            verifiedSeparatorRoleId: selected(
                verificationConfig.verifiedSeparatorRoleId,
            ),
            unverifiedSeparatorRoleId: selected(
                verificationConfig.unverifiedSeparatorRoleId,
            ),
            handpickedRoleId: selected(verificationConfig.handpickedRoleId),
            separatorRoleIds: verificationConfig.separatorRoleIds ?? [],
            roleCategoriesJson: JSON.stringify(
                verificationConfig.roleCategories ?? [],
                null,
                2,
            ),
            autoAssignUnverified:
                verificationConfig.autoAssignUnverified !== false,
        },
        classHosting: {
            enabled: classHostingConfig.enabled === true,
            botAutoJoin: classHostingConfig.botAutoJoin !== false,
            checkStream: classHostingConfig.checkStream !== false,
            checkAudio: classHostingConfig.checkAudio !== false,
            showStreamOnWebsite:
                classHostingConfig.showStreamOnWebsite !== false,
            showAttendees: classHostingConfig.showAttendees !== false,
            collectRatings: classHostingConfig.collectRatings !== false,
            autoLogOnEnd: classHostingConfig.autoLogOnEnd !== false,
            streamPreviewUrl: classHostingConfig.streamPreviewUrl ?? "",
            logChannelId: classHostingConfig.logChannelId ?? "",
        },
        premiumVoice: {
            enabled: premiumVoiceConfig.enabled === true,
            categoryId: premiumVoiceConfig.categoryId ?? "",
            archiveCategoryId: premiumVoiceConfig.archiveCategoryId ?? "",
            createChannelId: premiumVoiceConfig.createChannelId ?? "",
            bitrate:
                typeof premiumVoiceConfig.bitrate === "number" &&
                Number.isFinite(premiumVoiceConfig.bitrate)
                    ? String(Math.round(premiumVoiceConfig.bitrate / 1000))
                    : "",
        },
        automod: {
            mode: automodConfig.mode,
            modeOptions: choices(AUTOMOD_MODE_OPTIONS),
            categories: AUTOMOD_CATEGORIES.map((category) => {
                const locked = AUTOMOD_LOCKED_CATEGORIES.has(category);
                return {
                    key: category,
                    label: AUTOMOD_CATEGORY_LABELS[category],
                    locked,
                    // A locked category is on whatever the stored value says,
                    // and the control is disabled, so the write forces it back
                    // on rather than reading the form.
                    checked:
                        locked || automodConfig.categories[category].enabled,
                };
            }),
            exemptRoleIds: automodConfig.exemptRoleIds,
            exemptChannelIds: automodConfig.exemptChannelIds,
            commerceChannelIds: automodConfig.commerceChannelIds,
            reportChannelIds: automodConfig.reportChannelIds,
            linkPolicy: {
                mode: automodConfig.linkPolicy.mode,
                modeOptions: choices(AUTOMOD_LINK_MODE_OPTIONS),
                allowRoleIds: automodConfig.linkPolicy.allowRoleIds,
                minAccountAgeDays: automodConfig.linkPolicy.minAccountAgeDays,
                minGuildTenureHours:
                    automodConfig.linkPolicy.minGuildTenureHours,
                allowInvites: automodConfig.linkPolicy.allowInvites,
                inviteOptions: choices(AUTOMOD_INVITE_OPTIONS),
            },
            notify: {
                dmUser: automodConfig.notify.dmUser,
                quoteContentInDm: automodConfig.notify.quoteContentInDm,
            },
            ai: {
                textEnabled: automodConfig.ai.textEnabled,
                visionEnabled: automodConfig.ai.visionEnabled,
                hourlyTextBudget: automodConfig.ai.hourlyTextBudget,
                hourlyVisionBudget: automodConfig.ai.hourlyVisionBudget,
            },
            updatedAt: automodConfig.updatedAt,
            updatedBy: automodConfig.updatedBy,
        },
        integrations: externalIntegrations.map((integration) => {
            const revoked = Boolean(integration.revokedAt);
            return {
                id: integration.id,
                name: integration.name,
                keyPrefix: integration.keyPrefix,
                webhookUrl: integration.webhookUrl,
                webhookEnabled: integration.webhookEnabled,
                lastUsedAt: integration.lastUsedAt,
                revokedAt: integration.revokedAt,
                revoked,
                status: revoked
                    ? "Revoked"
                    : integration.webhookEnabled
                      ? "Webhook enabled"
                      : "API key active",
            };
        }),
    };
};

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<StaffSetupViewData>> => {
    const session = ctx.session;
    const shell: ViewShell = {
        title: "Staff setup",
        navActive: "/staff",
        sessionUser: ctx.sessionUser,
        showStaffNav: true,
    };

    if (
        session &&
        session.staffContextPending &&
        !session.staffContextUpdatedAt &&
        !session.staffAccess &&
        !session.staffGuilds?.length &&
        !session.guilds?.some((guild: { owner?: boolean }) => guild.owner)
    ) {
        // Kicked off deliberately without awaiting: the waiting screen polls
        // /api/session and reloads once this lands.
        void warmSessionStaffContext(session);
        return {
            kind: "view",
            envelope: { shell, data: { state: "syncing" } },
        };
    }

    const isSuperuser = session ? canManageVinDevsStaff(session.user.id) : false;
    const staffContext = session
        ? await resolveSessionStaffContext(session)
        : null;
    const resolvedStaffGuilds = staffContext?.staffGuilds ?? [];
    const access = staffContext?.staffAccess ?? null;
    if (!isLocalDiscordDisabled()) {
        await initializeServerDirectory();
    }
    const allGuilds = await getAllGuilds();
    const ownerGuildIds = new Set(
        session?.guilds
            ?.filter((guild: { owner?: boolean }) => guild.owner)
            .map((guild: { id: string }) => guild.id) ?? [],
    );
    const hasOwnerAccess = allGuilds.some((guild) =>
        ownerGuildIds.has(guild.id),
    );
    const isAuthorized =
        Boolean(session) &&
        (isSuperuser ||
            hasOwnerAccess ||
            (access ? hasDepartment(access, "administration") : false));
    if (!isAuthorized)
        return {
            kind: "error",
            status: 403,
            code: "staff_setup_forbidden",
            message:
                "Your account must belong to the VinDevs network to configure server infrastructure.",
            shell,
        };

    const managedGuildIds = new Set(
        resolvedStaffGuilds.map((guild) => guild.id),
    );

    const guilds = isSuperuser
        ? allGuilds
        : allGuilds.filter(
              (guild) =>
                  managedGuildIds.has(guild.id) || ownerGuildIds.has(guild.id),
          );
    const guildParam = queryString(ctx, "guild");
    const requestedGuildId =
        typeof guildParam === "string" && guildParam.trim().length
            ? guildParam.trim()
            : "";
    const activeGuild =
        guilds.find((guild) => guild.id === requestedGuildId) ??
        guilds[0] ??
        null;
    const activeGuildId = activeGuild?.id ?? "";

    const messageParam = queryString(ctx, "message");
    const successMessage =
        queryString(ctx, "success") === "1"
            ? typeof messageParam === "string" && messageParam.trim().length
                ? messageParam.trim()
                : "Configuration saved successfully."
            : "";

    return {
        kind: "view",
        envelope: {
            shell: {
                ...shell,
                mainContainerClassName: "staff-setup-container",
                // The guild switcher in the shell lists what this page lists,
                // not whatever the session last cached.
                sessionUser: ctx.sessionUser
                    ? {
                          ...ctx.sessionUser,
                          staffGuilds: guilds.map((guild) => ({
                              id: guild.id,
                              name: guild.name,
                          })),
                      }
                    : undefined,
            },
            data: {
                state: "ready",
                canRegisterGuild: isSuperuser,
                guilds: guilds.map((guild) => ({
                    id: guild.id,
                    name: guild.name ?? "",
                    meta: guild.slug || guild.id,
                    active: guild.id === activeGuildId,
                })),
                activeGuildId,
                activeGuild: activeGuild
                    ? await buildGuildView(
                          activeGuild,
                          await fetchGuildMetadata(activeGuild.id),
                          isSuperuser,
                      )
                    : null,
                successMessage,
            },
        },
    };
};

export default load;
