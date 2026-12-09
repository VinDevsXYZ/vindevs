// View model for /activities — the giveaway and event composer.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// TWO INDEPENDENT GATES, BOTH REPORTED, same as /announcements:
//
//   canAccessActivities  does this person work in community reps or admin
//   manageableGuilds     where does Discord let them post
//
// Someone can pass one and fail the other, and merging them into a single
// boolean makes a refusal unexplainable. `manageableGuilds` comes from
// src/views/_discord.ts, shared with /announcements.
//
// `experimentalEnabled` fails OPEN: the flag only turns optional UI on, so an
// unreadable preference costs someone a feature they can switch off, where
// failing closed would silently remove features they had.

import { getUserFeaturePreference } from "@/services/FeaturePreferenceService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { buildAbsoluteUrl } from "@/utils/html";
import { manageableGuilds, type ManageableGuild } from "../_discord";
import type { ViewLoader, ViewResult } from "../_types";

export type { ManageableGuild };

export type ActivitiesViewData = {
    /** Community-representatives or administration membership. */
    canAccessActivities: boolean;
    /** Servers where Discord grants Manage Channels. May be empty. */
    manageableGuilds: ManageableGuild[];
    /** Optional UI; an unreadable preference means "on". */
    experimentalEnabled: boolean;
};

export const load: ViewLoader<ActivitiesViewData> = async (
    ctx,
): Promise<ViewResult<ActivitiesViewData>> => {
    const [featurePreference, access] = await Promise.all([
        ctx.session
            ? getUserFeaturePreference(ctx.session.user.id).catch(() => ({
                  experimentalEnabled: true,
                  onboardingIntent: null,
                  updatedAt: null,
              }))
            : Promise.resolve({
                  experimentalEnabled: true,
                  onboardingIntent: null,
                  updatedAt: null,
              }),
        ctx.session
            ? resolveStaffAccessSnapshot(ctx.session.user.id)
            : Promise.resolve(null),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Activities",
                navActive: "/activities",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                // A staff composer. It is publicly reachable via the
                // /promotions redirect and was resolving to the default
                // "index, follow".
                seo: {
                    url: buildAbsoluteUrl("/activities"),
                    robots: "noindex, nofollow",
                },
            },
            data: {
                canAccessActivities: Boolean(
                    access &&
                        (hasDepartment(access, "community_representatives") ||
                            hasDepartment(access, "administration")),
                ),
                manageableGuilds: manageableGuilds(ctx.session),
                experimentalEnabled:
                    featurePreference.experimentalEnabled !== false,
            },
        },
    };
};

export default load;
