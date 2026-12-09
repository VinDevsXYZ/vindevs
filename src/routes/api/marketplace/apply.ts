import type { Request, Response } from "express";
import { Prisma } from "@utils/prisma";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import {
    sendUserDirectMessage,
    buildStandardDmEmbed,
} from "@/services/MessagingService";
import {
    getSkillRoleLabel,
    resolveSkillRoleKey,
} from "@/services/SkillRoleService";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import Configuration from "@/Configuration";
import { getMainServer } from "@/services/GuildService";
import { isHiddenGuildScopedRecord } from "@/services/GuildVisibilityService";
import { recordEngagementEvent } from "@/services/EngagementGiveawayService";
import { recordMarketplaceSignal } from "@/services/MarketplaceSignalService";
import {
    canCommitOrgToDeal,
    createDealOffer,
    DealFlowError,
} from "@/services/MiddlemanService/dealFlow";

const MAX_APPLICANT_LENGTH = 120;
const MAX_NOTE_LENGTH = 1200;

const normalizeSingleLine = (value: unknown, maxLength: number) =>
    typeof value === "string"
        ? value.trim().replace(/\s+/g, " ").slice(0, maxLength)
        : "";

const normalizeNote = (value: unknown, maxLength: number) =>
    typeof value === "string" ? value.trim().slice(0, maxLength) : "";

const buildApplicantFromSession = (
    session: ReturnType<typeof resolveSessionFromRequest>
) => {
    if (!session?.user) return "";
    const tag =
        session.user.discriminator && session.user.discriminator !== "0"
            ? `${session.user.username}#${session.user.discriminator}`
            : session.user.username;
    const globalName = session.user.globalName?.trim() ?? "";
    const preferred =
        globalName && globalName !== tag ? `${globalName} (${tag})` : tag;
    return normalizeSingleLine(preferred, MAX_APPLICANT_LENGTH);
};

const normalizeHttpUrl = (raw?: string | null) => {
    const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
    if (!trimmed) return null;
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
        const url = new URL(candidate);
        if (url.protocol !== "http:" && url.protocol !== "https:") return null;
        return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
    } catch {
        return null;
    }
};

const isLocalHost = (value: string) => {
    try {
        const host = new URL(value).hostname.toLowerCase();
        return host === "localhost" || host === "127.0.0.1" || host === "::1";
    } catch {
        return true;
    }
};

const resolvePublicBaseUrl = (req: Request) => {
    const configured = normalizeHttpUrl(Configuration.webApp.baseUrl);
    if (configured && !isLocalHost(configured)) return configured;

    const forwardedHost =
        typeof req.headers["x-forwarded-host"] === "string"
            ? req.headers["x-forwarded-host"].split(",")[0]?.trim()
            : "";
    const host = forwardedHost || req.get("host") || "";
    if (!host) return configured;

    const forwardedProto =
        typeof req.headers["x-forwarded-proto"] === "string"
            ? req.headers["x-forwarded-proto"].split(",")[0]?.trim()
            : "";
    const proto = forwardedProto || req.protocol || "https";
    const fromRequest = normalizeHttpUrl(`${proto}://${host}`);
    if (fromRequest && !isLocalHost(fromRequest)) return fromRequest;
    return configured && !isLocalHost(configured) ? configured : null;
};

const buildWebHref = (req: Request, path: string) => {
    const base = resolvePublicBaseUrl(req);
    return base ? new URL(path, base).toString() : path;
};

