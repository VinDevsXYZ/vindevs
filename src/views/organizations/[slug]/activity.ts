// View model for /organizations/:slug/activity — the org's audit feed.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Two access rules live here and both are load-bearing:
//
// 1. A category the viewer cannot read is treated as NO FILTER rather than as
//    an empty result. Answering "you can't see this one" would itself disclose
//    that the org has admin history.
// 2. The free tier's retention window is applied as a `since` bound on the
//    query, and the number of entries outside it comes back separately so the
//    page can say "nothing was deleted" truthfully.

import { resolveOrgMemberNames } from "@/services/OrganizationService";
import {
    countOrgActivityByCategory,
    isOrgActivityCategory,
    listOrgActivityPage,
    onlineUserIds,
    visibleActivityCategories,
    type OrgActivityCategory,
} from "@/services/OrgActivityService";
import { logWarn } from "@/utils/logger";
import { queryString } from "../../_context";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export const ORG_ACTIVITY_PAGE_SIZE = 25;
const DAY_MS = 86_400_000;

export type OrgActivityData = {
    org: OrgChrome;
    /** The categories this viewer's permissions let them read. */
    visibleCategories: OrgActivityCategory[];
    /** undefined means no filter, including when an unreadable one was asked for. */
    category: OrgActivityCategory | undefined;
    page: number;
    /** null when the read failed; the page offers a retry rather than "empty". */
    feed: Awaited<ReturnType<typeof listOrgActivityPage>> | null;
    counts: Record<string, number>;
    actorNames: Array<[string, string]>;
    onlineUserIds: string[];
    /** null = unlimited history. */
    retentionDays: number | null;
};

export const load: ViewLoader<OrgActivityData> = async (
    ctx,
): Promise<ViewResult<OrgActivityData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, entitlements } = resolved.chrome;
    // The service filters the feed by the viewer's permissions, and it wants
    // the Set the context resolved, not the array the model carries.
    const viewerPermissions = resolved.context.permissions;

    const visible = visibleActivityCategories(viewerPermissions);
    const requested = queryString(ctx, "category") ?? "";
    const category =
        isOrgActivityCategory(requested) && visible.includes(requested)
            ? requested
            : undefined;
    const page = Math.max(
        Math.trunc(Number(queryString(ctx, "page") ?? 1)) || 1,
        1,
    );

    const retentionDays = entitlements.activityRetentionDays;
    const since = retentionDays
        ? new Date(Date.now() - retentionDays * DAY_MS)
        : null;
    const query = { category, viewerPermissions, since };

    let feed: Awaited<ReturnType<typeof listOrgActivityPage>> | null = null;
    let counts: Record<string, number> = {};
    let names = new Map<string, string>();
    try {
        feed = await listOrgActivityPage(org.id, {
            ...query,
            limit: ORG_ACTIVITY_PAGE_SIZE,
            offset: (page - 1) * ORG_ACTIVITY_PAGE_SIZE,
        });
        [counts, names] = await Promise.all([
            countOrgActivityByCategory(org.id, query),
            resolveOrgMemberNames(feed.entries.map((entry) => entry.actorId)),
        ]);
    } catch (error) {
        logWarn("[org-activity] load failed", {
            message: error instanceof Error ? error.message : String(error),
        });
    }

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `${org.name} activity`),
            data: {
                org: resolved.chrome,
                visibleCategories: visible,
                category,
                page,
                feed,
                counts,
                // A Map does not survive JSON; see src/views/_types.ts.
                actorNames: [...names],
                onlineUserIds: onlineUserIds(org.id),
                retentionDays,
            },
        },
    };
};

export default load;
