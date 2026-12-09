import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { getGuildById, getMainServer } from "@/services/GuildService";
import {
    createDealOffer,
    DealFlowError,
} from "@/services/MiddlemanService/dealFlow";

const DEAL_MODELS: Record<string, string> = {
    B2C: "Business → Creator (B2C)",
    C2C: "Creator → Creator (C2C)",
    B2B: "Business → Business (B2B)",
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const { developerId, model, budgetUsd, title, summary, deadlineAt } = req.body ?? {};
    const devId = typeof developerId === "string" ? developerId.trim() : "";
    if (!/^\d{17,20}$/.test(devId)) {
        return res.status(400).json({ success: false, error: "Pick who you're hiring." });
    }
    if (devId === session.user.id) {
        return res.status(400).json({ success: false, error: "You can't hire yourself." });
    }
    const dealModel = typeof model === "string" && DEAL_MODELS[model.toUpperCase()] ? model.toUpperCase() : "C2C";
    const budget = Number(budgetUsd);
    const cleanTitle = typeof title === "string" && title.trim() ? title.trim().slice(0, 120) : "Protected deal";
    const cleanSummary = typeof summary === "string" ? summary.trim().slice(0, 2000) : "";
    const deadline = (() => {
        if (typeof deadlineAt !== "string" || !deadlineAt.trim()) return null;
        const parsed = new Date(deadlineAt);
        return Number.isFinite(parsed.getTime()) ? parsed : null;
    })();

    const mainServer = await getMainServer();
    const guildId = mainServer?.id ?? session.user.id;
    const guild = await getGuildById(guildId);
    if (!guild) {
        return res.status(400).json({ success: false, error: "No VinDevs server is available to host this deal." });
    }

    try {
        const { caseRecord, created } = await createDealOffer({
            actorId: session.user.id,
            clientId: session.user.id,
            developerId: devId,
            guildId,
            title: cleanTitle,
            description: [cleanSummary || null, `Deal model: ${DEAL_MODELS[dealModel]}`]
                .filter(Boolean)
                .join("\n"),
            budgetUsd: Number.isFinite(budget) && budget > 0 ? budget : null,
            deadlineAt: deadline,
            source: "direct_hire",
        });
        const roomUrl = `/cases/${encodeURIComponent(caseRecord.id)}`;
        return res.json({
            success: true,
            caseId: caseRecord.id,
            roomUrl,
            redirect: roomUrl,
            message: created
                ? "Offer sent, we'll let you know the moment they respond."
                : "You already have an open deal together. Continuing there.",
        });
    } catch (error) {
        if (error instanceof DealFlowError) {
            return res
                .status(error.status)
                .json({ success: false, error: error.message });
        }
        console.error("Failed to create direct-hire offer:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to send the offer. Please try again.",
        });
    }
}