const buildDiscordButtonUrl = (req: Request, path: string) => {
    const base = resolvePublicBaseUrl(req);
    if (!base) return null;
    const url = new URL(path, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
};

const buildActionRow = (
    buttons: Array<{ label: string; url: string | null }>
): Array<Record<string, unknown>> | undefined => {
    const components = buttons
        .filter((button): button is { label: string; url: string } => Boolean(button.url))
        .map((button) => ({
            type: 2,
            style: 5,
            label: button.label,
            url: button.url,
        }));
    return components.length ? [{ type: 1, components }] : undefined;
};

export async function POST(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;
    const postId =
        typeof req.body?.postId === "string" ? req.body.postId.trim() : "";
    const applicantInput = normalizeSingleLine(
        req.body?.applicant,
        MAX_APPLICANT_LENGTH
    );
    const note = normalizeNote(req.body?.note, MAX_NOTE_LENGTH);
    const hiringRole =
        typeof req.body?.hiringRole === "string" ? req.body.hiringRole.trim() : "";

    if (!postId) {
        return res.status(400).json({
            success: false,
            error: "Missing postId.",
        });
    }

    try {
        const post = await Prisma.marketplacePost.findUnique({
            where: { post_id: String(postId) },
        });

        if (!post || post.post_status !== "Approved") {
            return res.status(404).json({
                success: false,
                error: "Marketplace post not found or not approved.",
            });
        }
        if (isHiddenGuildScopedRecord(post)) {
            return res.status(404).json({
                success: false,
                error: "Marketplace post not found or not approved.",
            });
        }

        if (session?.user?.id && session.user.id === post.author_id) {
            return res.status(400).json({
                success: false,
                error: "You cannot apply to your own listing.",
            });
        }

        const sessionUserId = session?.user?.id ?? null;
        const applicant = applicantInput || buildApplicantFromSession(session);
        const shouldCreateLinkedCase = true;

        if (shouldCreateLinkedCase && !sessionUserId) {
            return res.status(401).json({
                success: false,
                error: "Sign in with Discord to send a direct marketplace request.",
            });
        }

        if (shouldCreateLinkedCase && sessionUserId) {
            const mainServer = await getMainServer().catch(() => null);
            const targetGuildId = post.sourceGuildId ?? post.guildId ?? mainServer?.id ?? null;
            if (!targetGuildId) {
                return res.status(500).json({
                    success: false,
                    error: "No guild is configured for this listing yet.",
                });
            }

            const roleCandidate = hiringRole || post.post_role || "";
            const normalizedRole = roleCandidate
                ? resolveSkillRoleKey(roleCandidate)
                : "";
            const roleLabel = normalizedRole
                ? getSkillRoleLabel(normalizedRole)
                : "Not specified";
            const requesterProfile = await Prisma.userProfile
                .findUnique({
                    where: { discordId: sessionUserId },
                    select: { robloxId: true },
                })
                .catch(() => null);
            const resolvedApplicant =
                applicant ||
                normalizeSingleLine(
                    `Discord user ${session?.user?.username ?? sessionUserId}`,
                    MAX_APPLICANT_LENGTH
                );
            // A 'hiring' post is a client's job listing, the applicant is the
            // developer. Every other category: the applicant is the client.
            const applicantIsDeveloper = post.post_category === "hiring";
            const offerClientId = applicantIsDeveloper
                ? post.author_id
                : sessionUserId;
            const offerDeveloperId = applicantIsDeveloper
                ? sessionUserId
                : post.author_id;
            // A listing published by an organization contracts the
            // ORGANIZATION, not the member who happened to post it, so the
            // deal is bound to post_org_id (stamped server-side at publish)
            // with the listing owner as the org's side of it. Degrade to a
            // personal deal rather than reject the application when the org
            // can no longer be a party, a lapsed plan or a member who left is
            // not the applicant's fault, and the listing is still live.
            const listingOrgId = post.post_org_id || null;
            const offerOrgId = (await canCommitOrgToDeal(
                listingOrgId,
                post.author_id
            ))
                ? listingOrgId
                : null;

            const offerBudgetUsd = (() => {
                const raw = typeof req.body?.budgetUsd === "string"
                    ? req.body.budgetUsd
                    : typeof req.body?.budgetUsd === "number"
                    ? String(req.body.budgetUsd)
                    : "";
                const parsed = Number(raw.replace(/[$,\s]/g, ""));
                return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
            })();
            const offerDeadline = (() => {
                const raw =
                    typeof req.body?.targetDate === "string"
                        ? req.body.targetDate
                        : "";
                if (!raw.trim()) return null;
                const parsed = new Date(raw);
                if (!Number.isFinite(parsed.getTime())) return null;
                if (parsed.getTime() < Date.now() - 24 * 60 * 60 * 1000) {
                    return null;
                }
                return parsed;
            })();

            let offerResult: Awaited<ReturnType<typeof createDealOffer>>;
            try {
                offerResult = await createDealOffer({
                    actorId: sessionUserId,
                    clientId: offerClientId,
                    developerId: offerDeveloperId,
                    guildId: targetGuildId,
                    title:
                        (typeof req.body?.projectTitle === "string" &&
                            req.body.projectTitle.trim().slice(0, 120)) ||
                        post.post_title ||
                        "Protected deal",
                    description: [
                        note || null,
                        roleLabel !== "Not specified"
                            ? `Requested role: ${roleLabel}`
                            : null,
                        `Applicant: ${resolvedApplicant}`,
                        requesterProfile?.robloxId
                            ? `Applicant Roblox ID: ${requesterProfile.robloxId}`
                            : null,
                    ]
                        .filter(Boolean)
                        .join("\n"),
                    budgetUsd: offerBudgetUsd,
                    deadlineAt: offerDeadline,
                    revisionPolicy:
                        typeof req.body?.revisions === "string"
                            ? req.body.revisions.trim().slice(0, 400) || null
                            : null,
                    linkedPostId: post.post_id,
                    linkedPostTitle: post.post_title ?? null,
                    orgId: offerOrgId,
                    orgPartyId: offerOrgId ? post.author_id : null,
                    source: "marketplace_apply",
                });
            } catch (error) {
                if (error instanceof DealFlowError) {
                    return res
                        .status(error.status)
                        .json({ success: false, error: error.message });
                }
                throw error;
            }
            const createdCase = offerResult.caseRecord;
            const conversationPath = `/cases/${encodeURIComponent(createdCase.id)}`;
            const conversationUrl = buildWebHref(req, conversationPath);
            if (!offerResult.created) {
                return res.json({
                    success: true,
                    mode: "linked_case",
                    caseId: createdCase.id,
                    conversationUrl,
                    message:
                        "You already have an open deal together. Continue from there.",
                });
            }

            const metadata: Record<string, unknown> = {
                applicant,
                note: note || null,
                role: normalizedRole || null,
                roleLabel: normalizedRole ? roleLabel : null,
                applicantUserId: sessionUserId,
                source: "web",
                linkedCaseId: createdCase.id,
                linkedFlow: true,
            };

            await recordMarketplaceHistory(
                post.author_id,
                post.post_id,
                "linked_case_received",
                metadata
            );
            await recordMarketplaceHistory(
                sessionUserId,
                post.post_id,
                "linked_case_created",
                metadata
            );
            await Promise.all([
                recordMarketplaceSignal({
                    postId: post.post_id,
                    signalType: "LINKED_CASE",
                    actorId: sessionUserId,
                    metadata,
                }),
                recordMarketplaceSignal({
                    postId: post.post_id,
                    signalType: "RESPONSE",
                    actorId: sessionUserId,
                    metadata: { ...metadata, source: "linked_case" },
                }),
            ]).catch((error) =>
                console.error("Failed to record linked-case marketplace signal:", error)
            );
            void recordEngagementEvent({
                source: "WEBSITE",
                targetKey: "marketplace_application",
                triggerKey: "submitted",
                userId: sessionUserId,
                guildId: targetGuildId,
                metadata: {
                    postId: post.post_id,
                    linkedCaseId: createdCase.id,
                    mode: "linked_case",
                },
            }).catch((error) => {
                console.error("Failed to record marketplace engagement event:", error);
            });

            return res.json({
                success: true,
                mode: "linked_case",
                caseId: createdCase.id,
                conversationUrl,
                message: "Offer sent.",
            });
        }

        if (!applicant) {
            return res.status(400).json({
                success: false,
                error: "Contact information could not be resolved. Please sign in or provide a contact method.",
            });
        }

        const roleCandidate = hiringRole || post.post_role || "";
        const normalizedRole = roleCandidate
            ? resolveSkillRoleKey(roleCandidate)
            : "";
        const roleLabel = normalizedRole
            ? getSkillRoleLabel(normalizedRole)
            : "Not specified";
        const categoryLabel = post.post_category
            ? post.post_category.replace(/-/g, " ").replace(/(^|\s)\S/g, (match) => match.toUpperCase())
            : null;
        const intentLabel = post.post_category === "for-hire" ? "Hire request" : "Application";
        const listingUrl = buildDiscordButtonUrl(
            req,
            `/marketplace?post=${encodeURIComponent(post.post_id)}`
        );
        const lines: string[] = [];
        lines.push(`**${intentLabel} received**`);
        lines.push(`${post.post_title ?? "Untitled"} (ID: ${post.post_id})`);
        if (categoryLabel) lines.push(`Category: ${categoryLabel}`);
        lines.push(`Role: ${roleLabel}`);
        if (post.post_message_url) lines.push(`Discord message: ${post.post_message_url}`);
        if (listingUrl) lines.push(`Web listing: ${listingUrl}`);
        lines.push("");
        lines.push("**Contact**");
        lines.push(applicant);
        if (session?.user?.id) {
            lines.push(`Applicant ID: ${session.user.id}`);
        }
        if (note) {
            lines.push("");
            lines.push("**Message**");
            lines.push(note);
        }

        const dmSent = await sendUserDirectMessage({
            userId: post.author_id,
            embed: buildStandardDmEmbed({
                title: post.post_category === "for-hire" ? "New Hire Request" : "Marketplace Application",
                lines,
                footer: ["Reply to this DM to continue the conversation."],
            }),
        });

        if (!dmSent) {
            return res.status(500).json({
                success: false,
                error: "Failed to notify the listing owner.",
            });
        }

        const metadata: Record<string, unknown> = {
            applicant,
            note: note || null,
            role: normalizedRole || null,
            roleLabel: normalizedRole ? roleLabel : null,
            applicantUserId: session?.user?.id ?? null,
            source: "web",
        };
        await recordMarketplaceHistory(
            post.author_id,
            post.post_id,
            "application_received",
            metadata
        );
        await recordMarketplaceSignal({
            postId: post.post_id,
            signalType: "RESPONSE",
            actorId: session?.user?.id ?? null,
            metadata,
        }).catch((error) =>
            console.error("Failed to record marketplace response signal:", error)
        );
        if (session?.user?.id) {
            await recordMarketplaceHistory(
                session.user.id,
                post.post_id,
                "application_sent",
                metadata
            );
            void recordEngagementEvent({
                source: "WEBSITE",
                targetKey: "marketplace_application",
                triggerKey: "submitted",
                userId: session.user.id,
                guildId: post.sourceGuildId ?? post.guildId ?? null,
                metadata: {
                    postId: post.post_id,
                    mode: "direct_dm",
                },
            }).catch((error) => {
                console.error("Failed to record marketplace engagement event:", error);
            });
        }

        return res.json({
            success: true,
        });
    } catch (error) {
        console.error("Failed to send marketplace application:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to notify the listing owner.",
        });
    }
}
