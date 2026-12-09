import { container } from "@sapphire/framework";
import { EmbedBuilder } from "discord.js";

import { Prisma } from "@utils/prisma";
import Configuration from "@/Configuration";
import type { PortfolioStatus } from "@/../generated/prisma";
import { canManageVinDevsStaff, getGuildById } from "@/services/GuildService";
import {
    hasDepartments,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { createStripePortfolioImporterCheckoutSession } from "@/services/Payments/stripe";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { resolveMarketplaceStatus } from "@/services/MarketplaceStatusService";

export const PORTFOLIO_REVIEW_ACTIONS = [
    "approve",
    "revoke",
    "request_revisions",
    "reject",
    "suspend",
    "remove",
] as const;
export type PortfolioReviewAction = (typeof PORTFOLIO_REVIEW_ACTIONS)[number];

export const normalizePortfolioReviewAction = (
    value: unknown,
): PortfolioReviewAction | null => {
    if (typeof value !== "string") return null;
    const lowered = value.toLowerCase();
    return (
        PORTFOLIO_REVIEW_ACTIONS.find((action) => action === lowered) ?? null
    );
};

/**
 * Portfolio reviews require both Marketplace and Admissions access (same bar as
 * the staff web dashboard). The review card lives in the central staff server,
 * so we check guild-agnostic access first and fall back to a snapshot resolved
 * for the interaction guild.
 */
export const canReviewPortfolio = async (
    userId: string,
    options?: {
        interactionGuildId?: string | null;
        memberRoleIds?: string[];
    },
): Promise<boolean> => {
    if (canManageVinDevsStaff(userId)) return true;

    const globalAccess = await resolveStaffAccessSnapshot(userId);
    if (
        hasDepartments(globalAccess, ["marketplace", "admissions_evaluators"])
    ) {
        return true;
    }

    const guildId = options?.interactionGuildId ?? null;
    if (guildId) {
        const guildAccess = await resolveStaffAccessSnapshot(userId, {
            guildId,
            memberRoleIds: options?.memberRoleIds ?? [],
        });
        if (
            hasDepartments(guildAccess, [
                "marketplace",
                "admissions_evaluators",
            ])
        ) {
            return true;
        }
    }

    return false;
};

const STAFF_LOG_TITLES: Record<PortfolioReviewAction, string> = {
    approve: "Approved",
    revoke: "Approval revoked",
    request_revisions: "Revisions requested",
    reject: "Rejected",
    suspend: "Suspended",
    remove: "Removed",
};

// Brand accents: mint = positive, gold = needs-action, red = negative.
const STAFF_LOG_COLORS: Record<PortfolioReviewAction, number> = {
    approve: 0x5fe3c5,
    revoke: 0xf3c061,
    request_revisions: 0xf3c061,
    reject: 0xff6b6b,
    suspend: 0xff6b6b,
    remove: 0xff6b6b,
};

const IMPORT_SOURCE_LABEL_PATTERN = /imported source site/i;
const ACTIVE_REVIEW_LOCKS = new Set<string>();
const RECENT_CREATOR_NOTIFICATIONS = new Map<string, number>();
const CREATOR_NOTIFICATION_TTL_MS = 3 * 60 * 1000;

const shouldSendCreatorNotification = (key: string) => {
    const now = Date.now();
    const expiresAt = RECENT_CREATOR_NOTIFICATIONS.get(key) ?? 0;
    if (expiresAt > now) return false;
    RECENT_CREATOR_NOTIFICATIONS.set(key, now + CREATOR_NOTIFICATION_TTL_MS);
    if (RECENT_CREATOR_NOTIFICATIONS.size > 2000) {
        for (const [entryKey, entryExpiresAt] of RECENT_CREATOR_NOTIFICATIONS) {
            if (entryExpiresAt <= now) {
                RECENT_CREATOR_NOTIFICATIONS.delete(entryKey);
            }
        }
    }
    return true;
};

const requiresImporterPayment = (
    links: Array<{ label: string; url: string }>,
) =>
    links.some((link) => {
        const label = String(link.label ?? "").trim();
        const url = String(link.url ?? "").trim();
        if (!label || !url || !/^https?:\/\//i.test(url)) return false;
        return IMPORT_SOURCE_LABEL_PATTERN.test(label);
    });

const dispatchStaffLog = async (embed: EmbedBuilder) => {
    const centralLog = await sendStaffLog("marketplace", { embeds: [embed] });
    if (centralLog.delivered) return;

    const staffGuildId = Configuration.discordApp.servers.main;
    if (!staffGuildId) return;

    try {
        const guildRecord = await getGuildById(staffGuildId);
        const staffChannelId = guildRecord?.staffChannelId;
        if (!staffChannelId) return;

        const channel =
            container.client.channels.cache.get(staffChannelId) ??
            (await container.client.channels.fetch(staffChannelId));
        if (channel && typeof (channel as any).send === "function") {
            await (channel as any).send({ embeds: [embed] });
        }
    } catch (error) {
        console.error("Failed to send staff portfolio log:", error);
    }
};

const notifyCreator = async (options: {
    portfolio: { slug: string; title: string | null; discordId: string };
    action: PortfolioReviewAction;
    note: string | null;
    reviewerId: string;
    status: PortfolioStatus;
    importerPaymentRequired?: boolean;
    checkoutUrl?: string | null;
}) => {
    const {
        portfolio,
        action,
        note,
        reviewerId,
        status,
        importerPaymentRequired = false,
        checkoutUrl,
    } = options;
    const baseUrl = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    const shareUrl = `${baseUrl}/portfolios/${portfolio.slug}`;
    const builderUrl = `${baseUrl}/portfolios/create`;
    const safeNote = note && note.trim().length ? note.trim() : null;

    try {
        if (
            action === "approve" &&
            importerPaymentRequired &&
            status === "Approved"
        ) {
            await sendUserDirectMessage({
                userId: portfolio.discordId,
                embed: buildStandardDmEmbed({
                    title: "Portfolio",
                    lines: [
                        `Your portfolio **${portfolio.title ?? "Untitled"}** is approved for publishing.`,
                        "To publish imported website portfolios, activate importer billing first.",
                        "Importer plan: **$2.99/month** (monthly)",
                        safeNote ? `Staff note: ${safeNote}` : null,
                    ].filter(Boolean) as string[],
                    footer: [
                        "Use the buttons below to finish publishing.",
                        `Reviewed by ${reviewerId}`,
                    ],
                }),
                components: [
                    {
                        type: 1,
                        components: [
                            ...(checkoutUrl
                                ? [
                                      {
                                          type: 2,
                                          style: 5,
                                          label: "Activate Importer",
                                          url: checkoutUrl,
                                      },
                                  ]
                                : []),
                            {
                                type: 2,
                                style: 5,
                                label: "Open Portfolio",
                                url: shareUrl,
                            },
                        ],
                    },
                ],
            });
            return;
        }

        if (action === "approve" && status === "Approved") {
            await sendUserDirectMessage({
                userId: portfolio.discordId,
                embed: buildStandardDmEmbed({
                    title: "Portfolio",
                    lines: [
                        `Your portfolio **${portfolio.title ?? "Untitled"}** is approved.`,
                        "Your showcase is ready for client traffic.",
                        safeNote ? `Staff note: ${safeNote}` : null,
                    ].filter(Boolean) as string[],
                    footer: [
                        "Share your public link when ready.",
                        `Reviewed by ${reviewerId}`,
                    ],
                }),
                components: [
                    {
                        type: 1,
                        components: [
                            {
                                type: 2,
                                style: 5,
                                label: "Open Portfolio",
                                url: shareUrl,
                            },
                        ],
                    },
                ],
            });
            return;
        }

        if (action === "revoke") {
            await sendUserDirectMessage({
                userId: portfolio.discordId,
                embed: buildStandardDmEmbed({
                    title: "Portfolio Approval Revoked",
                    lines: [
                        `The approval for **${portfolio.title ?? "Untitled"}** has been revoked, and it is back under staff review.`,
                        "It has been unpublished until it is approved again.",
                        safeNote ? `Reason: ${safeNote}` : null,
                    ].filter(Boolean) as string[],
                    footer: [
                        "We'll let you know once review completes.",
                        `Reviewed by ${reviewerId}`,
                    ],
                }),
                components: [
                    {
                        type: 1,
                        components: [
                            {
                                type: 2,
                                style: 5,
                                label: "Open Builder",
                                url: builderUrl,
                            },
                        ],
                    },
                ],
            });
            return;
        }

        await sendUserDirectMessage({
            userId: portfolio.discordId,
            embed: buildStandardDmEmbed({
                title: "Portfolio Needs an Update",
                lines: [
                    `We reviewed **${portfolio.title ?? "Untitled"}** and it needs another update pass before publishing.`,
                    safeNote
                        ? `Staff note: ${safeNote}`
                        : "Open your builder, apply improvements, and submit again.",
                    "You can resubmit as soon as updates are ready.",
                ],
                footer: [
                    "This keeps quality high for clients.",
                    `Reviewed by ${reviewerId}`,
                ],
            }),
            components: [
                {
                    type: 1,
                    components: [
                        {
                            type: 2,
                            style: 5,
                            label: "Open Builder",
                            url: builderUrl,
                        },
                        {
                            type: 2,
                            style: 5,
                            label: "Open Portfolio",
                            url: shareUrl,
                        },
                    ],
                },
            ],
        });
    } catch (error) {
        console.error("Failed to notify portfolio creator:", error);
    }
};

export type ReviewPortfolioInput = {
    portfolioId: string;
    action: PortfolioReviewAction;
    note?: string | null;
    reviewerId: string;
};

export type ReviewPortfolioResult =
    | { ok: false; code: number; error: string }
    | {
          ok: true;
          duplicate: boolean;
          status: PortfolioStatus;
          overallStatus: ReturnType<typeof resolveMarketplaceStatus>;
          isPublic: boolean;
          publishedAt: Date | null;
          reviewFeedback: string | null;
          importerPaymentRequired: boolean;
          importerCheckoutReady: boolean;
          portfolio: {
              id: string;
              slug: string;
              title: string | null;
              discordId: string;
          };
      };

/**
 * Applies a staff review decision to a portfolio. Shared by the staff web
 * dashboard and the Discord review card so both paths run identical status
 * transitions, creator DMs, importer billing, and staff logging. Callers are
 * responsible for authorization, this only trusts `reviewerId`.
 */
export const reviewPortfolio = async (
    input: ReviewPortfolioInput,
): Promise<ReviewPortfolioResult> => {
    const { portfolioId, action, reviewerId } = input;
    const reviewerNote =
        typeof input.note === "string" ? input.note.trim().slice(0, 750) : null;

    if (action !== "approve" && (!reviewerNote || reviewerNote.length < 4)) {
        return {
            ok: false,
            code: 400,
            error: "Add a short staff note for any non-approval action.",
        };
    }

    if (!portfolioId) {
        return { ok: false, code: 400, error: "Portfolio id is required." };
    }

    if (ACTIVE_REVIEW_LOCKS.has(portfolioId)) {
        return {
            ok: false,
            code: 429,
            error: "A review action is already processing for this portfolio.",
        };
    }
    ACTIVE_REVIEW_LOCKS.add(portfolioId);

    try {
        const portfolio = await Prisma.portfolio.findUnique({
            where: { id: portfolioId },
            include: {
                links: {
                    select: {
                        label: true,
                        url: true,
                    },
                },
            },
        });

        if (!portfolio) {
            return { ok: false, code: 404, error: "Portfolio not found." };
        }

        let status: PortfolioStatus = portfolio.status;
        let isPublic = portfolio.isPublic;
        let publishedAt = portfolio.publishedAt;
        const importerPaymentRequired = requiresImporterPayment(portfolio.links);

        if (status === "Draft") {
            return {
                ok: false,
                code: 400,
                error: "Draft portfolios must be submitted before review.",
            };
        }

        if (action === "revoke" && portfolio.status !== "Approved") {
            return {
                ok: false,
                code: 400,
                error: "Only approved portfolios can have their approval revoked.",
            };
        }

        if (action === "approve") {
            status = "Approved";
            isPublic = !importerPaymentRequired;
            publishedAt = importerPaymentRequired
                ? null
                : (publishedAt ?? new Date());
        }

        if (action === "revoke") {
            // Send it back to the queue and unpublish so a false approval is
            // corrected immediately.
            status = "PendingReview";
            isPublic = false;
            publishedAt = null;
        }

        if (action === "request_revisions") {
            status = "RevisionsRequired";
            isPublic = false;
            publishedAt = null;
        }

        if (action === "reject") {
            status = "Rejected";
            isPublic = false;
            publishedAt = null;
        }

        if (action === "suspend") {
            status = "Suspended";
            isPublic = false;
            publishedAt = null;
        }

        if (action === "remove") {
            status = "Suspended";
            isPublic = false;
            publishedAt = null;
        }

        const reviewFeedback =
            action === "approve" && importerPaymentRequired
                ? "Approved by staff. Complete the $2.99/month importer checkout in your DM to publish this portfolio."
                : reviewerNote;

        const currentFeedback = (portfolio.reviewFeedback ?? "").trim();
        const nextFeedback = (reviewFeedback ?? "").trim();
        const currentPublishedAt = portfolio.publishedAt
            ? new Date(portfolio.publishedAt).getTime()
            : 0;
        const nextPublishedAt = publishedAt
            ? new Date(publishedAt).getTime()
            : 0;
        const isDuplicateReview =
            portfolio.status === status &&
            Boolean(portfolio.isPublic) === Boolean(isPublic) &&
            currentPublishedAt === nextPublishedAt &&
            currentFeedback === nextFeedback;

        if (isDuplicateReview) {
            return {
                ok: true,
                duplicate: true,
                status: portfolio.status,
                overallStatus: resolveMarketplaceStatus(portfolio.status, {
                    reviewerId: portfolio.reviewerId,
                }),
                isPublic: portfolio.isPublic,
                publishedAt: portfolio.publishedAt,
                reviewFeedback: portfolio.reviewFeedback,
                importerPaymentRequired,
                importerCheckoutReady: false,
                portfolio: {
                    id: portfolio.id,
                    slug: portfolio.slug,
                    title: portfolio.title,
                    discordId: portfolio.discordId,
                },
            };
        }

        const updated = await Prisma.portfolio.update({
            where: { id: portfolioId },
            data: {
                status,
                isPublic,
                publishedAt,
                reviewerId,
                reviewFeedback,
                reviewedAt: new Date(),
            },
        });

        let importerCheckoutUrl: string | null = null;
        if (action === "approve" && importerPaymentRequired) {
            try {
                const checkout =
                    await createStripePortfolioImporterCheckoutSession({
                        userId: updated.discordId,
                        portfolioId: updated.id,
                        portfolioSlug: updated.slug,
                        portfolioTitle: updated.title,
                    });
                importerCheckoutUrl = checkout.url ?? null;
            } catch (error) {
                console.error(
                    "Failed to create importer checkout session:",
                    error,
                );
            }
        }

        const notifyKey = [
            updated.id,
            updated.status,
            updated.isPublic ? "public" : "private",
            reviewFeedback ?? "",
            importerCheckoutUrl ?? "",
        ].join("|");
        if (shouldSendCreatorNotification(notifyKey)) {
            await notifyCreator({
                portfolio: {
                    slug: updated.slug,
                    title: updated.title,
                    discordId: updated.discordId,
                },
                action,
                note: reviewerNote,
                reviewerId,
                status: updated.status,
                importerPaymentRequired,
                checkoutUrl: importerCheckoutUrl,
            });
        }

        const baseUrl = Configuration.webApp.baseUrl.replace(/\/+$/, "");
        const logEmbed = new EmbedBuilder()
            .setTitle(`Portfolio review - ${STAFF_LOG_TITLES[action]}`)
            .setURL(`${baseUrl}/portfolios/${updated.slug}`)
            .setColor(STAFF_LOG_COLORS[action])
            .addFields(
                {
                    name: "Creator",
                    value: `<@${portfolio.discordId}>`,
                    inline: true,
                },
                {
                    name: "Reviewer",
                    value: `<@${reviewerId}>`,
                    inline: true,
                },
                { name: "Status", value: `\`${status}\``, inline: true },
            );
        if (importerPaymentRequired) {
            logEmbed.addFields({
                name: "Importer billing",
                value: importerCheckoutUrl
                    ? "Required before publish, secure checkout link sent to the creator's DM."
                    : action === "approve"
                      ? "Required before publish, checkout link failed to generate."
                      : "Required before publish.",
            });
        }
        if (reviewFeedback) {
            logEmbed.addFields({
                name: "Note",
                value: reviewFeedback.slice(0, 1024),
            });
        }
        logEmbed.addFields({ name: "Slug", value: `\`${updated.slug}\`` });
        logEmbed.setTimestamp();
        await dispatchStaffLog(logEmbed);

        return {
            ok: true,
            duplicate: false,
            status: updated.status,
            overallStatus: resolveMarketplaceStatus(updated.status, {
                reviewerId: updated.reviewerId,
            }),
            isPublic: updated.isPublic,
            publishedAt: updated.publishedAt,
            reviewFeedback: updated.reviewFeedback,
            importerPaymentRequired,
            importerCheckoutReady: Boolean(importerCheckoutUrl),
            portfolio: {
                id: updated.id,
                slug: updated.slug,
                title: updated.title,
                discordId: updated.discordId,
            },
        };
    } finally {
        ACTIVE_REVIEW_LOCKS.delete(portfolioId);
    }
};
