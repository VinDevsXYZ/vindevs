// View model for /network/dashboard — the operator's view of the communities
// they act for.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// TWO GATES, REPORTED SEPARATELY. They answer different questions, and a
// surface that blurs them is how "I have the role so why can't I do it"
// starts:
//
//   permissions   may this PERSON act for this community  (role)
//   entitlements  does this COMMUNITY's plan cover it     (tier)
//
// So both are in the model, unmerged. A caller that ANDs them into one boolean
// has thrown away the only thing that explains a refusal.
//
// This page reads state; it never edits it.

import {
    NETWORK_ROLE_PERMISSIONS,
    listNetworkMembershipsForUser,
    resolveNetworkEntitlementsFrom,
    type NetworkRole,
} from "@/services/GuildNetworkService";
import { queryString } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";

type Memberships = Awaited<ReturnType<typeof listNetworkMembershipsForUser>>;

export type NetworkDashboardViewData = {
    /** Every community this operator acts for; drives the switcher. */
    memberships: Memberships;
    /** The one being shown, or null when they act for none. */
    active: Memberships[number] | null;
    role: NetworkRole | null;
    /** What this community's PLAN covers. */
    entitlements: ReturnType<typeof resolveNetworkEntitlementsFrom> | null;
    /** What this PERSON's role lets them do. Never merged with the above. */
    permissions: (typeof NETWORK_ROLE_PERMISSIONS)[NetworkRole];
};

export const load: ViewLoader<NetworkDashboardViewData> = async (
    ctx,
): Promise<ViewResult<NetworkDashboardViewData>> => {
    if (!ctx.session) {
        // originalUrl, not path: it carries ?member=, so signing in returns
        // them to the community they were looking at rather than the first one.
        return {
            kind: "redirect",
            location: `/login/start?next=${encodeURIComponent(
                ctx.originalUrl || "/network/dashboard",
            )}`,
        };
    }

    const memberships = await listNetworkMembershipsForUser(ctx.session.user.id);

    // ?member= picks one; an unknown id falls back to the first rather than
    // erroring, because the id comes from this page's own switcher and a stale
    // link should show something they can act on.
    const requested = queryString(ctx, "member");
    const active =
        memberships.find((entry) => entry.member.id === requested) ??
        memberships[0] ??
        null;
    const role = active ? (active.role as NetworkRole) : null;

    return {
        kind: "view",
        envelope: {
            shell: {
                title: `${active ? active.member.name : "Network dashboard"} - VinDevs`,
                description:
                    "Manage the communities you act for in the VinDevs Guild & Partner Network.",
                navActive: "/network",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                // One operator's own state. robots.txt disallows this path, so
                // the two directives agree rather than contradicting.
                seo: { robots: "noindex, nofollow" },
            },
            data: {
                memberships,
                active,
                role,
                entitlements: active
                    ? resolveNetworkEntitlementsFrom(active.member)
                    : null,
                permissions: role ? (NETWORK_ROLE_PERMISSIONS[role] ?? []) : [],
            },
        },
    };
};

export default load;
