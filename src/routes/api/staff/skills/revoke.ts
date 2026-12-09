import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@/utils/prisma";
import { removeSkillRoleAcrossGuilds } from "@/services/SkillRoleService";
import { sanitizeOptionalText } from "@/utils/textFilter";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    if (!canManageVinDevsStaff(session.user.id)) {
        return res.status(403).json({
            success: false,
            error: "Only superusers can revoke skill roles.",
        });
    }

    const targetId =
        typeof req.body?.userId === "string" ? req.body.userId.trim() : "";
    const skillKey =
        typeof req.body?.skillKey === "string" ? req.body.skillKey.trim() : "";

    if (!targetId || !skillKey) {
        return res.status(400).json({
            success: false,
            error: "Missing user ID or skill key.",
        });
    }

    const reason = sanitizeOptionalText(
        typeof req.body?.reason === "string" ? req.body.reason : null
    );

    try {
        await removeSkillRoleAcrossGuilds(targetId, skillKey);

        const latest = await Prisma.skillApplication.findFirst({
            where: {
                applicantId: targetId,
                skillKey,
                status: "Approved",
            },
            orderBy: { updatedAt: "desc" },
        });

        if (latest) {
            const currentData =
                latest.applicationData && typeof latest.applicationData === "object"
                    ? (latest.applicationData as Record<string, unknown>)
                    : {};
            const updatedData = {
                ...currentData,
                revokedAt: new Date().toISOString(),
                revokedBy: session.user.id,
                revokedReason: reason ?? null,
            };

            await Prisma.skillApplication.update({
                where: { id: latest.id },
                data: {
                    applicationData: updatedData,
                    assignedRoleId: null,
                },
            });
        }

        return res.json({ success: true });
    } catch (error) {
        console.error("Failed to revoke skill role:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to revoke skill role.",
        });
    }
}
