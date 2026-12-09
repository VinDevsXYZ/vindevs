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

type StaffApplicationQuestion = {
    id: string;
    label: string;
    type: string;
};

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
    if (typeof value !== "string") return "all";
    const normalized = value.trim().toLowerCase();
    if (normalized === "approved") return "Approved";
    if (normalized === "denied") return "Denied";
    if (normalized === "pending") return "Pending";
    return "all";
};

const escapeCsv = (value: string) => {
    if (value.includes('"')) {
        value = value.replace(/"/g, '""');
    }
    if (/[",\n]/.test(value)) {
        return `"${value}"`;
    }
    return value;
};

const toCsvRow = (cells: Array<string | number | null | undefined>) =>
    cells.map((cell) => escapeCsv(String(cell ?? ""))).join(",");

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    let guildId = resolveGuildIdFromRequest(req);
    if (!guildId) {
        guildId = await resolveDefaultGuildId(session.user.id);
    }
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guild." });
    }
    const department = resolveDepartmentKey(req.query.department);
    if (!department) {
        return res.status(400).json({ success: false, error: "Missing department." });
    }

    const access = await resolveStaffAccessSnapshot(session.user.id, { guildId });
    if (!access) {
        return res.status(403).json({ success: false, error: "Staff access required." });
    }
    const canManage =
        access.isSuperuser || hasDepartmentRank(access, department, "department_leader");
    if (!canManage) {
        return res.status(403).json({
            success: false,
            error: "Department leader access required for this team.",
        });
    }

    const status = normalizeStatus(req.query.status);

    const form = await Prisma.staffApplicationForm.findUnique({
        where: { guildId_departmentKey: { guildId, departmentKey: department } },
    });
    if (!form) {
        return res.status(404).json({ success: false, error: "Form not found." });
    }

    const questions = (Array.isArray(form.questions) ? form.questions : []) as StaffApplicationQuestion[];

    const applications = await Prisma.staffApplication.findMany({
        where: {
            guildId,
            departmentKey: department,
            ...(status === "all" ? {} : { status }),
        },
        orderBy: { createdAt: "desc" },
    });

    const questionHeaders = questions.map((question) => question.label || question.id);
    const header = toCsvRow([
        "Application ID",
        "Guild ID",
        "Department",
        "Status",
        "Applicant ID",
        "Submitted At",
        "Reviewer ID",
        "Reviewer Message",
        ...questionHeaders,
    ]);

    const rows = applications.map((application) => {
        const responses =
            application.responses && typeof application.responses === "object"
                ? (application.responses as Record<string, unknown>)
                : {};
        const answerCells = questions.map((question) => {
            const answer = responses[question.id];
            if (Array.isArray(answer)) {
                return answer.map((entry) => String(entry)).join(" | ");
            }
            return answer != null ? String(answer) : "";
        });
        return toCsvRow([
            application.id,
            application.guildId,
            application.departmentKey,
            application.status,
            application.applicantId,
            application.createdAt.toISOString(),
            application.reviewerId ?? "",
            application.reviewerMessage ?? "",
            ...answerCells,
        ]);
    });

    const csv = [header, ...rows].join("\n");
    const fileName = `staff-applications-${guildId}-${department}-${new Date()
        .toISOString()
        .slice(0, 10)}.csv`;

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    return res.send(csv);
}
