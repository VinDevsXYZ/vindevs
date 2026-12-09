/* Dependencies */
import { container } from "@sapphire/framework";
import pLimit from "p-limit";

/* Functions */
import { logMessage } from "@utils/logger";
import { fetchProfile } from "../../Profiles/Manager";
import { getAllGuilds, getGuildById } from "@/services/GuildService";
import { VindbDatabase } from "@/utils/prisma";
import { resolveCategoryRoleChanges } from "@/services/RoleCategoryService";

const formatRoleLabels = (
    resolveRoleName: (roleId: string) => string | null,
    roleIds: string[]
) => roleIds.map((roleId) => resolveRoleName(roleId) ?? roleId);

export type RoleSyncResult = {
    guildId: string;
    guildMemberId: string;
    addedRoles: string[];
    removedRoles: string[];
};

/**
 * Will update the user's roles in one or more guilds.
 */
export const UpdateRoles = async (
    userid: string,
    guildId?: string,
    options?: {
        allowDuringFailover?: boolean;
        profile?: {
            robloxId?: string | null;
        } | null;
    }
) => {
    try {
        if (
            VindbDatabase.shouldDeferPrimaryBackedStartupWork() &&
            options?.allowDuringFailover !== true
        ) {
            return null;
        }

        const client = container.client;
        const userProfile = options?.profile ?? (await fetchProfile(userid));
        if (!userProfile) {
            return null;
        }
        const candidateTargets = guildId
            ? [await getGuildById(guildId)].filter(Boolean)
            : await getAllGuilds();
        const targets = candidateTargets.filter((cachedGuild): cachedGuild is NonNullable<(typeof candidateTargets)[number]> => Boolean(cachedGuild)).filter((cachedGuild) => {
            const verificationConfig = cachedGuild.verificationConfig ?? {};
            return Boolean(
                verificationConfig.verifiedRoleId ||
                    verificationConfig.unverifiedRoleId ||
                    verificationConfig.verifiedSeparatorRoleId ||
                    verificationConfig.unverifiedSeparatorRoleId ||
                    verificationConfig.separatorRoleIds?.length ||
                    verificationConfig.roleCategories?.length
            );
        });

        const results: RoleSyncResult[] = [];
        const limit = pLimit(4);

        await Promise.allSettled(
            targets.map((cachedGuild) =>
                limit(async () => {
                    if (!cachedGuild) return;

                    const selectedGuild =
                        client.guilds.cache.get(cachedGuild.id) ??
                        (await client.guilds
                            .fetch(cachedGuild.id)
                            .catch(() => null));
                    if (!selectedGuild) return;

                    const verificationConfig =
                        cachedGuild.verificationConfig ?? {};
                    const shouldAutoAssignUnverified =
                        verificationConfig.autoAssignUnverified !== false;

                    let rolesHydrated = false;
                    const ensureRoleCache = async () => {
                        if (rolesHydrated) return;
                        rolesHydrated = true;
                        await selectedGuild.roles.fetch().catch(() => null);
                    };

                    const resolveRole = async (
                        roleId?: string | null,
                        fallbackName?: string
                    ) => {
                        let role = roleId
                            ? selectedGuild.roles.cache.get(roleId) ?? null
                            : null;
                        if (!role && roleId) {
                            await ensureRoleCache();
                            role = selectedGuild.roles.cache.get(roleId) ?? null;
                        }
                        if (!role && fallbackName) {
                            if (!rolesHydrated) {
                                await ensureRoleCache();
                            }
                            role =
                                selectedGuild.roles.cache.find(
                                    (entry) => entry.name === fallbackName
                                ) ?? null;
                        }
                        return role;
                    };

                    let verifiedRole = await resolveRole(
                        verificationConfig.verifiedRoleId,
                        "Verified"
                    );
                    if (!verifiedRole) {
                        verifiedRole = null;
                    }

                    let unverifiedRole = await resolveRole(
                        verificationConfig.unverifiedRoleId,
                        "Unverified"
                    );
                    if (!unverifiedRole) {
                        unverifiedRole = null;
                    }

                    const verifiedSeparatorRole = await resolveRole(
                        verificationConfig.verifiedSeparatorRoleId
                    );
                    const unverifiedSeparatorRole = await resolveRole(
                        verificationConfig.unverifiedSeparatorRoleId
                    );

                    // Always-on separator/divider roles: handed to every member
                    // regardless of verification state, once configured.
                    const alwaysSeparatorRoles = (
                        await Promise.all(
                            (verificationConfig.separatorRoleIds ?? []).map(
                                (roleId) => resolveRole(roleId)
                            )
                        )
                    ).filter(
                        (role): role is NonNullable<typeof role> => Boolean(role)
                    );

                    const hasRoleCategories = Boolean(
                        verificationConfig.roleCategories?.length
                    );

                    if (
                        !verifiedRole &&
                        !unverifiedRole &&
                        !verifiedSeparatorRole &&
                        !unverifiedSeparatorRole &&
                        !alwaysSeparatorRoles.length &&
                        !hasRoleCategories
                    ) {
                        return;
                    }

                    let guildMember =
                        selectedGuild.members.cache.get(userid) ?? null;
                    if (!guildMember) {
                        guildMember = await selectedGuild.members
                            .fetch(userid)
                            .catch(() => null);
                    }
                    if (!guildMember) return;

                    const isLinked = Boolean(userProfile.robloxId);

                    try {
                        const rolesToAdd: string[] = [];
                        const rolesToRemove: string[] = [];

                        if (verifiedRole) {
                            if (isLinked) {
                                if (!guildMember.roles.cache.has(verifiedRole.id)) {
                                    rolesToAdd.push(verifiedRole.id);
                                }
                            } else if (
                                guildMember.roles.cache.has(verifiedRole.id)
                            ) {
                                rolesToRemove.push(verifiedRole.id);
                            }
                        }

                        if (unverifiedRole) {
                            if (isLinked) {
                                if (guildMember.roles.cache.has(unverifiedRole.id)) {
                                    rolesToRemove.push(unverifiedRole.id);
                                }
                            } else if (shouldAutoAssignUnverified) {
                                if (
                                    !guildMember.roles.cache.has(unverifiedRole.id)
                                ) {
                                    rolesToAdd.push(unverifiedRole.id);
                                }
                            }
                        }

                        if (verifiedSeparatorRole) {
                            if (isLinked) {
                                if (
                                    !guildMember.roles.cache.has(
                                        verifiedSeparatorRole.id
                                    )
                                ) {
                                    rolesToAdd.push(verifiedSeparatorRole.id);
                                }
                            } else if (
                                guildMember.roles.cache.has(
                                    verifiedSeparatorRole.id
                                )
                            ) {
                                rolesToRemove.push(verifiedSeparatorRole.id);
                            }
                        }

                        if (unverifiedSeparatorRole) {
                            if (!isLinked && shouldAutoAssignUnverified) {
                                if (
                                    !guildMember.roles.cache.has(
                                        unverifiedSeparatorRole.id
                                    )
                                ) {
                                    rolesToAdd.push(unverifiedSeparatorRole.id);
                                }
                            } else if (
                                guildMember.roles.cache.has(
                                    unverifiedSeparatorRole.id
                                )
                            ) {
                                rolesToRemove.push(unverifiedSeparatorRole.id);
                            }
                        }

                        // Always-on separators: everyone gets them, verified or
                        // not. Never removed here (only membership is enforced).
                        for (const separatorRole of alwaysSeparatorRoles) {
                            if (
                                !guildMember.roles.cache.has(separatorRole.id)
                            ) {
                                rolesToAdd.push(separatorRole.id);
                            }
                        }

                        const projectedRoleIds = new Set(
                            guildMember.roles.cache.keys()
                        );
                        for (const roleId of rolesToAdd) {
                            projectedRoleIds.add(roleId);
                        }
                        for (const roleId of rolesToRemove) {
                            projectedRoleIds.delete(roleId);
                        }
                        if (verificationConfig.roleCategories?.length) {
                            await ensureRoleCache();
                        }
                        const categoryChanges = resolveCategoryRoleChanges(
                            verificationConfig.roleCategories ?? [],
                            projectedRoleIds
                        );
                        rolesToAdd.push(...categoryChanges.rolesToAdd);
                        rolesToRemove.push(...categoryChanges.rolesToRemove);

                        const uniqueAdds = Array.from(new Set(rolesToAdd)).filter(
                            (roleId) =>
                                selectedGuild.roles.cache.get(roleId)?.editable
                        );
                        const uniqueRemovals = Array.from(
                            new Set(
                                rolesToRemove.filter(
                                    (roleId) => !uniqueAdds.includes(roleId)
                                )
                            )
                        ).filter((roleId) =>
                            selectedGuild.roles.cache.has(roleId)
                        );

                        if (uniqueAdds.length) {
                            await guildMember.roles.add(uniqueAdds);
                        }
                        if (uniqueRemovals.length) {
                            await guildMember.roles.remove(uniqueRemovals);
                        }

                        const resolveRoleName = (roleId: string) =>
                            selectedGuild.roles.cache.get(roleId)?.name ?? null;
                        const addedRoles = formatRoleLabels(
                            resolveRoleName,
                            uniqueAdds
                        );
                        const removedRoles = formatRoleLabels(
                            resolveRoleName,
                            uniqueRemovals
                        );

                        if (uniqueAdds.length || uniqueRemovals.length) {
                            logMessage(
                                `Updated verification roles in ${selectedGuild.name}: ${guildMember.user.username} (${userid}) roblox=${userProfile.robloxId ?? "unlinked"} added=[${addedRoles.join(", ") || "none"}] removed=[${removedRoles.join(", ") || "none"}]`,
                                "bot"
                            );
                        }

                        results.push({
                            guildId: selectedGuild.id,
                            guildMemberId: guildMember.id,
                            addedRoles,
                            removedRoles,
                        });
                    } catch (error) {
                        console.error(
                            `Failed to update roles for ${userid} in ${selectedGuild.id}:`,
                            error
                        );
                    }
                })
            )
        );

        return results.length ? results : null;
    } catch (error) {
        console.error("Failed to update roles: ", error);
        return null;
    }
};

const queuedRoleSyncs = new Map<string, Promise<unknown>>();

export const queueRoleSync = (
    userid: string,
    guildId?: string,
    options?: {
        allowDuringFailover?: boolean;
        profile?: {
            robloxId?: string | null;
        } | null;
    }
) => {
    const key = `${userid}:${guildId ?? "*"}`;
    const existing = queuedRoleSyncs.get(key);
    if (existing) {
        return existing;
    }

    const task = UpdateRoles(userid, guildId, options)
        .catch((error) => {
            console.error("Queued role sync failed:", error);
            return null;
        })
        .finally(() => {
            queuedRoleSyncs.delete(key);
        });

    queuedRoleSyncs.set(key, task);
    return task;
};
