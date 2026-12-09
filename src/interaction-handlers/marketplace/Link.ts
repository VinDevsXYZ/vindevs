import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type ButtonInteraction } from "discord.js";
import { Prisma } from "@/utils/prisma";
import { FetchPost } from "@/services/MarketplaceService/functions/PostManager";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";
import {
    getSkillRoleLabel,
    resolveSkillRoleKey,
} from "@/services/SkillRoleService";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import Configuration from "@/Configuration";
import { getMainServer } from "@/services/GuildService";
import {
    MIDDLEMAN_HOLD_DAYS,
    MIDDLEMAN_PLATFORM_FEE_PERCENT,
    buildPolicySummaryLine,
} from "@/services/MiddlemanService/policy";
import { sendAiOpsLog } from "@/services/AiOpsLogService";
import {
    canCommitOrgToDeal,
    createDealOffer,
    DealFlowError,
} from "@/services/MiddlemanService/dealFlow";

const LINK_PREFIX = "MARKETPLACE_POST_LINK_";
const activeLinkCreations = new Set<string>();

const buildApplicantLabel = (interaction: ButtonInteraction) => {
    const tag =
        interaction.user.discriminator && interaction.user.discriminator !== "0"
            ? `${interaction.user.username}#${interaction.user.discriminator}`
            : interaction.user.username;
    const globalName = interaction.user.globalName?.trim() ?? "";
    if (globalName && globalName !== interaction.user.username) {
        return `${globalName} (${tag})`;
    }
    return tag;
};

export class ButtonHandler extends InteractionHandler {
    public constructor(
        ctx: InteractionHandler.LoaderContext,
        options: InteractionHandler.Options
    ) {
        super(ctx, {
            ...options,
            interactionHandlerType: InteractionHandlerTypes.Button,
        });
    }

    public override parse(interaction: ButtonInteraction) {
        if (!interaction.customId.startsWith(LINK_PREFIX)) {
            return this.none();
        }
        return this.some();
    }

