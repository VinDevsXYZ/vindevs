/**
 * CE audit trail.
 *
 * Records who did what to which CE object. Stores the actor id, the action and
 * a human summary, no IP address, no user agent, no request fingerprint. The
 * question this table exists to answer is "who decided this", and none of that
 * extra material helps answer it.
 */

import { Prisma } from "@/utils/prisma";

export type CeAuditEntity =
    | "event"
    | "trigger"
    | "request"
    | "submission"
    | "vote"
    | "giveaway"
    | "entry"
    | "award"
    | "privacy";

export type CeAuditInput = {
    actorId: string;
    action: string;
    entityType: CeAuditEntity;
    entityId?: string | null;
    summary: string;
    data?: Record<string, unknown> | null;
};

/**
 * Audit writes never block the action they describe: a failed log line is worth
 * a warning, not a rolled-back publish.
 */
export const writeCeAudit = async (input: CeAuditInput) => {
    try {
        await Prisma.ceAuditLog.create({
            data: {
                actorId: input.actorId,
                action: input.action,
                entityType: input.entityType,
                entityId: input.entityId ?? null,
                summary: input.summary.slice(0, 500),
                dataJson: (input.data ?? null) as never,
            },
        });
    } catch (error) {
        console.warn("[ce] audit write failed", input.action, error);
    }
};

export const listCeAudit = async (
    filter: { entityType?: CeAuditEntity; entityId?: string; actorId?: string },
    limit = 50,
) => {
    const where: Record<string, unknown> = {};
    if (filter.entityType) where.entityType = filter.entityType;
    if (filter.entityId) where.entityId = filter.entityId;
    if (filter.actorId) where.actorId = filter.actorId;

    return Prisma.ceAuditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: Math.min(Math.max(limit, 1), 200),
    });
};
