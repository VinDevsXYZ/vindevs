// View model for /staff/cases/robux — the Robux/Gamepass payout queue.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The access predicate is replicated verbatim rather than routed through
// evaluateStaffAccess: this page admits a config-level superuser
// (canManageVinDevsStaff) OR marketplace staff, and the shared guard's
// `departments` option does not check the former. Narrowing it to the shared
// guard would quietly lock out a superuser whose snapshot has not resolved.

import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { Prisma } from "@/utils/prisma";
import type { ViewLoader, ViewResult } from "../../_types";

export type StaffRobuxData = {
    /** False renders this page's own 403, not the shared staff one. */
    canReview: boolean;
    requests: Array<{
        id: string;
        providerId: string;
        caseId: string;
        developerId: string;
        clientId: string;
        amountUsd: number | null;
        robloxUserId: string | null;
        gamepassId: string | null;
        reason: string | null;
        createdAt: Date;
    }>;
};

const asOptionalString = (value: unknown) =>
    value == null ? null : String(value);

export const load: ViewLoader<StaffRobuxData> = async (
    ctx,
): Promise<ViewResult<StaffRobuxData>> => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: `/login/start?redirect=${encodeURIComponent(
                "/staff/cases/robux",
            )}`,
        };
    }

    const access = await resolveStaffAccessSnapshot(ctx.session.user.id);
    const canReview =
        canManageVinDevsStaff(ctx.session.user.id) ||
        hasDepartment(access, "marketplace");

    const shell = {
        title: canReview ? "Pending Robux requests" : "Robux requests",
        description: canReview
            ? "Admin review queue for case Robux/Gamepass requests."
            : undefined,
        bodyClassName: canReview ? "cases-page" : undefined,
        navActive: "/staff",
        sessionUser: ctx.sessionUser,
    };
    if (!canReview) {
        return {
            kind: "view",
            status: 403,
            envelope: { shell, data: { canReview: false, requests: [] } },
        };
    }

    const requests = await Prisma.paymentTransaction.findMany({
        where: {
            provider: "roblox",
            type: "robux_payout",
            status: "pending_review",
        },
        orderBy: { createdAt: "asc" },
        take: 100,
    });

    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                canReview: true,
                requests: requests.map((request) => {
                    const metadata =
                        request.metadata &&
                        typeof request.metadata === "object" &&
                        !Array.isArray(request.metadata)
                            ? request.metadata
                            : {};
                    return {
                        id: request.id,
                        providerId: request.providerId,
                        caseId:
                            typeof metadata.caseId === "string"
                                ? metadata.caseId
                                : "",
                        developerId:
                            typeof metadata.developerId === "string"
                                ? metadata.developerId
                                : request.userId,
                        clientId:
                            typeof metadata.clientId === "string"
                                ? metadata.clientId
                                : "",
                        amountUsd: request.amountUsd,
                        robloxUserId: asOptionalString(metadata.robloxUserId),
                        gamepassId: asOptionalString(
                            metadata.createdGamepassId,
                        ),
                        reason: asOptionalString(metadata.reason),
                        createdAt: request.createdAt,
                    };
                }),
            },
        },
    };
};

export default load;
