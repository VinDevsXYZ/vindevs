// View model for /organizations/new — create an organization.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// One rule decides the whole page: an account may own exactly one free
// Workroom, so if it already holds one, the answer is that org rather than the
// form. The check is a read, so it resolves here, and the page renders whichever
// of the two states comes back.
//
// Everything created here lands on the free tier — createOrganization is the
// only place an Organization row is born and it never mints a paid one — so the
// feature rows and the labels travel in the model, and the page cannot promise
// a feature the free tier does not hold.

import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    resolveOrgEntitlementsFrom,
    TIER_LABELS,
    WORKROOM_ACTIVITY_DAYS,
    WORKROOM_SEAT_LIMIT,
    type OrgFeature,
} from "@/services/OrganizationService";
import {
    ORG_KINDS,
    ORG_KIND_LABELS,
} from "@/services/OrganizationService/organizations";
import { ORG_FEATURE_ROWS } from "@/services/OrganizationService/featureRows";
import { Prisma } from "@/utils/prisma";
import type { ViewLoader, ViewResult } from "../_types";

export type NewOrgHeld = {
    slug: string;
    name: string;
    /** Whether the held Workroom is already on a paid term. */
    isPaid: boolean;
};

export type NewOrgData = {
    /** Non-null when the account already owns a free Workroom. */
    held: NewOrgHeld | null;
    kinds: Array<{ key: string; label: string }>;
    csrf: string;
    freeTier: {
        label: string;
        seatLimit: number;
        activityRetentionDays: number;
    };
    paidTierLabel: string;
    /**
     * What needs the paid plan, read from the entitlement resolver rather than
     * typed out, so this page cannot drift from what the gates enforce. Rows
     * the pricing page marks as non-selling-points drop out: billing is open to
     * a free Workroom (that is how a plan is bought) and no verification
     * application exists, so neither is something the plan withholds.
     */
    paidOnlyLabels: string[];
};

export const paidOnlyLabels = (): string[] => {
    const free = resolveOrgEntitlementsFrom(null).features;
    return (Object.keys(ORG_FEATURE_ROWS) as OrgFeature[])
        .filter(
            (feature) =>
                !free.has(feature) &&
                ORG_FEATURE_ROWS[feature].sellingPoint !== false,
        )
        .map((feature) => ORG_FEATURE_ROWS[feature].label);
};

/** The one free Workroom an account may own, if it owns one. */
export const findOwnedWorkroom = async (ownerUserId: string) =>
    Prisma.organization.findFirst({
        where: { ownerUserId, tier: "workroom", status: "active" },
    });

export const load: ViewLoader<NewOrgData> = async (
    ctx,
): Promise<ViewResult<NewOrgData>> => {
    const session = ctx.session;
    if (!session) {
        return {
            kind: "redirect",
            location: "/login?redirect=/organizations/new",
        };
    }

    const held = await findOwnedWorkroom(session.user.id);

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "New organization",
                navActive: "/organizations",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                held: held
                    ? {
                          slug: held.slug,
                          name: held.name,
                          isPaid: resolveOrgEntitlementsFrom(held).isPaid,
                      }
                    : null,
                kinds: ORG_KINDS.map((kind) => ({
                    key: kind,
                    label: ORG_KIND_LABELS[kind] ?? kind,
                })),
                csrf: createCsrfToken(session.id),
                freeTier: {
                    label: TIER_LABELS.workroom,
                    seatLimit: WORKROOM_SEAT_LIMIT,
                    activityRetentionDays: WORKROOM_ACTIVITY_DAYS,
                },
                paidTierLabel: TIER_LABELS.organization,
                paidOnlyLabels: paidOnlyLabels(),
            },
        },
    };
};

export default load;
