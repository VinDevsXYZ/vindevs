import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff, getMainServer } from "@/services/GuildService";
import {
    normalizeDepartmentKey,
    normalizeRankKey,
    resolveStaffAccessSnapshot,
    type StaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    STAFF_DEPARTMENT_KEYS,
    STAFF_RANK_KEYS,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";
import {
    changeStaffRank,
    enrollStaffMember,
    removeStaffMember,
} from "@/services/StaffOSService/membership";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import { ensureStaffProfile } from "@/services/StaffOSService/profile";
import { sendStaffEnrollmentInvites } from "@/services/StaffServerService/invites";
import { invalidateSessionStaffContext } from "@/services/StaffService/sessionContext";
import Configuration from "@/Configuration";
import { Prisma } from "@/utils/prisma";

type AssignAction = "move" | "rank" | "deactivate";

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

const readString = (value: unknown): string | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
};

const isDepartmentKey = (value: string): value is StaffDepartmentKey =>
    (STAFF_DEPARTMENT_KEYS as string[]).includes(value);

const isRankKey = (value: string): value is StaffRankKey =>
    (STAFF_RANK_KEYS as string[]).includes(value);

const isLeaderOf = (
    snapshot: StaffAccessSnapshot,
    department: StaffDepartmentKey,
) =>
    snapshot.isSuperuser ||
    snapshot.departments.some(
        (entry) =>
            entry.key === department && entry.rank === "department_leader",
    );

/**
 * Replicates the StaffProfile / audit / session-cache side effects that the
 * membership helpers perform, for network-wide (guildId=null) assignment rows
 * that we update directly. The helpers themselves cannot be used for those
 * rows: they write a concrete guildId onto the assignment, silently narrowing
 * a network-wide scope down to a single guild. The concrete `guildId` here
 * only keys the per-guild StaffProfile row and the audit trail, never the
 * assignment row itself.
 */
