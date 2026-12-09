// View model for /staff/network — the network application queue.
//
// Phase 2 of docs/frontend-rebuild-plan.md. Superuser only, which is one of
// only two pages in the product that are.
//
// The directory counts come through countDirectory() rather than an inline
// groupBy: VinDB does not implement groupBy, so the operation fell through to
// the retired primary driver and stalled for its full connect timeout on every
// load. Keep it going through the service.

import type { NetworkApplicationStatus } from "@/../generated/prisma";
import {
    countDirectory,
    listApplications,
    UNDECIDED_APPLICATION_STATUSES,
} from "@/services/GuildNetworkService";
import { createCsrfToken } from "@/services/AuthService/csrf";
import { Prisma } from "@/utils/prisma";
import { queryString } from "../../_context";
import type { ViewLoader, ViewResult } from "../../_types";
import { resolveStaffView, staffShell } from "../_staff";

export const NETWORK_APPLICATION_FILTERS: Array<{
    key: string;
    label: string;
    status: NetworkApplicationStatus | "OPEN" | "ALL";
}> = [
    { key: "open", label: "Open", status: "OPEN" },
    { key: "submitted", label: "Unclaimed", status: "SUBMITTED" },
    { key: "under-review", label: "Claimed", status: "UNDER_REVIEW" },
    { key: "changes", label: "Awaiting changes", status: "CHANGES_REQUESTED" },
    { key: "approved", label: "Approved", status: "APPROVED" },
    { key: "rejected", label: "Not accepted", status: "REJECTED" },
    { key: "all", label: "Everything", status: "ALL" },
];

export type StaffNetworkData = {
    filters: Array<{ key: string; label: string }>;
    activeFilter: string;
    applications: Awaited<ReturnType<typeof listApplications>>;
    /** Applications still awaiting a decision, whatever filter is showing. */
    openCount: number;
    guilds: number;
    partners: number;
    /** For the claim/decide forms on each row. */
    csrf: string;
};

export const load: ViewLoader<StaffNetworkData> = async (
    ctx,
): Promise<ViewResult<StaffNetworkData>> => {
    const resolved = await resolveStaffView(ctx, { superuserOnly: true });
    if (!resolved.ok) return resolved.result;

    const filterKey = queryString(ctx, "filter") ?? "open";
    const filter =
        NETWORK_APPLICATION_FILTERS.find((entry) => entry.key === filterKey) ??
        NETWORK_APPLICATION_FILTERS[0]!;

    const [applications, openCount, memberCounts] = await Promise.all([
        listApplications({ status: filter.status, take: 150 }),
        Prisma.networkApplication.count({
            where: { status: { in: [...UNDECIDED_APPLICATION_STATUSES] } },
        }),
        countDirectory(),
    ]);

    return {
        kind: "view",
        envelope: {
            shell: staffShell(
                ctx,
                resolved.context,
                "Network applications - VinDevs",
                {
                    description:
                        "Superuser review queue for VinDevs network applications.",
                    navActive: "/staff/network",
                },
            ),
            data: {
                filters: NETWORK_APPLICATION_FILTERS.map((entry) => ({
                    key: entry.key,
                    label: entry.label,
                })),
                activeFilter: filter.key,
                applications,
                openCount,
                guilds:
                    memberCounts.find((entry) => entry.tier === "GUILD")?._count
                        ._all ?? 0,
                partners:
                    memberCounts.find((entry) => entry.tier === "PARTNER")
                        ?._count._all ?? 0,
                csrf: createCsrfToken(resolved.context.session.id),
            },
        },
    };
};

export default load;
