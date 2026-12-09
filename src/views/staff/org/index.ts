import { getAllGuilds } from "@/services/GuildService";
import {
    hasAnyDepartment,
    normalizeDepartmentKey,
    normalizeRankKey,
} from "@/services/StaffService/permissions";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_RANK_DEFINITIONS,
    STAFF_RANK_ORDER,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { resolveStaffIdentities } from "@/utils/staffDashboard";
import { Prisma } from "@/utils/prisma";
import type { ViewContext, ViewResult } from "../../_types";
import { readStaffConsoleIdentity } from "../_console";

export type OrgMember = {
    userId: string;
    username: string | null;
    avatarUrl: string | null;
    departmentKey: StaffDepartmentKey | null;
    rawDepartment: string;
    rankKey: StaffRankKey | null;
    guildId: string | null;
    trust: number | null;
    activity: number | null;
    leaveStatus: string | null;
};

export const load = async (ctx: ViewContext) => {
    const access = await readStaffConsoleIdentity(ctx);
    if (!access) {
        return {
            kind: "redirect",
            location: "/login/start?next=" + encodeURIComponent("/staff/org"),
        } as const;
    }
    const { sessionUser, snapshot, isSuperuser } = access;
    const shell = {
        title: "Staff org",
        navActive: "/staff/org",
        sessionUser,
        showStaffNav: true,
    };
    if (!isSuperuser && !hasAnyDepartment(snapshot)) {
        return {
            kind: "view",
            status: 403,
            envelope: { shell, data: { state: "forbidden" } },
        } as const;
    }

    const manageableDepartments = Array.from(
        new Set(
            isSuperuser
                ? STAFF_DEPARTMENT_DEFINITIONS.map(({ key }) => key)
                : snapshot.departments
                      .filter(({ rank }) => rank === "department_leader")
                      .map(({ key }) => key),
        ),
    );

    const assignments = await Prisma.staffDepartmentAssignment
        .findMany({
            where: { active: true },
            orderBy: { joinedAt: "asc" },
        })
        .catch(
            () =>
                [] as Awaited<
                    ReturnType<typeof Prisma.staffDepartmentAssignment.findMany>
                >,
        );
    const visibleAssignments = assignments.filter(
        (entry) => !isHiddenGuildId(entry.guildId),
    );
    const memberIds = Array.from(
        new Set(visibleAssignments.map((entry) => entry.userId)),
    );

    const [identities, profiles, guilds] = await Promise.all([
        resolveStaffIdentities(memberIds),
        memberIds.length
            ? Prisma.staffProfile
                  .findMany({ where: { userId: { in: memberIds } } })
                  .catch(
                      () =>
                          [] as Awaited<
                              ReturnType<typeof Prisma.staffProfile.findMany>
                          >,
                  )
            : Promise.resolve(
                  [] as Awaited<
                      ReturnType<typeof Prisma.staffProfile.findMany>
                  >,
              ),
        getAllGuilds(),
    ]);

    const profileByUserGuild = new Map<string, (typeof profiles)[number]>();
    const profileByUser = new Map<string, (typeof profiles)[number]>();
    for (const profile of profiles) {
        profileByUserGuild.set(`${profile.userId}:${profile.guildId}`, profile);
        if (!profileByUser.has(profile.userId)) {
            profileByUser.set(profile.userId, profile);
        }
    }

    const members: OrgMember[] = visibleAssignments.map((entry) => {
        const identity = identities.get(entry.userId);
        const profile =
            (entry.guildId
                ? profileByUserGuild.get(`${entry.userId}:${entry.guildId}`)
                : undefined) ?? profileByUser.get(entry.userId);
        return {
            userId: entry.userId,
            username: identity?.username ?? null,
            avatarUrl: identity?.avatarUrl ?? null,
            departmentKey: normalizeDepartmentKey(entry.department ?? ""),
            rawDepartment: entry.department ?? "",
            rankKey: entry.rank ? normalizeRankKey(entry.rank) : null,
            guildId: entry.guildId ?? null,
            trust: profile?.trustScore ?? null,
            activity: profile?.activityScore ?? null,
            leaveStatus: profile?.leaveStatus ?? null,
        };
    });

    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                state: "ready" as const,
                members,
                guilds: guilds.map(({ id, name }) => ({ id, name })),
                manageableDepartments,
                departments: STAFF_DEPARTMENT_DEFINITIONS,
                ranks: STAFF_RANK_DEFINITIONS,
                rankOrder: STAFF_RANK_ORDER,
            },
        },
    } satisfies ViewResult<unknown>;
};
