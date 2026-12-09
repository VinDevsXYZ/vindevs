import type { Request, Response } from "express";
import { Prisma } from "@utils/prisma";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { container } from "@sapphire/framework";
import Configuration from "@/Configuration";
import { TicketType } from "@/../generated/prisma";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { sanitizeUserText } from "@/utils/textFilter";

const MAX_REASON_LENGTH = 500;
const MAX_EVIDENCE_LENGTH = 300;

const normalizeReason = (value: unknown) => {
    if (typeof value !== "string") return "";
    return sanitizeUserText(value).trim().slice(0, MAX_REASON_LENGTH);
};

const normalizeEvidenceUrl = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim().slice(0, MAX_EVIDENCE_LENGTH);
    if (!trimmed) return null;
    return /^https?:\/\//i.test(trimmed) ? trimmed : null;
};

const getStaffChannelCandidates = async () => {
    const configuredStaffGuildId = Configuration.discordApp.servers.main;
    const guilds = await Prisma.guild
        .findMany({
            where: { staffChannelId: { not: null } },
            select: {
                id: true,
                name: true,
                isMainServer: true,
                staffChannelId: true,
            },
        })
        .catch(() => []);

    const ordered = [...guilds].sort((a, b) => {
        if (a.id === configuredStaffGuildId) return -1;
        if (b.id === configuredStaffGuildId) return 1;
        if (a.isMainServer && !b.isMainServer) return -1;
        if (!a.isMainServer && b.isMainServer) return 1;
        return 0;
    });

    return ordered.filter(
        (entry): entry is typeof entry & { staffChannelId: string } =>
            Boolean(entry.staffChannelId)
    );
};

const dispatchPortfolioReportLog = async (content: string) => {
    const centralLog = await sendStaffLog("marketplace", { content });
    if (centralLog.delivered) return true;

    const candidates = await getStaffChannelCandidates();
    for (const candidate of candidates) {
        try {
            const channel =
                container.client.channels.cache.get(candidate.staffChannelId) ??
                (await container.client.channels.fetch(candidate.staffChannelId));
            if (channel && typeof (channel as any).send === "function") {
                await (channel as any).send({ content });
                return true;
            }
        } catch (error) {
            console.error(
                "Failed to send portfolio report to staff channel:",
                candidate.staffChannelId,
                error
            );
        }
    }
    return false;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const portfolioId = req.params.id;
    if (!portfolioId) {
        return res.status(400).json({
            success: false,
            error: "Missing portfolio id.",
        });
    }

    const reason = normalizeReason(req.body?.reason);
    const evidenceUrl = normalizeEvidenceUrl(req.body?.evidenceUrl);
    if (reason.length < 5) {
        return res.status(400).json({
            success: false,
            error: "Please provide a clear report reason (at least 5 characters).",
        });
    }

    const portfolio = await Prisma.portfolio.findUnique({
        where: { id: portfolioId },
        select: {
            id: true,
            slug: true,
            title: true,
            discordId: true,
        },
    });

    if (!portfolio) {
        return res.status(404).json({
            success: false,
            error: "Portfolio not found.",
        });
    }

    if (portfolio.discordId === session.user.id) {
        return res.status(400).json({
            success: false,
            error: "You cannot report your own portfolio.",
        });
    }

    const baseUrl = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    const portfolioUrl = `${baseUrl}/portfolios/${portfolio.slug}`;
    const ticketDescription = [
        `Portfolio ID: ${portfolio.id}`,
        `Portfolio URL: ${portfolioUrl}`,
        `Reporter: ${session.user.id}`,
        `Owner: ${portfolio.discordId}`,
        `Reason: ${reason}`,
        evidenceUrl ? `Evidence: ${evidenceUrl}` : null,
    ]
        .filter(Boolean)
        .join("\n");

    try {
        const [report, ticket] = await Prisma.$transaction([
            Prisma.portfolioReport.create({
                data: {
                    portfolioId,
                    reporterId: session.user.id,
                    reason,
                    evidenceUrl,
                },
            }),
            Prisma.ticket.create({
                data: {
                    type: TicketType.USER_REPORT,
                    title: `Portfolio report: ${portfolio.title ?? portfolio.slug}`,
                    description: ticketDescription,
                    createdById: session.user.id,
                    subjectId: portfolio.discordId,
                    assignedQueue: "portfolio-report",
                    turnOwnerId: session.user.id,
                    turnUpdatedAt: new Date(),
                },
            }),
        ]);

        const staffLogContent = [
            "Portfolio report submitted",
            `Portfolio: ${portfolio.title ?? "Untitled"} (${portfolio.id})`,
            `Reporter: <@${session.user.id}>`,
            `Owner: <@${portfolio.discordId}>`,
            `Ticket: ${ticket.id}`,
            `URL: ${portfolioUrl}`,
            `Reason: ${reason}`,
            evidenceUrl ? `Evidence: ${evidenceUrl}` : null,
        ]
            .filter(Boolean)
            .join("\n");

        await dispatchPortfolioReportLog(staffLogContent).catch((error) =>
            console.error("Failed to dispatch portfolio report log:", error)
        );

        return res.json({
            success: true,
            reportId: report.id,
            ticketId: ticket.id,
        });
    } catch (error) {
        console.error("Failed to submit portfolio report:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to submit portfolio report.",
        });
    }
}
