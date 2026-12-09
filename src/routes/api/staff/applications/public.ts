import type { Request, Response } from "express";
import { Prisma } from "@/utils/prisma";
import {
    HIRING_STAFF_DEPARTMENT_KEYS,
    type StaffDepartmentKey,
} from "@/services/StaffService/definitions";
import { fetchServerDirectory } from "@/services/ServerDirectoryService";

// Public careers surface: closed departments (administration, …) are never
// resolvable here, even when a stale form row exists for them.
const resolveDepartmentKey = (value: unknown): StaffDepartmentKey | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    return HIRING_STAFF_DEPARTMENT_KEYS.includes(trimmed as StaffDepartmentKey)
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

const resolveDefaultGuildId = async () => {
    const servers = await fetchServerDirectory();
    if (!servers.length) return null;
    return (servers.find((guild) => guild.isMainServer) ?? servers[0])?.id ?? null;
};

export async function GET(req: Request, res: Response) {
    let guildId = resolveGuildIdFromRequest(req);
    if (!guildId) {
        guildId = await resolveDefaultGuildId();
    }
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guild." });
    }
    const requestedDepartment =
        typeof req.query.department === "string"
            ? req.query.department.trim()
            : "";
    const department = resolveDepartmentKey(requestedDepartment);
    if (requestedDepartment && !department) {
        return res.status(404).json({
            success: false,
            error: "Applications are closed for this department.",
        });
    }
    if (department) {
        // Public endpoint: expose only what the apply form needs, never the
        // creator/updater staff ids stored on the row.
        const form = await Prisma.staffApplicationForm.findUnique({
            where: { guildId_departmentKey: { guildId, departmentKey: department } },
            select: {
                departmentKey: true,
                title: true,
                description: true,
                active: true,
                questions: true,
            },
        });
        if (!form || !form.active) {
            return res.status(404).json({
                success: false,
                error: "Applications are closed for this department.",
            });
        }
        return res.json({ success: true, form });
    }

    const forms = await Prisma.staffApplicationForm.findMany({
        where: {
            active: true,
            guildId,
            departmentKey: { in: HIRING_STAFF_DEPARTMENT_KEYS },
        },
        select: {
            departmentKey: true,
            title: true,
            description: true,
            active: true,
        },
        orderBy: { departmentKey: "asc" },
    });

    return res.json({ success: true, forms });
}
