import { Prisma } from "@/utils/prisma";
import {
    HIRING_STAFF_DEPARTMENT_DEFINITIONS,
    HIRING_STAFF_DEPARTMENT_KEYS,
    type StaffDepartmentKey,
} from "@/services/StaffService/definitions";
import type { ViewContext, ViewResult } from "../../_types";
import { readCareersServers } from "../_careers";

const toDepartmentMap = new Map(
    HIRING_STAFF_DEPARTMENT_DEFINITIONS.map((dept) => [dept.key, dept.label]),
);

export const load = async (ctx: ViewContext) => {
    const session = ctx.session;
    const shell = {
        title: "Staff applications",
        navActive: "/staff/apps",
        sessionUser: ctx.sessionUser,
    };
    if (!session)
        return {
            kind: "view",
            status: 401,
            envelope: { shell, data: { state: "sign_in" } },
        } as const;

    const { currentGuild, memberGuilds } = await readCareersServers(ctx);

    if (!currentGuild)
        return {
            kind: "view",
            envelope: { shell, data: { state: "no_servers" } },
        } as const;

    const forms = await Prisma.staffApplicationForm.findMany({
        where: {
            active: true,
            guildId: currentGuild.id,
            departmentKey: { in: HIRING_STAFF_DEPARTMENT_KEYS },
        },
        orderBy: { departmentKey: "asc" },
        select: { departmentKey: true },
    });

    if (!forms.length)
        return {
            kind: "view",
            envelope: { shell, data: { state: "no_departments" } },
        } as const;

    const queryDepartment =
        typeof ctx.query.department === "string" ? ctx.query.department : "";
    const requestedDepartment = forms.some(
        (form) => form.departmentKey === queryDepartment,
    )
        ? queryDepartment
        : "";
    const selectedDepartment = (requestedDepartment ||
        forms[0]?.departmentKey ||
        HIRING_STAFF_DEPARTMENT_KEYS[0]) as StaffDepartmentKey;
    const selectedDepartmentLabel =
        toDepartmentMap.get(selectedDepartment) ?? selectedDepartment;

    return {
        kind: "view",
        envelope: {
            shell: {
                ...shell,
                title: "Apply - Careers - VinDevs",
                chrome: "immersive",
            },
            data: {
                state: "ready" as const,
                currentGuild: { id: currentGuild.id, slug: currentGuild.slug },
                selectedDepartment,
                selectedDepartmentLabel,
                departmentOptions: forms.map(({ departmentKey }) => ({
                    departmentKey,
                    label:
                        toDepartmentMap.get(
                            departmentKey as StaffDepartmentKey,
                        ) ?? departmentKey,
                })),
                departmentLabels: Object.fromEntries(toDepartmentMap),
                memberGuilds: memberGuilds.map(({ id, slug }) => ({
                    id,
                    name: slug,
                })),
            },
        },
    } satisfies ViewResult<unknown>;
};
