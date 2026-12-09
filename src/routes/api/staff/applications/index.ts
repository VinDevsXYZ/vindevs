import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    hasDepartmentRank,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import {
    STAFF_DEPARTMENT_KEYS,
    type StaffDepartmentKey,
} from "@/services/StaffService/definitions";
import { Prisma } from "@/utils/prisma";
import { fetchServerDirectory } from "@/services/ServerDirectoryService";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";

const resolveDepartmentKey = (value: unknown): StaffDepartmentKey | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    return STAFF_DEPARTMENT_KEYS.includes(trimmed as StaffDepartmentKey)
        ? (trimmed as StaffDepartmentKey)
        : null;
};

const resolveGuildId = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
};

const resolveGuildIdFromRequest = (req: Request) => {
    const direct = resolveGuildId(req.query.guildId ?? req.query.guild);
    if (direct) return direct;
    const referer = req.get("referer");
    if (!referer) return null;
    try {
        const url = new URL(referer);
        return (
            resolveGuildId(url.searchParams.get("guildId")) ??
            resolveGuildId(url.searchParams.get("guild"))
        );
    } catch {
        return null;
    }
};

const resolveDefaultGuildId = async (userId: string) => {
    const servers = await fetchServerDirectory();
    if (!servers.length) return null;
    const access = await resolveStaffAccessSnapshot(userId);
    if (!access) {
        return (servers.find((guild) => guild.isMainServer) ?? servers[0])?.id ?? null;
    }
    const leaderGuildIds = new Set(
        access.departments
            .filter((dept) => dept.rank === "department_leader" && dept.guildId)
            .map((dept) => dept.guildId as string)
    );
    const eligible = access.isSuperuser
        ? servers
        : leaderGuildIds.size > 0
          ? servers.filter((guild) => leaderGuildIds.has(guild.id))
          : servers;
    return (eligible.find((guild) => guild.isMainServer) ?? eligible[0])?.id ?? null;
};

const normalizeStatus = (value: unknown) => {
    if (typeof value !== "string") return "Pending";
    const normalized = value.trim().toLowerCase().replace(/[\s_-]/g, "");
    if (normalized === "all") return "all";
    if (normalized === "approved") return "Approved";
    if (normalized === "denied") return "Denied";
    if (normalized === "underreview" || normalized === "review") {
        return "UnderReview";
    }
    if (normalized === "interview") return "Interview";
    if (normalized === "withdrawn") return "Withdrawn";
    if (normalized === "decided") return "decided";
    return "Pending";
};

const ensureLeader = async (
    req: Request,
    res: Response,
    guildId: string,
    department: StaffDepartmentKey
) => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({ success: false, error: "Authentication required." });
        return null;
    }
    const access = await resolveStaffAccessSnapshot(session.user.id, { guildId });
    if (!access) {
        res.status(403).json({ success: false, error: "Staff access required." });
        return null;
    }
    const canManage =
        access.isSuperuser || hasDepartmentRank(access, department, "department_leader");
    if (!canManage) {
        res.status(403).json({
            success: false,
            error: "Department leader access required for this team.",
        });
        return null;
    }
    return { session, access };
};

export async function GET(req: Request, res: Response) {
    let guildId = resolveGuildIdFromRequest(req);
    const department = resolveDepartmentKey(req.query.department);
    if (!department) {
        return res.status(400).json({ success: false, error: "Missing department." });
    }
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }
    if (!guildId) {
        guildId = await resolveDefaultGuildId(session.user.id);
    }
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guild." });
    }
    const auth = await ensureLeader(req, res, guildId, department);
    if (!auth) return;

    const status = normalizeStatus(req.query.status);
    const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
    const limit = Number.isFinite(limitRaw)
        ? Math.max(1, Math.min(200, Math.floor(limitRaw)))
        : 50;

    const applications = await Prisma.staffApplication.findMany({
        where: {
            guildId,
            departmentKey: department,
            ...(status === "all"
                ? {}
                : status === "decided"
                  ? { status: { in: ["Approved", "Denied"] } }
                  : { status }),
        },
        orderBy: { createdAt: "desc" },
        take: limit,
    });

    const noteRows = applications.length
        ? await Prisma.staffApplicationNote
              .findMany({
                  where: {
                      applicationId: {
                          in: applications.map((application) => application.id),
                      },
                  },
                  select: { applicationId: true },
              })
              .catch(() => [])
        : [];
    const noteCounts = new Map<string, number>();
    noteRows.forEach((note) => {
        noteCounts.set(
            note.applicationId,
            (noteCounts.get(note.applicationId) ?? 0) + 1,
        );
    });

    return res.json({
        success: true,
        applications: applications.map((application) => ({
            ...application,
            noteCount: noteCounts.get(application.id) ?? 0,
            overallStatus: resolveMarketplaceStatus(application.status, {
                reviewerId: application.reviewerId,
            }),
        })),
    });
}
