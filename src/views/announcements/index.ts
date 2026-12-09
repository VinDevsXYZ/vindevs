// View model for /announcements — composing branded Discord updates.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// TWO INDEPENDENT GATES, BOTH REPORTED. They are not the same question and
// merging them would make a refusal unexplainable:
//
//   canAccessAnnouncements  does this person work in administration
//   manageableGuilds        where does Discord let them post
//
// Someone can pass the first and have nowhere to send, or have a dozen servers
// and no business sending. The page says which one stopped them.
//
// `manageableGuilds` comes from src/views/_discord.ts, shared with
// /activities, which asks exactly the same question.

import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { manageableGuilds, type ManageableGuild } from "../_discord";
import type { ViewLoader, ViewResult } from "../_types";

export type { ManageableGuild };

export type AnnouncementsViewData = {
    /** Administration department membership — the right to use this at all. */
    canAccessAnnouncements: boolean;
    /** Servers where Discord grants Manage Channels. May be empty. */
    manageableGuilds: ManageableGuild[];
    /** The brand colour the composer starts on. */
    defaultBrandColor: string;
};

const DEFAULT_BRAND_COLOR = "#5865F2";

export const load: ViewLoader<AnnouncementsViewData> = async (
    ctx,
): Promise<ViewResult<AnnouncementsViewData>> => {
    // Signed out is not an error here: the page explains itself and offers the
    // Discord sign-in, because the identity is what loads the guild list.
    const access = ctx.session
        ? await resolveStaffAccessSnapshot(ctx.session.user.id)
        : null;

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Announcements",
                navActive: "/announcements",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                canAccessAnnouncements: Boolean(
                    access && hasDepartment(access, "administration"),
                ),
                manageableGuilds: manageableGuilds(ctx.session),
                defaultBrandColor: DEFAULT_BRAND_COLOR,
            },
        },
    };
};

export default load;
