// View model for /organizations — the account's organization list.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Each card claims a headcount and a last-touched time, so both come from the
// same services the org's own pages read, and each side query fails on its own:
// a failed one degrades that single fact instead of taking the list down.
//
// The per-card activity read passes the viewer's permissions for that org,
// because the feed defaults to least privilege — without them a manager's card
// reads "not yet" when the last thing that happened was a member change they
// are entitled to see.
//
// `lastActivityAt` is a date, not a phrase. Formatting it is the surface's job.

import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    buildOrgMembershipsSnapshot,
    listMembers,
    listPendingInvitesForUser,
    listUserOrganizations,
    resolveOrgEntitlementsFrom,
    resolveOrgPermissions,
    TIER_LABELS,
} from "@/services/OrganizationService";
import { listOrgActivity } from "@/services/OrgActivityService";
import { updateSessionOrgContext } from "@/services/AuthService/sessionStore";
import { queryString } from "../_context";
import type { ViewLoader, ViewResult } from "../_types";

export type OrgListCard = {
    slug: string;
    name: string;
    kind: string;
    verified: boolean;
    /** The org this session is currently acting as. */
    isActive: boolean;
    role: string;
    tier: string;
    isPaid: boolean;
    seats: string;
    /** ISO string or Date, as the activity row carries it. */
    lastActivityAt: Date | string | null;
};

export type OrganizationsListData = {
    cards: OrgListCard[];
    invites: Awaited<ReturnType<typeof listPendingInvitesForUser>>;
    activeOrgId: string | null;
    csrf: string;
    /** ?verify=1 after a VinAuth registration. */
    showVerifyNotice: boolean;
    /**
     * Archived orgs, kept out of the main roster.
     *
     * Archiving is reversible and the settings page says so, but the roster
     * hides archived orgs, so without this list the only route back to one is a
     * URL somebody remembered — which turns a reversible action into a deletion.
     */
    archived: Array<{ slug: string; name: string; kind: string }>;
};

export const load: ViewLoader<OrganizationsListData> = async (
    ctx,
): Promise<ViewResult<OrganizationsListData>> => {
    const session = ctx.session;
    if (!session) {
        return {
            kind: "redirect",
            location: "/login?redirect=/organizations",
        };
    }

    const [rows, invites] = await Promise.all([
        listUserOrganizations(session.user.id),
        listPendingInvitesForUser(session.user.id).catch(() => []),
    ]);
    // Keep the session's cached org snapshot fresh (e.g. right after creating
    // one), which is why this read has a side effect.
    const snapshot = await buildOrgMembershipsSnapshot(session.user.id);
    updateSessionOrgContext(session.id, snapshot);
    const activeOrgId = session.activeOrgId ?? null;

    const cards = await Promise.all(
        rows.map(async ({ org, membership }): Promise<OrgListCard> => {
            const [members, activity] = await Promise.all([
                listMembers(org.id).catch(() => []),
                listOrgActivity(org.id, {
                    limit: 1,
                    viewerPermissions: resolveOrgPermissions(
                        membership,
                        org,
                        session.user.id,
                    ),
                }).catch(() => []),
            ]);
            const entitlements = resolveOrgEntitlementsFrom(org);
            const active = members.filter(
                (member) => member.status === "active",
            ).length;
            return {
                slug: org.slug,
                name: org.name,
                kind: org.kind,
                verified: Boolean(org.verified),
                isActive: org.id === activeOrgId,
                role:
                    org.ownerUserId === session.user.id
                        ? "owner"
                        : membership.role,
                tier: TIER_LABELS[entitlements.tier],
                isPaid: entitlements.isPaid,
                seats:
                    entitlements.seatLimit === null
                        ? `${active} ${active === 1 ? "member" : "members"}`
                        : `${active} of ${entitlements.seatLimit} seats`,
                lastActivityAt: activity[0]?.createdAt ?? null,
            };
        }),
    );

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Organizations",
                description:
                    "Every organization you belong to, the invitations waiting on you, and what each one costs.",
                navActive: "/organizations",
                bodyClassName: "org-hq-page",
                // Re-read after updateSessionOrgContext so the account menu's
                // org list is the one this page just refreshed.
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                cards,
                invites,
                activeOrgId,
                csrf: createCsrfToken(session.id),
                showVerifyNotice: queryString(ctx, "verify") === "1",
                archived: (
                    await listUserOrganizations(session.user.id, {
                        includeArchived: true,
                    })
                )
                    .filter(({ org }) => org.status === "archived")
                    .map(({ org }) => ({
                        slug: org.slug,
                        name: org.name,
                        kind: org.kind,
                    })),
            },
        },
    };
};

export default load;
