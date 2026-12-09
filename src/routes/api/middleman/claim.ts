import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { fetchDiscordMember } from "@/services/secondProfileService";
import { Prisma } from "@utils/prisma";
import {
    sendUserDirectMessage,
    buildStandardDmEmbed,
} from "@/services/MessagingService";
import { broadcastMiddlemanMessage } from "@/services/MiddlemanService/messaging";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { buildPolicySummaryLine } from "@/services/MiddlemanService/policy";
import Configuration from "@/Configuration";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";

const ensureStaffAccess = async (userId: string, guildId: string) => {
    if (canManageVinDevsStaff(userId)) return true;

    const member = await fetchDiscordMember(userId, guildId);
    const memberRoleIds = member
        ? member.roles.cache.map((role) => role.id)
        : [];
    const access = await resolveStaffAccessSnapshot(userId, {
        guildId,
        memberRoleIds,
    });

    return (
        hasDepartment(access, "scam_investigation") ||
        hasDepartment(access, "administration")
    );
};

export async function POST(req: Request, res: Response) {
    try {
        const session = resolveSessionFromRequest(req);
        if (!session) {
            return res.status(401).json({
                success: false,
                error: "Authentication required.",
            });
        }

        const { caseId } = req.body ?? {};
        if (!caseId || typeof caseId !== "string") {
            return res.status(400).json({
                success: false,
                error: "Missing caseId.",
            });
        }

        const existingCase = await Prisma.middlemanCase.findUnique({
            where: { id: caseId },
        });

        if (!existingCase || isHiddenGuildId(existingCase.guildId)) {
            return res.status(404).json({
                success: false,
                error: "Case not found.",
            });
        }

        const hasAccess = await ensureStaffAccess(
            session.user.id,
            existingCase.guildId
        );
        if (!hasAccess) {
            return res.status(403).json({
                success: false,
                error: "You do not have permission to claim this case.",
            });
        }

        if (
            existingCase.status !== "PENDING_MIDDLEMAN" &&
            existingCase.assignedMiddlemanId !== session.user.id
        ) {
            return res.status(409).json({
                success: false,
                error: "Case has already been claimed.",
            });
        }

        if (
            existingCase.status === "IN_REVIEW" &&
            existingCase.assignedMiddlemanId === session.user.id
        ) {
            return res.json({
                success: true,
                alreadyClaimed: true,
                caseStatus: existingCase.status,
                assignedMiddlemanId: existingCase.assignedMiddlemanId,
            });
        }

        const updatedCase = await Prisma.middlemanCase.update({
            where: { id: caseId },
            data: {
                status: "IN_REVIEW",
                paymentStatus: "SCOPING_PHASE",
                assignedMiddlemanId: session.user.id,
            },
        });

        const claimContent = [
            `Case claimed by: ${session.user.username} (${session.user.id})`,
            "Transaction phase started. VinDevs will verify scope, set the client payment amount, and track delivery.",
            buildPolicySummaryLine(),
            "If either party disputes delivery or scope, open a dispute ticket for Scam Investigation review.",
        ].join("\n");

        await Prisma.middlemanMessage
            .create({
                data: {
                    caseId: updatedCase.id,
                    authorId: session.user.id,
                    authorRole: "MIDDLEMAN",
                    content: claimContent,
                },
            })
            .catch((error) =>
                console.error("Failed to write middleman claim message:", error)
            );

        const notification = buildStandardDmEmbed({
            title: "Protected Deal Started",
            lines: [
                `**Handled by:** ${session.user.username} (${session.user.id})`,
                `**Workflow phase:** Scoping Phase`,
                "",
                "Your protected deal is now active and scope verification has started.",
                "Next steps:",
                "1) Confirm scope and terms in the deal room",
                "2) Move to Validation Phase for delivery upload",
                "3) Client completes protected checkout",
                buildPolicySummaryLine(),
            ],
            footer: [
                `Case ID: ${updatedCase.id}`,
                "Reply to this DM with updates or questions.",
            ],
        });
        const conversationUrl = `${Configuration.webApp.baseUrl.replace(
            /\/+$/,
            ""
        )}/middleman/${updatedCase.id}`;
        const components: Array<Record<string, unknown>> = [
            {
                type: 1,
                components: [
                    {
                        type: 2,
                        style: 5,
                        label: "Open Deal Room",
                        url: conversationUrl,
                    },
                ],
            },
        ];

        await Promise.all([
            sendUserDirectMessage({
                userId: updatedCase.developerId,
                embed: notification,
                components,
            }).catch((error) => console.error("Failed to DM developer:", error)),
            sendUserDirectMessage({
                userId: updatedCase.clientId,
                embed: notification,
                components,
            }).catch((error) => console.error("Failed to DM client:", error)),
        ]);

        await broadcastMiddlemanMessage({
            caseRecord: updatedCase,
            authorId: session.user.id,
            authorRole: "MIDDLEMAN",
            content: claimContent,
        }).catch((error) =>
            console.error("Failed to broadcast middleman claim update:", error)
        );

        return res.json({
            success: true,
            caseStatus: updatedCase.status,
            assignedMiddlemanId: updatedCase.assignedMiddlemanId,
        });
    } catch (error: any) {
        console.error("Failed to claim middleman case:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to claim case.",
        });
    }
}