    public async run(interaction: ButtonInteraction) {
        const postId = interaction.customId.slice(LINK_PREFIX.length);
        if (!postId) return;
        const lockKey = `${postId}:${interaction.user.id}`;
        if (activeLinkCreations.has(lockKey)) {
            await interaction.reply({
                content:
                    "Link room creation is already in progress. Check your DMs in a few seconds.",
                flags: ["Ephemeral"],
            });
            return;
        }

        try {
            activeLinkCreations.add(lockKey);
            await interaction.deferReply({ flags: ["Ephemeral"] });
            const post = await FetchPost(postId);
            if (!post || post.post_status !== "Approved") {
                await interaction.editReply({
                    content: "This listing is unavailable right now.",
                });
                return;
            }
            if (post.author_id === interaction.user.id) {
                await interaction.editReply({
                    content: "You cannot open a Link room for your own listing.",
                });
                return;
            }

            const mainServer = await getMainServer().catch(() => null);
            const targetGuildId =
                post.sourceGuildId ?? post.guildId ?? mainServer?.id ?? null;
            if (!targetGuildId) {
                await interaction.editReply({
                    content: "No guild is configured for this listing yet.",
                });
                return;
            }

            const roleCandidate = post.post_role ?? "";
            const normalizedRole = roleCandidate
                ? resolveSkillRoleKey(roleCandidate)
                : "";
            const roleLabel = normalizedRole
                ? getSkillRoleLabel(normalizedRole)
                : "Not specified";
            const applicantLabel = buildApplicantLabel(interaction);

            // Protected Deal flow: the Link button now sends an OFFER the
            // counterparty must accept. 'hiring' posts invert the roles, the
            // applicant is the developer responding to a client's job listing.
            const applicantIsDeveloper = post.post_category === "hiring";
            // Same listing, same contract: the web apply route binds an
            // org-published listing to post_org_id, so this button has to bind
            // it too. Otherwise the two entry points open two different
            // contracts for one listing and the offer dedupe (scoped on the
            // contracting party) stops collapsing them. Degrades to a personal
            // deal when the org can no longer be a party.
            const offerOrgId = (await canCommitOrgToDeal(
                post.post_org_id || null,
                post.author_id
            ))
                ? post.post_org_id
                : null;
            let createdResult: { caseId: string; created: boolean };
            try {
                const offer = await createDealOffer({
                    actorId: interaction.user.id,
                    clientId: applicantIsDeveloper
                        ? post.author_id
                        : interaction.user.id,
                    developerId: applicantIsDeveloper
                        ? interaction.user.id
                        : post.author_id,
                    guildId: targetGuildId,
                    title: post.post_title ?? "Protected deal",
                    description: [
                        `Applicant: ${applicantLabel}`,
                        roleLabel !== "Not specified"
                            ? `Requested role: ${roleLabel}`
                            : null,
                    ]
                        .filter(Boolean)
                        .join("\n"),
                    linkedPostId: post.post_id,
                    linkedPostTitle: post.post_title ?? null,
                    orgId: offerOrgId,
                    orgPartyId: offerOrgId ? post.author_id : null,
                    source: "discord_link",
                });
                createdResult = {
                    caseId: offer.caseRecord.id,
                    created: offer.created,
                };
            } catch (error) {
                if (error instanceof DealFlowError) {
                    await interaction.editReply({ content: error.message });
                    return;
                }
                throw error;
            }

            const conversationUrl = `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/cases/${encodeURIComponent(createdResult.caseId)}`;
            const listingUrl = `${Configuration.webApp.baseUrl.replace(/\/+$/, "")}/marketplace?post=${post.post_id}`;

            if (!createdResult.created) {
                await interaction.editReply({
                    content: `You already have an open deal for this listing: ${conversationUrl}`,
                });
                return;
            }

            await sendAiOpsLog({
                title: "Protected Deal Created (Discord Link Button)",
                key: `middleman-ticket:${createdResult.caseId}`,
                autoUpdate: true,
                lines: [
                    `Case ID: ${createdResult.caseId}`,
                    `Source: Discord marketplace Link button`,
                    `Post ID: ${post.post_id}`,
                    `Requester: <@${interaction.user.id}> (${interaction.user.id})`,
                    `Developer: <@${post.author_id}> (${post.author_id})`,
                    `Role: ${roleLabel}`,
                    `Guild ID: ${targetGuildId}`,
                    `Listing: ${listingUrl}`,
                    `Deal Room: ${conversationUrl}`,
                ],
            }).catch(() => null);

            const dmButtons: Array<Record<string, unknown>> = [
                {
                    type: 1,
                    components: [
                        {
                            type: 2,
                            style: 5,
                            label: "Open Listing",
                            url: listingUrl,
                        },
                        {
                            type: 2,
                            style: 5,
                            label: "Open Deal Room",
                            url: conversationUrl,
                        },
                    ],
                },
            ];

            const [developerDmSent, requesterDmSent] = await Promise.all([
                sendUserDirectMessage({
                    userId: post.author_id,
                    embed: buildStandardDmEmbed({
                        title: "Link with Developer request",
                        lines: [
                            `**Role requested:** ${roleLabel}`,
                            `**Buyer profile:** ${applicantLabel}`,
                            `**Buyer ID:** ${interaction.user.id}`,
                            `**Listing:** ${post.post_title ?? "Untitled"} (${post.post_id})`,
                            "",
                            "A protected deal room has been generated for this request.",
                            "Use the buttons below to open listing and case details.",
                        ],
                        footer: [
                            `Case ID: ${createdResult.caseId}`,
                            "Protected deal flow",
                        ],
                    }),
                    components: dmButtons,
                }).catch((error) => {
                    console.error(
                        "Failed to DM developer about Discord-linked case:",
                        error
                    );
                    return false;
                }),
                sendUserDirectMessage({
                    userId: interaction.user.id,
                    embed: buildStandardDmEmbed({
                        title: "Deal room created",
                        lines: [
                            `**Developer:** <@${post.author_id}>`,
                            `**Role requested:** ${roleLabel}`,
                            `**Listing:** ${post.post_title ?? "Untitled"} (${post.post_id})`,
                            "",
                            "VinDevs secures this protected deal through scoping, validation, and payment.",
                            "Keep all scope, validation uploads, and payment updates inside this room.",
                            "",
                            `Policy reminder: ${MIDDLEMAN_PLATFORM_FEE_PERCENT}% platform fee on protected checkouts, ${MIDDLEMAN_HOLD_DAYS}-day hold after delivery approval.`,
                        ],
                        footer: [
                            `Case ID: ${createdResult.caseId}`,
                            "Protected deal flow",
                        ],
                    }),
                    components: dmButtons,
                }).catch((error) => {
                    console.error(
                        "Failed to DM requester about Discord-linked case:",
                        error
                    );
                    return false;
                }),
            ]);

            const metadata: Record<string, unknown> = {
                applicant: applicantLabel,
                role: normalizedRole || null,
                roleLabel: normalizedRole ? roleLabel : null,
                applicantUserId: interaction.user.id,
                source: "discord",
                linkedCaseId: createdResult.caseId,
                linkedFlow: true,
            };

            await recordMarketplaceHistory(
                post.author_id,
                post.post_id,
                "linked_case_received",
                metadata
            );
            await recordMarketplaceHistory(
                interaction.user.id,
                post.post_id,
                "linked_case_created",
                metadata
            );

            const dmHint =
                developerDmSent && requesterDmSent
                    ? "Check your DMs for the room links."
                    : "Deal room created, but one or both DMs could not be delivered. Open it directly from this URL.";

            await interaction.editReply({
                content: `Link room created: ${conversationUrl}\n${dmHint}`,
            });
        } catch (error) {
            console.error("Failed to create marketplace link room:", error);
            await interaction.editReply({
                content:
                    error instanceof Error
                        ? `Failed to create Link room: ${error.message}`
                        : "Failed to create Link room.",
            });
        } finally {
            activeLinkCreations.delete(lockKey);
        }
    }
}
