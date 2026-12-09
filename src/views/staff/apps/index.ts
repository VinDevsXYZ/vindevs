import { Prisma } from "@/utils/prisma";
import {
    resolveStaffAccessSnapshot,
    hasAnyDepartmentLeader,
} from "@/services/StaffService/permissions";
import {
    HIRING_STAFF_DEPARTMENT_DEFINITIONS,
    HIRING_STAFF_DEPARTMENT_KEYS,
} from "@/services/StaffService/definitions";
import type { ViewContext, ViewResult } from "../../_types";
import { readCareersServers } from "../_careers";

export const load = async (ctx: ViewContext) => {
    const { session } = ctx;
    const shell = {
        title: "Careers - VinDevs",
        navActive: "/staff/apps",
        sessionUser: ctx.sessionUser,
    };
    const access = session
        ? await resolveStaffAccessSnapshot(session.user.id)
        : null;
    const leaderGuildIds =
        access && !access.isSuperuser
            ? access.departments.flatMap((department) =>
                  department.rank === "department_leader" && department.guildId
                      ? [department.guildId]
                      : [],
              )
            : [];
    const {
        guilds,
        currentGuild: defaultGuild,
        memberGuilds,
    } = await readCareersServers(ctx, leaderGuildIds);
    if (!defaultGuild)
        return {
            kind: "view",
            envelope: { shell, data: { state: "no_servers" } },
        } as const;

    const scopedAccess =
        access && session
            ? await resolveStaffAccessSnapshot(session.user.id, {
                  guildId: defaultGuild.id,
              })
            : null;
    const canManage = Boolean(
        scopedAccess &&
        (scopedAccess.isSuperuser || hasAnyDepartmentLeader(scopedAccess)),
    );

    const forms = await Prisma.staffApplicationForm.findMany({
        where: {
            guildId: defaultGuild.id,
            departmentKey: { in: HIRING_STAFF_DEPARTMENT_KEYS },
        },
        select: {
            departmentKey: true,
            title: true,
            description: true,
            active: true,
        },
        orderBy: { departmentKey: "asc" },
    });

    const formMap = new Map(forms.map((form) => [form.departmentKey, form]));
    const departments = HIRING_STAFF_DEPARTMENT_DEFINITIONS.map(
        ({ key, label }) => {
            const form = formMap.get(key);
            return {
                key,
                label,
                active: Boolean(form?.active),
                title: form?.title,
                description: form?.description,
            };
        },
    );
    return {
        kind: "view",
        envelope: {
            shell: { ...shell, chrome: "immersive" },
            data: {
                state: "ready" as const,
                guilds,
                defaultGuild,
                memberGuilds,
                canManage,
                openDepartments: departments.filter(({ active }) => active),
                closedDepartments: departments.filter(({ active }) => !active),
            },
        },
    } satisfies ViewResult<unknown>;
};
