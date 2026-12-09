// View model for /staff/applications — the hiring pipeline.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// ACCESS IS RESOLVED TWICE, ON PURPOSE. The first snapshot is global and
// decides which servers this account may even choose between. The second is
// scoped to the chosen server, because leading a department in one guild does
// not make you its leader in another, and the per-department check must run
// against the guild whose pipeline is about to be shown.
//
// `eligibleGuilds` falls back to every server when the account leads nothing
// anywhere. That is not a hole: a non-leader gets `manageable: false` a few
// lines later whatever guild is selected, and a superuser is already
// unrestricted. It only keeps the guild picker populated.
//
// Not leading a department is NOT an error. A staffer can still read open
// roles and apply, so that case is a view with `manageable: false`.

import {
    hasDepartmentRank,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { HIRING_STAFF_DEPARTMENT_DEFINITIONS } from "@/services/StaffService/definitions";
import {
    fetchServerDirectory,
    getMainServerSeeds,
} from "@/services/ServerDirectoryService";
import { Prisma } from "@/utils/prisma";
import type { StaffApplicationsViewData } from "@contracts/staff-applications";
import { queryString } from "../../_context";
import type { ViewContext, ViewResult } from "../../_types";

/**
 * The statuses that mean an application is still being worked. Written inline
 * at the call site so Prisma infers its own enum rather than widening to
 * string[], which it will not accept.
 */
const pipelineStatuses = () =>
    ["Pending", "UnderReview", "Interview"] as const;

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<StaffApplicationsViewData>> => {
    const shell = {
        title: "Careers - VinDevs",
        navActive: "/staff/applications",
        sessionUser: ctx.sessionUser,
        showStaffNav: true,
    };

    if (!ctx.session)
        return {
            kind: "error",
            status: 401,
            code: "staff_applications_anonymous",
            message:
                "Sign in with a staffed Discord account to review applications.",
            shell,
        };

    const userId = ctx.session.user.id;
    const access = await resolveStaffAccessSnapshot(userId).catch((error) => {
        console.error("Failed to resolve staff application access:", error);
        return null;
    });
    if (!access)
        return {
            kind: "error",
            status: 403,
            code: "staff_applications_forbidden",
            message: "Only staffed accounts can access this area.",
            shell,
        };

    const servers = await fetchServerDirectory().catch((error) => {
        console.error(
            "Failed to fetch staff application server directory:",
            error,
        );
        return getMainServerSeeds();
    });

    const leaderGuildIds = new Set(
        access.departments
            .filter((dept) => dept.rank === "department_leader" && dept.guildId)
            .map((dept) => dept.guildId as string),
    );
    const eligibleGuilds = access.isSuperuser
        ? servers
        : leaderGuildIds.size > 0
          ? servers.filter((guild) => leaderGuildIds.has(guild.id))
          : servers;

    const guildParam = queryString(ctx, "guild") ?? "";
    const selectedGuild =
        (guildParam &&
            eligibleGuilds.find(
                (guild) =>
                    guild.id.toLowerCase() === guildParam.toLowerCase() ||
                    guild.slug.toLowerCase() === guildParam.toLowerCase(),
            )) ||
        eligibleGuilds.find((guild) => guild.isMainServer) ||
        eligibleGuilds[0];

    if (!selectedGuild)
        return {
            kind: "error",
            status: 403,
            code: "staff_applications_no_guild",
            message: "There are no servers configured for staff apps.",
            shell: { ...shell, staffAccess: access },
        };

    const scopedAccess = await resolveStaffAccessSnapshot(userId, {
        guildId: selectedGuild.id,
    }).catch((error) => {
        console.error(
            "Failed to resolve scoped staff application access:",
            error,
        );
        return access;
    });

    const departments = access.isSuperuser
        ? HIRING_STAFF_DEPARTMENT_DEFINITIONS
        : HIRING_STAFF_DEPARTMENT_DEFINITIONS.filter((dept) =>
              hasDepartmentRank(scopedAccess, dept.key, "department_leader"),
          );

    if (!departments.length)
        return {
            kind: "view",
            envelope: {
                shell: { ...shell, staffAccess: access },
                data: { manageable: false },
            },
        };

    const departmentKeys = departments.map((dept) => dept.key);
    const [active, total] = await Promise.all([
        Prisma.staffApplication
            .count({
                where: {
                    guildId: selectedGuild.id,
                    departmentKey: { in: departmentKeys },
                    status: { in: [...pipelineStatuses()] },
                },
            })
            .catch((error) => {
                console.error(
                    "Failed to count active staff applications:",
                    error,
                );
                return 0;
            }),
        Prisma.staffApplication
            .count({
                where: {
                    guildId: selectedGuild.id,
                    departmentKey: { in: departmentKeys },
                },
            })
            .catch((error) => {
                console.error(
                    "Failed to count total staff applications:",
                    error,
                );
                return 0;
            }),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: { ...shell, staffAccess: access, chrome: "immersive" },
            data: {
                manageable: true,
                guilds: eligibleGuilds.map((guild) => ({
                    id: guild.id,
                    name: guild.name,
                    selected: guild.id === selectedGuild.id,
                })),
                selectedGuildId: selectedGuild.id,
                selectedGuildName: selectedGuild.name,
                viewerId: userId,
                departments: departments.map((dept) => ({
                    key: dept.key,
                    label: dept.label,
                })),
                counts: {
                    departments: departments.length,
                    active,
                    total,
                },
            },
        },
    };
};

export default load;
