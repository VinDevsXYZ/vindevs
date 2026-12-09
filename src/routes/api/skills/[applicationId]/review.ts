import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    findSkillRole,
    isSkillReviewer,
    assignSkillRoleAcrossGuilds,
    notifySkillApplication,
    removeSkillRoleAcrossGuilds,
} from "@/services/SkillRoleService";
import { Prisma } from "@utils/prisma";
import { getGuildById, canManageVinDevsStaff } from "@/services/GuildService";
import { container } from "@sapphire/framework";
import { isAdmissionsEvaluator } from "@/services/AdmissionsService";
import {
    sendUserDirectMessage,
    buildStandardDmEmbed,
} from "@/services/MessagingService";
import type { APIEmbed } from "discord.js";
import { fetchServerDirectory } from "@/services/ServerDirectoryService";
import Configuration from "@/Configuration";
import Colours from "@/utils/Colours";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    TextDisplayBuilder,
} from "discord.js";
import { recordEngagementEvent } from "@/services/EngagementGiveawayService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { runDetachedTask } from "@/utils/backgroundTask";

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const applicationId = req.params.applicationId;
    const { action, message } = req.body ?? {};

    if (!applicationId) {
        return res.status(400).json({ success: false, error: "Missing applicationId." });
    }

    if (action !== "approve" && action !== "deny") {
        return res.status(400).json({ success: false, error: "Invalid action. Use approve or deny." });
    }

    const application = await Prisma.skillApplication.findUnique({
        where: { id: applicationId },
    });

    if (!application) {
        return res.status(404).json({ success: false, error: "Application not found." });
    }

    const definition = await findSkillRole(
        application.guildId,
        application.skillKey
    );
    if (!definition) {
        return res.status(400).json({ success: false, error: "Skill definition not found." });
    }

    const guildRecord = await getGuildById(application.guildId);

    const reviewerHasAccess =
        canManageVinDevsStaff(session.user.id) ||
        (await isAdmissionsEvaluator(session.user.id)) ||
        (await isSkillReviewer(session.user.id, application.guildId));
    if (!reviewerHasAccess) {
        return res.status(403).json({ success: false, error: "You are not permitted to review this application." });
    }

    if (application.status !== "Pending") {
        return res.status(409).json({ success: false, error: "Application has already been reviewed." });
    }

    const reviewerMessage = typeof message === "string" && message.trim().length ? message.trim() : undefined;

    try {
        let reviewerNotificationEmbed: APIEmbed | null = null;
        let applicantNotification:
            | {
                  title: string;
                  lines: string[];
              }
            | null = null;

        if (action === "approve") {
            const assignments = await assignSkillRoleAcrossGuilds(
                application.applicantId,
                application.skillKey
            );
            await Prisma.skillApplication.update({
                where: { id: application.id },
                data: {
                    status: "Approved",
                    reviewerId: session.user.id,
                    reviewerMessage,
                    assignedRoleId: assignments[0]?.roleId ?? null,
                    approvedAt: new Date(),
                },
            });
            const assignmentCount = assignments.length;
            const approvalLines: string[] = [
                "Your application has been approved.",
                `**Skill:** ${definition.label}`,
                `**Network:** ${guildRecord?.name ?? application.guildId}`,
                `**Roles granted:** ${
                    assignmentCount
                        ? `${assignmentCount} guild${assignmentCount === 1 ? "" : "s"}`
                        : "Pending (join a server to receive the role)"
                }`,
            ];
            if (reviewerMessage) {
                approvalLines.push("", `**Reviewer notes:** ${reviewerMessage}`);
            }
            approvalLines.push(
                "",
                "If you do not see the role yet, make sure you are in a server."
            );
            applicantNotification = {
                title: `Approved - ${definition.label}`,
                lines: approvalLines,
            };
            reviewerNotificationEmbed = buildStandardDmEmbed({
                title: "Decision sent",
                lines: [
                    "Status: Approved",
                    `Skill: ${definition.label}`,
                    `Applicant: <@${application.applicantId}>`,
                    reviewerMessage ? `Notes: ${reviewerMessage}` : null,
                ].filter((line): line is string => Boolean(line)),
                footer: ["The applicant has been notified."],
            });
        } else {
            await Prisma.skillApplication.update({
                where: { id: application.id },
                data: {
                    status: "Denied",
                    reviewerId: session.user.id,
                    reviewerMessage,
                    assignedRoleId: null,
                    approvedAt: null,
                },
            });
            const denialLines: string[] = [
                "Thanks for applying. This time we could not approve your request.",
                `**Skill:** ${definition.label}`,
                `**Network:** ${guildRecord?.name ?? application.guildId}`,
            ];
            if (reviewerMessage) {
                denialLines.push("", `**Reviewer notes:** ${reviewerMessage}`);
            }
            denialLines.push(
                "",
                "You can update your portfolio and reapply at any time."
            );
            applicantNotification = {
                title: `Update - ${definition.label}`,
                lines: denialLines,
            };
            await removeSkillRoleAcrossGuilds(application.applicantId, application.skillKey);
            reviewerNotificationEmbed = buildStandardDmEmbed({
                title: "Decision sent",
                lines: [
                    "Status: Denied",
                    `Skill: ${definition.label}`,
                    `Applicant: <@${application.applicantId}>`,
                    reviewerMessage ? `Notes: ${reviewerMessage}` : null,
                ].filter((line): line is string => Boolean(line)),
                footer: ["The applicant has been notified."],
            });
        }

        if (applicantNotification) {
            runDetachedTask("Failed to send skill decision DM", async () => {
                await notifySkillApplication(application.applicantId, applicantNotification!);
            });
        }

        if (reviewerNotificationEmbed) {
            runDetachedTask(
                "Failed to DM reviewer confirmation",
                async () => {
                    await sendUserDirectMessage({
                        userId: session.user.id,
                        embed: reviewerNotificationEmbed!,
                    });
                }
            );
        }

        runDetachedTask("Failed to log skill decision", async () => {
            const reviewUrl = Configuration.webApp.baseUrl
                ? `${Configuration.webApp.baseUrl.replace(
                      /\/+$/,
                      ""
                  )}/staff/admissions/${application.id}`
                : null;
            const logLines = [
                `Status: ${action === "approve" ? "Approved" : "Denied"}`,
                `Skill: ${definition.label}`,
                `Applicant: <@${application.applicantId}>`,
                `Reviewer: <@${session.user.id}>`,
                reviewerMessage ? `Notes: ${reviewerMessage}` : null,
            ].filter(Boolean) as string[];
            const logHeader = new TextDisplayBuilder().setContent(
                `## Skill decision - ${definition.label}`
            );
            const logBody = new TextDisplayBuilder().setContent(
                logLines.map((line) => `- ${line}`).join("\n")
            );
            const logFooter = new TextDisplayBuilder().setContent(
                `-# Case ID: ${application.id}`
            );
            const accent =
                action === "approve"
                    ? Colours.Green.Chartreuse
                    : Colours.Red.Candy_Apple;
            const logContainer = new ContainerBuilder().setAccentColor(accent);
            logContainer
                .addTextDisplayComponents(logHeader, logBody)
                .addSeparatorComponents((separator) => separator.setSpacing(1))
                .addTextDisplayComponents(logFooter);
            if (reviewUrl) {
                const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
                    new ButtonBuilder()
                        .setLabel("View application")
                        .setStyle(ButtonStyle.Link)
                        .setURL(reviewUrl)
                );
                logContainer.addActionRowComponents(actionRow);
            }

            const centralLog = await sendStaffLog(
                "applications",
                {
                    components: [logContainer],
                    flags: "IsComponentsV2",
                },
                { sourceGuildId: application.guildId }
            );
            if (!centralLog.delivered) {
                const servers = await fetchServerDirectory();
                for (const guild of servers) {
                    const record = await getGuildById(guild.id).catch(() => null);
                    if (!record?.staffChannelId) continue;
                    const channel =
                        container.client.channels.cache.get(record.staffChannelId) ??
                        (await container.client.channels.fetch(record.staffChannelId));
                    if (channel && typeof (channel as any).send === "function") {
                        await (channel as any).send({
                            components: [logContainer],
                            flags: "IsComponentsV2",
                        });
                    }
                }
            }
        });

        if (action === "approve") {
            runDetachedTask(
                "Failed to record skill approval engagement event",
                async () => {
                    await recordEngagementEvent({
                        source: "WEBSITE",
                        targetKey: "skills_application",
                        triggerKey: "approved",
                        userId: application.applicantId,
                        guildId: application.guildId,
                        metadata: {
                            applicationId: application.id,
                            skillKey: application.skillKey,
                        },
                    });
                }
            );
        }

        return res.json({ success: true });
    } catch (error) {
        console.error("Skill review error:", error);
        return res.status(500).json({ success: false, error: "Failed to process skill decision." });
    }
}
