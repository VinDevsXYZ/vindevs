import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    findSkillRole,
    notifySkillApplication,
} from "@/services/SkillRoleService";
import Colours from "@/utils/Colours";
import { Prisma } from "@utils/prisma";
import { fetchDiscordMember } from "@/services/secondProfileService";
import { getGuildById } from "@/services/GuildService";
import { container } from "@sapphire/framework";
import Configuration from "@/Configuration";
import {
    loadAdmissionsConfig,
    resolveAdmissionsCategory,
} from "@/services/AdmissionsService";
import { fetchServerDirectory } from "@/services/ServerDirectoryService";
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
import {
    getSkillRoleQuestionnaire,
    normalizePracticalDrawing,
    normalizeSkillQuestionnaireAnswers,
} from "@/services/SkillRoleService/questionnaires";

const MAX_NOTE_LENGTH = 800;

const normalizeUrl = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed.length) return null;
    if (trimmed.startsWith("/api/media/") && !trimmed.includes("..")) {
        return trimmed;
    }
    try {
        const url = new URL(trimmed);
        if (url.protocol !== "http:" && url.protocol !== "https:") return null;
        return url.toString();
    } catch {
        return null;
    }
};

const isAllowedHost = (url: string, allowedHosts: string[]) => {
    if (url.startsWith("/api/media/")) return true;
    if (!allowedHosts.length) return true;
    try {
        const host = new URL(url).hostname.toLowerCase();
        return allowedHosts.some(
            (allowed) =>
                host === allowed.toLowerCase() ||
                host.endsWith(`.${allowed.toLowerCase()}`)
        );
    } catch {
        return false;
    }
};

const sanitizeNotes = (value: unknown, fallback = "") =>
    typeof value === "string"
        ? value.trim().replace(/\s+/g, " ").slice(0, MAX_NOTE_LENGTH)
        : fallback;

