// The plan comparison table's rows.
//
// Moved out of src/routes/organizations/plans.ts in Phase 2 of
// docs/frontend-rebuild-plan.md: two pages render from it (the comparison and
// the create form) and both are rebuilt in Next.js, which cannot import a route
// file — and that file is deleted in Phase 3 regardless.

import {
    WORKROOM_ACTIVITY_DAYS,
    type OrgFeature,
} from "./entitlements";

/**
 * One row of the comparison table per entitlement flag.
 *
 * Keyed by OrgFeature so adding a feature to the entitlement union fails the
 * build here rather than quietly leaving the pricing page describing a product
 * that no longer exists. `workroom` is only ever shown when the free tier does
 * NOT hold the feature, whether it holds it is decided by the resolver below,
 * never by this table.
 */
export const ORG_FEATURE_ROWS: Record<
    OrgFeature,
    {
        label: string;
        workroom: string;
        /**
         * Overrides the Organization cell, which otherwise reads "Included".
         * Set it when the flag is a gate the product does not yet exercise:
         * a table that says "Included" for something nobody can use is a
         * promise the code cannot keep, however honest the gate behind it is.
         */
        paid?: string;
        /** Excluded from "what needs the Organization plan" on the create page. */
        sellingPoint?: false;
    }
> = {
    "org.publicPage": {
        label: "Public organization page",
        workroom: "Not included",
    },
    "org.discoverable": {
        label: "Talent and Studios discovery",
        workroom: "Not included",
    },
    "marketplace.listings": {
        label: "Marketplace listings as the organization",
        workroom: "Members post as themselves",
    },
    "deals.orgOwned": {
        label: "The organization named on protected deals",
        workroom: "Members are named individually",
    },
    "assets.orgOwned": {
        label: "Assets sold under the organization",
        workroom: "Members sell as themselves",
    },
    "knowledge.graph": {
        label: "Knowledge graph over the organization's work",
        workroom: "Not included",
    },
    // The entitlement exists, but nothing anywhere accepts a verification
    // application, so the plan cannot be sold as granting one.
    "verified.eligible": {
        label: "Eligible to apply for the verified badge",
        workroom: "Not included",
        paid: "No application is open yet",
        sellingPoint: false,
    },
    "activity.fullHistory": {
        label: "Full activity history",
        workroom: `Last ${WORKROOM_ACTIVITY_DAYS} days`,
    },
    // billing.ts gates on the org.billing permission, not on this flag, a free
    // Workroom has to reach billing to buy a term at all. So it is not a thing
    // the plan withholds, and must never be advertised as one.
    "billing.portal": {
        label: "Billing, receipts and plan management",
        workroom: "Open, so a Workroom can buy a plan",
        sellingPoint: false,
    },
};
