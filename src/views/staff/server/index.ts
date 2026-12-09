import { container } from "@sapphire/framework";
import { ChannelType, type Guild } from "discord.js";
import { hasDepartment } from "@/services/StaffService/permissions";
import { STAFF_DEPARTMENT_DEFINITIONS } from "@/services/StaffService/definitions";
import { resolveStaffIdentities } from "@/utils/staffDashboard";
import {
    STAFF_LOG_CATEGORY_DEFINITIONS,
    getStaffServer,
} from "@/services/StaffServerService";
import type { ViewContext, ViewResult } from "../../_types";
import { readStaffConsoleIdentity } from "../_console";

type ChannelOption = { id: string; name: string };

export const load = async (ctx: ViewContext) => {
    const access = await readStaffConsoleIdentity(ctx);
    if (!access) {
        return {
            kind: "redirect",
            location:
                "/login/start?next=" + encodeURIComponent("/staff/server"),
        } as const;
    }

    const { isSuperuser, snapshot, sessionUser } = access;
    const shell = {
        title: "Staff server",
        navActive: "/staff",
        sessionUser,
        showStaffNav: true,
    };
    if (!isSuperuser && !hasDepartment(snapshot, "administration")) {
        return {
            kind: "view",
            status: 403,
            envelope: { shell, data: { state: "forbidden" } },
        } as const;
    }

    const record = await getStaffServer();
    const botReady = Boolean(container.client?.isReady?.());

    let staffGuild: Guild | null = null;
    if (record && botReady) {
        staffGuild =
            container.client.guilds.cache.get(record.guildId) ??
            (await container.client.guilds
                .fetch(record.guildId)
                .catch(() => null));
    }

    const channelOptions: ChannelOption[] = staffGuild
        ? staffGuild.channels.cache
              .filter((channel) => channel?.type === ChannelType.GuildText)
              .map((channel) => ({ id: channel.id, name: channel.name }))
              .sort((left, right) => left.name.localeCompare(right.name))
        : [];
    // Resolve configured department guilds so rows can show names and flag
    // servers the bot is no longer a member of. Offline bot → raw ids only.
    const departmentGuildNames = new Map<string, string>();
    if (record && botReady) {
        const configuredIds = new Set(
            STAFF_DEPARTMENT_DEFINITIONS.map(
                (definition) =>
                    record.departmentServers[definition.key]?.guildId,
            ).filter((id): id is string => Boolean(id)),
        );
        for (const guildId of configuredIds) {
            const guild =
                container.client.guilds.cache.get(guildId) ??
                (await container.client.guilds
                    .fetch(guildId)
                    .catch(() => null));
            if (guild) departmentGuildNames.set(guildId, guild.name);
        }
    }

    const identities = record
        ? await resolveStaffIdentities([record.registeredById])
        : new Map();
    const registeredByName =
        (record && identities.get(record.registeredById)?.username) || null;

    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                state: "ready" as const,
                record: record
                    ? {
                          guildId: record.guildId,
                          registeredById: record.registeredById,
                          provisionedAt: record.provisionedAt,
                      }
                    : null,
                isSuperuser,
                botReady,
                staffGuildName: staffGuild?.name ?? null,
                channelOptions,
                registeredByName,
                categories: STAFF_LOG_CATEGORY_DEFINITIONS.map(
                    (definition) => ({
                        ...definition,
                        currentChannelId:
                            record?.channels[definition.key] ?? null,
                    }),
                ),
                departments: STAFF_DEPARTMENT_DEFINITIONS.map(
                    ({ key, label }) => {
                        const currentGuildId =
                            record?.departmentServers[key]?.guildId ?? null;
                        return {
                            key,
                            label,
                            currentGuildId,
                            resolvedName: currentGuildId
                                ? (departmentGuildNames.get(currentGuildId) ??
                                  null)
                                : null,
                        };
                    },
                ),
            },
        },
    } satisfies ViewResult<unknown>;
};
