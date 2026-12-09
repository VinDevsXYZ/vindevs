import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

/**
 * Decides whether a user may act on a marketplace review card.
 *
 * Review cards are routed to the central staff server, so a reviewer whose
 * `marketplace` department is scoped to the *source* guild would be filtered
 * out of a naively guild-scoped snapshot and wrongly denied.
 *
 * `resolveStaffAccessSnapshot` lifts guild scoping inside the staff server
 * itself, which covers the common case. The source-guild fallback below still
 * matters for cards that landed in a community review channel (no staff server
 * registered) and for posts whose `sourceGuildId` differs from the channel they
 * are reviewed in.
 */
export const canReviewMarketplaceListing = async (
    userId: string,
    options: {
        interactionGuildId?: string | null;
        routeGuildId?: string | null;
        memberRoleIds?: string[];
    },
): Promise<boolean> => {
    const {
        interactionGuildId = null,
        routeGuildId = null,
        memberRoleIds = [],
    } = options;

    const primaryGuildId = interactionGuildId ?? routeGuildId ?? null;
    const access = await resolveStaffAccessSnapshot(userId, {
        guildId: primaryGuildId,
        memberRoleIds,
    });
    if (hasDepartment(access, "marketplace", { guildId: primaryGuildId })) {
        return true;
    }

    if (routeGuildId && routeGuildId !== primaryGuildId) {
        const routeAccess = await resolveStaffAccessSnapshot(userId, {
            guildId: routeGuildId,
        });
        if (hasDepartment(routeAccess, "marketplace", { guildId: routeGuildId })) {
            return true;
        }
    }

    return false;
};
