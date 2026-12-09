import { createCsrfToken } from "@/services/AuthService/csrf";
import { resolveStaffGuildsForUser } from "@/services/StaffService/access";
import { DEFAULT_THRESHOLDS } from "@/services/AutomodService/scoring";
import {
    ALWAYS_REMOVE_CATEGORIES,
    AUTOMOD_ACTIONS,
    AUTOMOD_CATEGORIES,
    AUTOMOD_CATEGORY_LABELS,
    AUTOMOD_STAFF_DEPARTMENTS,
    NEVER_PUNISH_CATEGORIES,
    type AutomodCategory,
} from "@/services/AutomodService/types";
import type { ViewLoader } from "../../_types";
import { resolveStaffView, staffShell } from "../_staff";

type AutomodAction = (typeof AUTOMOD_ACTIONS)[number];

export type StaffAutomodData = {
    csrfToken: string;
    actions: typeof AUTOMOD_ACTIONS;
    bootstrap: {
        guilds: Array<{ id: string; name: string }>;
        allowAllGuilds: boolean;
        categories: Array<{
            key: AutomodCategory;
            label: string;
            defaults: (typeof DEFAULT_THRESHOLDS)[AutomodCategory];
            neverPunishes: boolean;
            alwaysRemoves: boolean;
        }>;
        rungs: Array<Exclude<AutomodAction, "none">>;
    };
};

export const load: ViewLoader<StaffAutomodData> = async (ctx) => {
    const guard = await resolveStaffView(ctx, {
        departments: AUTOMOD_STAFF_DEPARTMENTS,
        next: "/staff/automod",
    });
    if (!guard.ok) return guard.result;

    const { session, access } = guard.context;
    const staffGuilds = await resolveStaffGuildsForUser(
        session.user.id,
        access,
    ).catch(() => []);
    return {
        kind: "view",
        envelope: {
            shell: {
                ...staffShell(ctx, guard.context, "Automod tuning & review", {
                    navActive: "/staff/automod",
                    description:
                        "Reproduce automod decisions, review flagged messages, read per-category precision, and tune thresholds per guild.",
                }),
                bodyClassName: "automod-console-page",
                mainContainerClassName: "automod-console-container",
            },
            data: {
                csrfToken: createCsrfToken(session.id),
                actions: AUTOMOD_ACTIONS,
                bootstrap: {
                    guilds: staffGuilds.map(({ id, name }) => ({ id, name })),
                    allowAllGuilds: access.isSuperuser,
                    categories: AUTOMOD_CATEGORIES.map((category) => ({
                        key: category,
                        label: AUTOMOD_CATEGORY_LABELS[category],
                        defaults: DEFAULT_THRESHOLDS[category],
                        neverPunishes:
                            NEVER_PUNISH_CATEGORIES.includes(category),
                        alwaysRemoves:
                            ALWAYS_REMOVE_CATEGORIES.includes(category),
                    })),
                    rungs: AUTOMOD_ACTIONS.filter(
                        (action) => action !== "none",
                    ),
                },
            },
        },
    };
};