const sanitizeExamples = (
    input: unknown,
    allowedHosts: string[],
    allowedExtensions?: string[]
): Array<{ url: string; notes: string }> => {
    if (!Array.isArray(input)) return [];
    return input
        .map((entry) => {
            const url = normalizeUrl((entry as any)?.url);
            if (!url) return null;
            if (!isAllowedHost(url, allowedHosts)) return null;
            if (Array.isArray(allowedExtensions) && allowedExtensions.length) {
                const ext = url.split("?")[0]?.split("#")[0]?.split(".").pop()?.toLowerCase();
                if (!ext || !allowedExtensions.includes(ext)) return null;
            }
            const notes = sanitizeNotes((entry as any)?.notes);
            return { url, notes };
        })
        .filter((entry): entry is { url: string; notes: string } => Boolean(entry));
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const { guildId, skillKey, motivation, applicationData } = req.body ?? {};

    if (!skillKey || typeof skillKey !== "string") {
        return res.status(400).json({
            success: false,
            error: "Missing skill key.",
        });
    }

    const servers = await fetchServerDirectory();
    if (!servers.length) {
        return res.status(400).json({
            success: false,
            error: "No participating servers are configured yet.",
        });
    }

    const requestedGuildId = typeof guildId === "string" ? guildId.trim() : "";
    const memberGuilds = (
        await Promise.all(
            servers.map(async (guild) => {
                try {
                    const member = await fetchDiscordMember(
                        session.user.id,
                        guild.id
                    );
                    return member ? guild : null;
                } catch {
                    return null;
                }
            })
        )
    ).filter((guild): guild is (typeof servers)[number] => Boolean(guild));

    const guildPool = memberGuilds.length ? memberGuilds : servers;
    const mainServer =
        guildPool.find((guild) => guild.isMainServer) ?? guildPool[0];
    const resolvedGuild =
        guildPool.find(
            (guild) =>
                guild.id === requestedGuildId ||
                guild.slug?.toLowerCase() === requestedGuildId.toLowerCase()
        ) ?? mainServer;

    const definition = await findSkillRole(resolvedGuild.id, skillKey);
    if (!definition) {
        return res.status(404).json({
            success: false,
            error: "Skill role not found for that guild.",
        });
    }

    const existing = await Prisma.skillApplication.findFirst({
        where: {
            applicantId: session.user.id,
            skillKey,
            status: {
                in: ["Pending", "Approved"],
            },
        },
    });

    if (existing) {
        return res.status(409).json({
            success: false,
            error: existing.status === "Approved"
                ? "You already have this skill role."
                : "You already have a pending application for this skill role.",
        });
    }

    const admissionsConfig = await loadAdmissionsConfig();
    const category = resolveAdmissionsCategory(skillKey);

    const allowedLinks = admissionsConfig.allowedLinkHosts ?? [];
    const allowedImages = admissionsConfig.allowedImageHosts ?? [];
    const allowedVideos = admissionsConfig.allowedVideoHosts ?? [];
    const allowedModels = admissionsConfig.allowedModelHosts ?? [];
    const modelExtensions = ["glb", "gltf", "fbx", "obj", "stl", "ply"];
    const allowedSampleHosts = Array.from(new Set([...allowedLinks, ...allowedImages]));

    const submittedPayload =
        applicationData && typeof applicationData === "object"
            ? (applicationData as Record<string, unknown>)
            : {};
    const questionnaire = getSkillRoleQuestionnaire(skillKey);
    const questionnaireResult = normalizeSkillQuestionnaireAnswers(
        skillKey,
        submittedPayload.questionnaireAnswers
    );
    if (questionnaireResult.error) {
        return res.status(400).json({
            success: false,
            error: questionnaireResult.error,
        });
    }
    const practicalDrawing = normalizePracticalDrawing(
        submittedPayload.practicalDrawing
    );
    if (questionnaire.practicalMode === "drawing" && !practicalDrawing) {
        return res.status(400).json({
            success: false,
            error: "Complete the practical drawing test using all three layers before submitting.",
        });
    }

    const sanitizedExamples =
        category === "coding"
            ? sanitizeExamples(submittedPayload.codeExamples, allowedSampleHosts)
            : category === "modeling"
              ? sanitizeExamples(
                    submittedPayload.modelExamples,
                    allowedModels,
                    modelExtensions
                )
              : sanitizeExamples(
                    submittedPayload.workSamples,
                    skillKey === "artist" ? allowedImages : allowedSampleHosts
                );

    const outputVideoUrl =
        category === "coding"
            ? normalizeUrl(submittedPayload.outputVideoUrl)
            : null;
    if (outputVideoUrl && !isAllowedHost(outputVideoUrl, allowedVideos)) {
        return res.status(400).json({
            success: false,
            error: "Output video link is not in the list of allowed hosts.",
        });
    }

    const outputNotes = sanitizeNotes(submittedPayload.outputNotes);
    const ensurers =
        category === "coding"
            ? sanitizeNotes(submittedPayload.ensurers)
            : "";
    const modelNotes =
        category === "modeling"
            ? sanitizeNotes(submittedPayload.modelNotes)
            : "";
    const generalNotes =
        category === "general"
            ? sanitizeNotes(submittedPayload.generalNotes)
            : "";

    const requiredExamples =
        skillKey === "artist"
            ? 2
            : category === "coding"
            ? admissionsConfig.codeExampleCount
            : category === "modeling"
              ? admissionsConfig.modelExampleCount
              : admissionsConfig.generalExampleCount;

    if (sanitizedExamples.length < requiredExamples) {
        const evidenceLabel =
            skillKey === "artist" ? "image-hosted artwork" : category;
        return res.status(400).json({
            success: false,
            error: `Provide at least ${requiredExamples} ${evidenceLabel} example(s).`,
        });
    }

    if (category === "coding") {
        if (!outputVideoUrl) {
            return res.status(400).json({
                success: false,
                error: "A video demo link is required for coding applications.",
            });
        }
        if (!outputNotes || outputNotes.length < 10) {
            return res.status(400).json({
                success: false,
                error: "Explain the expected output in at least 10 characters.",
            });
        }
        if (admissionsConfig.requireEnsurers && (!ensurers || ensurers.length < 3)) {
            return res.status(400).json({
                success: false,
                error: "Provide at least one ensurer contact.",
            });
        }
    }

    if (category === "modeling" && (!modelNotes || modelNotes.length < 6)) {
        return res.status(400).json({
            success: false,
            error: "Model notes must be at least 6 characters.",
        });
    }

    if (category === "general" && (!generalNotes || generalNotes.length < 6)) {
        return res.status(400).json({
            success: false,
            error: "Role notes must be at least 6 characters.",
        });
    }

    const attachedPortfolio = await Prisma.portfolio.findFirst({
        where: {
            discordId: session.user.id,
            autoAttach: true,
            status: "Approved",
            isPublic: true,
        },
        select: {
            slug: true,
            title: true,
            tagline: true,
            focusAreas: true,
            rateCard: true,
        },
    });

    const application = await Prisma.skillApplication.create({
        data: {
            applicantId: session.user.id,
            guildId: resolvedGuild.id,
            skillKey,
            motivation:
                typeof motivation === "string" && motivation.trim().length
                    ? motivation.trim().slice(0, 4000)
                    : String(questionnaireResult.answers.contribution ?? "").slice(0, 4000),
            status: "Pending",
            applicationData: {
                category,
                memberGuilds: memberGuilds.map((guild) => ({
                    id: guild.id,
                    name: guild.name,
                })),
                examples: sanitizedExamples,
                outputVideoUrl,
                outputNotes,
                ensurers,
                modelNotes,
                generalNotes,
                questionnaire: {
                    version: questionnaire.version,
                    roleLabel: questionnaire.roleLabel,
                    practicalPrompt: questionnaire.practicalPrompt,
                    answers: questionnaireResult.answers,
                },
                practicalDrawing,
                attachedPortfolio: attachedPortfolio
                    ? {
                          id: attachedPortfolio.slug,
                          slug: attachedPortfolio.slug,
                          title: attachedPortfolio.title,
                          tagline: attachedPortfolio.tagline,
                          focusAreas: attachedPortfolio.focusAreas ?? [],
                          rateCard: attachedPortfolio.rateCard ?? null,
                      }
                    : null,
            },
        },
    });

    const baseUrl = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    const portfolioShareUrl = attachedPortfolio
        ? `${baseUrl}/portfolios/${attachedPortfolio.slug}`
        : null;

    const memberGuildLabel = memberGuilds.length
        ? memberGuilds.map((guild) => guild.name).join(", ")
        : resolvedGuild.name;

    const categoryLabel = `${category.charAt(0).toUpperCase()}${category.slice(1)}`;
    const exampleLabel =
        category === "coding"
            ? "Code examples"
            : category === "modeling"
              ? "Model examples"
              : "Work samples";

    const dmLines: string[] = [
        "Thanks for applying to the VinDevs skill network.",
        `**Skill:** ${definition.label}`,
        `**Category:** ${categoryLabel}`,
        `**${exampleLabel}:** ${sanitizedExamples.length}`,
        `**Case ID:** ${application.id}`,
        memberGuildLabel ? `**Member guilds:** ${memberGuildLabel}` : null,
        portfolioShareUrl ? `**Portfolio:** ${portfolioShareUrl}` : null,
        category === "coding"
            ? `**Output video:** ${outputVideoUrl ? "Provided" : "Missing"}`
            : null,
    ].filter(Boolean) as string[];

    runDetachedTask("Failed to send skill application DM", async () => {
        await notifySkillApplication(session.user.id, {
            title: `Application received - ${definition.label}`,
            lines: dmLines,
            footer: [
                "We will DM you once a decision is recorded.",
                attachedPortfolio
                    ? "Need to update your showcase? Edit your portfolio to trigger another review."
                    : undefined,
            ].filter(Boolean) as string[],
        });
    });

    runDetachedTask("Failed to send skill application log", async () => {
        const staffLines = [
            `Applicant: <@${session.user.id}> (${session.user.id})`,
            `Skill: ${definition.label}`,
            `Category: ${categoryLabel}`,
            `${exampleLabel}: ${sanitizedExamples.length}`,
            category === "coding"
                ? `Output video: ${outputVideoUrl ? "Provided" : "Missing"}`
                : null,
            memberGuildLabel ? `Member guilds: ${memberGuildLabel}` : null,
            portfolioShareUrl ? `Portfolio: ${portfolioShareUrl}` : null,
        ].filter(Boolean) as string[];

        const reviewUrl = Configuration.webApp.baseUrl
            ? `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/staff/admissions/${application.id}`
            : null;
        const staffHeader = new TextDisplayBuilder().setContent(
            "## New skill role application"
        );
        const staffBody = new TextDisplayBuilder().setContent(
            staffLines.map((line) => `- ${line}`).join("\n")
        );
        const staffFooter = new TextDisplayBuilder().setContent(
            `-# Case ID: ${application.id}`
        );
        const staffContainer = new ContainerBuilder().setAccentColor(
            Colours.Discord.Blurple
        );
        staffContainer
            .addTextDisplayComponents(staffHeader, staffBody)
            .addSeparatorComponents((separator) => separator.setSpacing(1))
            .addTextDisplayComponents(staffFooter);
        if (reviewUrl) {
            const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setLabel("View application")
                    .setStyle(ButtonStyle.Link)
                    .setURL(reviewUrl)
            );
            staffContainer.addActionRowComponents(actionRow);
        }

        const centralLog = await sendStaffLog(
            "applications",
            {
                components: [staffContainer],
                flags: "IsComponentsV2",
            },
            { sourceGuildId: resolvedGuild.id }
        );
        if (!centralLog.delivered) {
            for (const guild of servers) {
                const record = await getGuildById(guild.id).catch(() => null);
                if (!record?.staffChannelId) continue;
                const channel =
                    container.client.channels.cache.get(record.staffChannelId) ??
                    (await container.client.channels.fetch(record.staffChannelId));
                if (channel && typeof (channel as any).send === "function") {
                    await (channel as any).send({
                        components: [staffContainer],
                        flags: "IsComponentsV2",
                    });
                }
            }
        }
    });

    runDetachedTask(
        "Failed to record skill application engagement event",
        async () => {
            await recordEngagementEvent({
                source: "WEBSITE",
                targetKey: "skills_application",
                triggerKey: "submitted",
                userId: session.user.id,
                guildId: resolvedGuild.id,
                metadata: {
                    applicationId: application.id,
                    skillKey,
                },
            });
        }
    );

    return res.json({
        success: true,
        applicationId: application.id,
    });
}
