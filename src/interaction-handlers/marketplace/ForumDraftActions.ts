import {
    InteractionHandler,
    InteractionHandlerTypes,
} from "@sapphire/framework";
import { type ButtonInteraction } from "discord.js";
import Configuration from "@/Configuration";
import {
    FORUM_EXAMPLE_BUY_PREFIX,
    FORUM_EXAMPLE_RATE_PREFIX,
    FORUM_EXAMPLE_REPORT_PREFIX,
    FORUM_SUBMIT_NO_PREFIX,
    FORUM_SUBMIT_YES_PREFIX,
    getForumDraftRecord,
    setForumDraftStatus,
    submitForumDraftToReview,
} from "@/services/AssetMarketplaceService/forumIngest";
import { sendAiOpsLog } from "@/services/AiOpsLogService";

const parseThreadId = (customId: string, prefix: string) =>
    customId.startsWith(prefix) ? customId.slice(prefix.length).trim() : "";

export class ForumDraftActionsHandler extends InteractionHandler {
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
        const customId = interaction.customId ?? "";
        if (
            customId.startsWith(FORUM_EXAMPLE_BUY_PREFIX) ||
            customId.startsWith(FORUM_EXAMPLE_REPORT_PREFIX) ||
            customId.startsWith(FORUM_EXAMPLE_RATE_PREFIX) ||
            customId.startsWith(FORUM_SUBMIT_YES_PREFIX) ||
            customId.startsWith(FORUM_SUBMIT_NO_PREFIX)
        ) {
            return this.some();
        }
        return this.none();
    }

    public async run(interaction: ButtonInteraction) {
        const customId = interaction.customId ?? "";
        if (customId.startsWith(FORUM_EXAMPLE_BUY_PREFIX)) {
            await interaction.reply({
                content:
                    "This is an example! Create a seller's license to sell your asset.",
            });
            return;
        }

        if (customId.startsWith(FORUM_EXAMPLE_REPORT_PREFIX)) {
            await interaction.reply({
                content:
                    "This is an example preview. Report actions are available after the asset is published.",
            });
            return;
        }

        if (customId.startsWith(FORUM_EXAMPLE_RATE_PREFIX)) {
            await interaction.reply({
                content:
                    "This is an example preview. Moon rating unlocks after verified payment and staff review.",
            });
            return;
        }

        if (customId.startsWith(FORUM_SUBMIT_NO_PREFIX)) {
            const threadId = parseThreadId(customId, FORUM_SUBMIT_NO_PREFIX);
            if (!threadId) {
                await interaction.reply({
                    content: "Missing forum draft identifier.",
                });
                return;
            }
            try {
                await setForumDraftStatus({
                    threadId,
                    sellerId: interaction.user.id,
                    status: "DECLINED",
                });
                await interaction.reply({
                    content:
                        "No problem. This draft was marked as not submitted. You can submit it later.",
                });
            } catch (error: any) {
                await interaction.reply({
                    content:
                        error?.message || "Unable to update this forum draft right now.",
                });
            }
            return;
        }

        if (customId.startsWith(FORUM_SUBMIT_YES_PREFIX)) {
            const threadId = parseThreadId(customId, FORUM_SUBMIT_YES_PREFIX);
            if (!threadId) {
                await interaction.reply({
                    content: "Missing forum draft identifier.",
                });
                return;
            }

            await interaction.deferReply();
            try {
                const draft = await getForumDraftRecord(threadId);
                if (!draft) {
                    await interaction.editReply(
                        "This forum draft was not found. Wait for the scanner to refresh and try again."
                    );
                    return;
                }

                const result = await submitForumDraftToReview({
                    threadId,
                    sellerId: interaction.user.id,
                });
                const listingLines = result.listingIds.map(
                    (id) =>
                        `${Configuration.webApp.baseUrl.replace(
                            /\/+$/,
                            ""
                        )}/marketplace/assets/${id}`
                );

                await sendAiOpsLog({
                    title: "Forum Draft Submitted to Review",
                    key: `forum-submit:${threadId}`,
                    autoUpdate: true,
                    lines: [
                        `Thread: ${draft.threadUrl}`,
                        `Seller: <@${interaction.user.id}> (${interaction.user.id})`,
                        `Created listings: ${result.created}`,
                        `Updated listings: ${result.updated}`,
                        `Listing IDs: ${result.listingIds.join(", ")}`,
                    ],
                }).catch(() => null);

                await interaction.editReply(
                    [
                        "Submitted. Your asset draft is now in staff review.",
                        `Listings created: ${result.created}, updated: ${result.updated}.`,
                        "",
                        ...listingLines,
                    ].join("\n")
                );
            } catch (error: any) {
                await interaction.editReply(
                    error?.message || "Failed to submit this forum draft."
                );
            }
        }
    }
}