const recordNetworkScopedChange = async (input: {
    userId: string;
    guildId: string;
    actorId: string;
    action: string;
    markPromoted: boolean;
    metadata: Record<string, unknown>;
}) => {
    const profile = await ensureStaffProfile(input.userId, input.guildId);
    if (profile) {
        await Prisma.staffProfile
            .update({
                where: {
                    userId_guildId: {
                        userId: input.userId,
                        guildId: input.guildId,
                    },
                },
                data: {
                    rankSince: new Date(),
                    ...(input.markPromoted
                        ? { lastPromotedAt: new Date() }
                        : {}),
                },
            })
            .catch(() => null);
    }
    await writeStaffAudit({
        guildId: input.guildId,
        actorId: input.actorId,
        action: input.action,
        targetId: input.userId,
        metadata: input.metadata,
    });
    invalidateSessionStaffContext(input.userId);
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }

    const actorId = session.user.id;
    const snapshot = await resolveStaffAccessSnapshot(actorId);
    const isSuperuser =
        snapshot.isSuperuser || canManageVinDevsStaff(actorId);

    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = readString(body.action) as AssignAction | null;
    if (!action || !["move", "rank", "deactivate"].includes(action)) {
        return res.status(400).json({
            success: false,
            error: "Invalid action. Expected move, rank, or deactivate.",
        });
    }

    const userId = readString(body.userId);
    if (!userId || !SNOWFLAKE_PATTERN.test(userId)) {
        return res
            .status(400)
            .json({ success: false, error: "Invalid target user ID." });
    }

    const departmentInput = readString(body.department);
    if (!departmentInput || !isDepartmentKey(departmentInput)) {
        return res
            .status(400)
            .json({ success: false, error: "Unknown source department." });
    }
    const department = departmentInput;

    if (!isSuperuser && !isLeaderOf(snapshot, department)) {
        return res.status(403).json({
            success: false,
            error: "Only superusers or that department's leader can manage its members.",
        });
    }

    const reason = readString(body.reason);

    // Parse the requested guild scope before the row lookup: the org page
    // sends each card's own guild ("" collapses to null for the network-wide
    // card), and the selection below must honour it.
    const requestedGuildId = readString(body.guildId);
    if (requestedGuildId && !SNOWFLAKE_PATTERN.test(requestedGuildId)) {
        return res
            .status(400)
            .json({ success: false, error: "Invalid guild ID." });
    }

    // Locate the active assignment: stored department strings are free text,
    // so match after fuzzy normalization instead of exact equality. When the
    // member holds the same department in several scopes, prefer the row in
    // the requested scope (null request selects the network-wide row) so we
    // never canonicalize or act on a sibling row from another guild.
    const assignments = await Prisma.staffDepartmentAssignment
        .findMany({ where: { userId, active: true } })
        .catch(() => []);
    const matching = assignments.filter(
        (entry) => normalizeDepartmentKey(entry.department ?? "") === department,
    );
    const assignment =
        matching.find(
            (entry) => (entry.guildId ?? null) === requestedGuildId,
        ) ?? matching[0];
    if (!assignment) {
        return res.status(404).json({
            success: false,
            error: "No active assignment for that user in the source department.",
        });
    }

    // A guildId=null assignment grants access to EVERY registered guild.
    // Decide this before the fallback below so that scope is preserved: the
    // membership helpers would rebind such a row to a concrete guild.
    const isNetworkScoped = assignment.guildId === null;

    // Membership helpers and the StaffProfile/audit keys require a concrete
    // guild scope; fall back through the assignment's own guild, then the
    // network home server. For network-wide rows this id only keys the
    // profile/audit records, the assignment row itself keeps guildId=null.
    const guildId =
        requestedGuildId ??
        assignment.guildId ??
        (await getMainServer())?.id ??
        Configuration.discordApp.servers.main;
    if (!guildId) {
        return res.status(400).json({
            success: false,
            error: "Could not resolve a guild scope for this change.",
        });
    }

    // Canonicalize the stored department key so the membership helpers'
    // exact-match lookups find the same row we just matched fuzzily.
    if (assignment.department !== department) {
        await Prisma.staffDepartmentAssignment
            .update({
                where: { id: assignment.id },
                data: { department },
            })
            .catch(() => null);
    }

    try {
        if (action === "deactivate") {
            const result = await removeStaffMember({
                userId,
                guildId,
                department,
                actorId,
                reason: reason ?? "Deactivated from the staff org console.",
            });
            if (!result.count) {
                return res.status(404).json({
                    success: false,
                    error: "No active assignments were deactivated.",
                });
            }
            return res.json({ success: true, action, removed: result.count });
        }

        if (action === "rank") {
            const rankInput = readString(body.rank);
            if (!rankInput || !isRankKey(rankInput)) {
                return res
                    .status(400)
                    .json({ success: false, error: "Unknown rank." });
            }

            if (isNetworkScoped) {
                // Update the row directly (never through changeStaffRank,
                // which writes a concrete guildId and would silently narrow
                // network-wide access down to one guild).
                const updated = await Prisma.staffDepartmentAssignment
                    .update({
                        where: { id: assignment.id },
                        data: { rank: rankInput, source: "native" },
                    })
                    .catch(() => null);
                if (!updated) {
                    return res.status(404).json({
                        success: false,
                        error: "The assignment disappeared before the rank change applied.",
                    });
                }
                await recordNetworkScopedChange({
                    userId,
                    guildId,
                    actorId,
                    action: "staff_enroll.change_rank",
                    markPromoted: true,
                    metadata: {
                        department,
                        from: assignment.rank,
                        to: rankInput,
                        reason: reason ?? null,
                        scope: "network",
                    },
                });
                return res.json({ success: true, action, rank: rankInput });
            }

            const updated = await changeStaffRank({
                userId,
                guildId,
                department,
                rank: rankInput,
                actorId,
                reason,
            });
            if (!updated) {
                return res.status(404).json({
                    success: false,
                    error: "The assignment disappeared before the rank change applied.",
                });
            }
            return res.json({ success: true, action, rank: rankInput });
        }

        // action === "move"
        const targetInput = readString(body.targetDepartment);
        if (!targetInput || !isDepartmentKey(targetInput)) {
            return res
                .status(400)
                .json({ success: false, error: "Unknown target department." });
        }
        const targetDepartment = targetInput;
        if (targetDepartment === department) {
            return res.status(400).json({
                success: false,
                error: "The member is already in that department.",
            });
        }
        if (!isSuperuser && !isLeaderOf(snapshot, targetDepartment)) {
            return res.status(403).json({
                success: false,
                error: "Moves require leadership of the target department as well.",
            });
        }

        const rankInput = readString(body.rank);
        if (rankInput && !isRankKey(rankInput)) {
            return res
                .status(400)
                .json({ success: false, error: "Unknown rank." });
        }
        const carriedRank =
            (rankInput as StaffRankKey | null) ??
            (assignment.rank ? normalizeRankKey(assignment.rank) : null) ??
            "trial";

        if (isNetworkScoped) {
            // Move the network-wide row in place. A remove+enroll cycle is
            // impossible here without losing scope: enrollStaffMember takes a
            // concrete guildId (StaffProfile rows are keyed per guild) and
            // would rebind the assignment to a single guild.
            const moved = await Prisma.staffDepartmentAssignment
                .update({
                    where: { id: assignment.id },
                    data: {
                        department: targetDepartment,
                        rank: carriedRank,
                        source: "native",
                        active: true,
                    },
                })
                .catch(() => null);
            if (!moved) {
                return res.status(404).json({
                    success: false,
                    error: "The assignment disappeared before the move applied.",
                });
            }
            await recordNetworkScopedChange({
                userId,
                guildId,
                actorId,
                action: "staff_enroll.move",
                markPromoted: false,
                metadata: {
                    from: department,
                    to: targetDepartment,
                    rank: carriedRank,
                    reason: reason ?? null,
                    scope: "network",
                },
            });
            // This branch bypasses enrollStaffMember (which fires its own
            // invites), so send the department-server invites here.
            // Fire-and-forget: sendStaffEnrollmentInvites never throws.
            void sendStaffEnrollmentInvites({
                userId,
                department: targetDepartment,
                actorId,
                reason: "Department move",
            });
            return res.json({
                success: true,
                action,
                department: targetDepartment,
                rank: carriedRank,
            });
        }

        // Enroll into the target department FIRST, then deactivate the
        // source: if the enroll fails the member keeps their current access
        // and the move can simply be retried, instead of being stranded with
        // no active assignment at all. Deliberately not a $transaction, the
        // membership helpers write through the global Prisma client, so a tx
        // wrapper would not actually cover their writes.
        await enrollStaffMember({
            userId,
            guildId,
            department: targetDepartment,
            rank: carriedRank,
            actorId,
            source: "native",
            reason: reason ?? `Moved from ${department}.`,
        });
        await removeStaffMember({
            userId,
            guildId,
            department,
            actorId,
            reason: reason ?? `Moved to ${targetDepartment}.`,
        });

        return res.json({
            success: true,
            action,
            department: targetDepartment,
            rank: carriedRank,
        });
    } catch (error) {
        console.error("Failed to apply staff org assignment change:", error);
        return res.status(500).json({
            success: false,
            error:
                error instanceof Error
                    ? error.message
                    : "Failed to apply the assignment change.",
        });
    }
}
