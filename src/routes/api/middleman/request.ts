import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    sendUserDirectMessage,
    buildStandardDmEmbed,
} from "@/services/MessagingService";
import { getGuildById, getMainServer } from "@/services/GuildService";
import Configuration from "@/Configuration";
import {
    MIDDLEMAN_HOLD_DAYS,
    MIDDLEMAN_PLATFORM_FEE_PERCENT,
} from "@/services/MiddlemanService/policy";
import { sendAiOpsLog } from "@/services/AiOpsLogService";
import { createDealOffer, DealFlowError } from "@/services/MiddlemanService/dealFlow";
import { recordFirstMeaningfulAction } from "@/community/telemetry";

const normalizeRole = (value: unknown) => {
    if (typeof value !== "string") return null;
    const upper = value.toUpperCase();
    return upper === "DEVELOPER" || upper === "CLIENT" ? upper : null;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const role = normalizeRole(req.body?.role);
    const counterpartyId = typeof req.body?.counterpartyId === "string"
        ? req.body.counterpartyId.trim()
        : "";
    const guildIdInput = typeof req.body?.guildId === "string" ? req.body.guildId : "";
    const summary = typeof req.body?.summary === "string"
        ? req.body.summary.trim()
        : "";

    if (!role) {
        return res.status(400).json({
            success: false,
            error: "Invalid role. Choose developer or client.",
        });
    }

    if (!counterpartyId || !/^\d{17,20}$/.test(counterpartyId)) {
        return res.status(400).json({
            success: false,
            error: "Counterparty Discord ID must be a valid snowflake.",
        });
    }

    if (!summary || summary.length < 10) {
        return res.status(400).json({
            success: false,
            error: "Project summary must be at least 10 characters.",
        });
    }

    let guildId = guildIdInput;
    if (!guildId) {
        const mainServer = await getMainServer();
        guildId = mainServer?.id ?? session.user.id;
    }

    const guild = await getGuildById(guildId);
    if (!guild) {
        return res.status(400).json({
            success: false,
            error: "Selected guild could not be found.",
        });
    }

    const developerId =
        role === "DEVELOPER" ? session.user.id : counterpartyId;
    const clientId =
        role === "CLIENT" ? session.user.id : counterpartyId;

    try {
        // Consent gate: this creates an OFFER the counterparty must accept,
        // nobody gets pulled into a live deal from a bare snowflake anymore.
        const { caseRecord: createdCase, created } = await createDealOffer({
            actorId: session.user.id,
            clientId,
            developerId,
            guildId,
            title: summary.slice(0, 120),
            description: summary,
            source: "protected_deal_request",
        });
        if (!created) {
            return res.json({
                success: true,
                caseId: createdCase.id,
                message: "You already have an open deal together.",
            });
        }

        await sendAiOpsLog({
            title: "Protected Deal Created",
            key: `middleman-ticket:${createdCase.id}`,
            autoUpdate: true,
            lines: [
                `Case ID: ${createdCase.id}`,
                `Guild: ${guild.name} (${guild.id})`,
                `Requester: <@${session.user.id}> (${session.user.id})`,
                `Counterparty: <@${counterpartyId}> (${counterpartyId})`,
                `Role Setup: ${role}`,
                `Status: ${createdCase.status}`,
                `Deal Room: ${Configuration.webApp.baseUrl}/middleman/${createdCase.id}`,
                "",
                summary.slice(0, 1000),
            ],
        }).catch(() => null);

        const conversationUrl = `${Configuration.webApp.baseUrl}/middleman/${createdCase.id}`;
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
                userId: counterpartyId,
                embed: buildStandardDmEmbed({
                    title: "Protected Deal Offer Received",
                    lines: [
                        `**Requested By:** ${session.user.username} (${session.user.id})`,
                        `**Role Setup:** ${role === "DEVELOPER" ? "Requester as Developer" : "Requester as Client"}`,
                        "",
                        "**Summary**",
                        summary,
                        "",
                        "Open the deal page to accept, ask a question, or mark yourself unavailable.",
                        `Policy: ${MIDDLEMAN_PLATFORM_FEE_PERCENT}% fee with ${MIDDLEMAN_HOLD_DAYS}-day hold after delivery approval.`,
                    ],
                    footer: [
                        `Case ID: ${createdCase.id}`,
                        "Accept or respond from the deal page. Keep DMs open.",
                    ],
                }),
                components,
            }).catch((error) =>
                console.error("Failed to DM counterparty:", error)
            ),
            sendUserDirectMessage({
                userId: session.user.id,
                embed: buildStandardDmEmbed({
                    title: "Protected Deal Offer Sent",
                    lines: [
                        `**Counterparty:** ${counterpartyId}`,
                        `**Role Setup:** ${role === "DEVELOPER" ? "You as Developer" : "You as Client"}`,
                        "",
                        "**Summary**",
                        summary,
                        "",
                        "We'll notify you the moment they respond.",
                        `Policy: ${MIDDLEMAN_PLATFORM_FEE_PERCENT}% fee with ${MIDDLEMAN_HOLD_DAYS}-day hold after delivery approval.`,
                    ],
                    footer: [
                        `Case ID: ${createdCase.id}`,
                        "You can reply to this DM to add updates for staff.",
                    ],
                }),
                components,
            }).catch((error) =>
                console.error("Failed to DM requester:", error)
            ),
        ]);

        void recordFirstMeaningfulAction({
            userId: session.user.id,
            feature: "MIDDLEMAN",
            action: "submitted_middleman_request",
            req,
            metadata: {
                caseId: createdCase.id,
                guildId,
                requesterRole: role,
            },
        }).catch((error) => {
            console.error("Failed to record VinGrowth middleman activation:", error);
        });

        return res.json({
            success: true,
            caseId: createdCase.id,
        });
    } catch (error) {
        if (error instanceof DealFlowError) {
            return res
                .status(error.status)
                .json({ success: false, error: error.message });
        }
        console.error("Failed to create middleman case:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to create protected deal.",
        });
    }
}
