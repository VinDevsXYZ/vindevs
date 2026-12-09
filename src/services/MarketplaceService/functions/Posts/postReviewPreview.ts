import { container } from "@sapphire/framework";
import type { GuildTextBasedChannel } from "discord.js";

import GenerateStaffPreview from "./GenerateStaffPreview";
import { resolveReviewChannelId } from "@/services/MarketplaceService/config";
import { recordMarketplaceHistory } from "@/services/MarketplaceService/userData";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";

export type MarketplaceReviewDestination = "central" | "guild" | "none";

export type PostMarketplaceReviewResult = {
    delivered: boolean;
    destination: MarketplaceReviewDestination;
    channelId: string | null;
    messageId: string | null;
    reason?: string;
};

/**
 * Posts the staff review card (Approve / Request Revisions / Reject) for a
 * marketplace listing into the **central** staff server marketplace channel.
 *
 * Marketplace approvals used to be fragmented across every source guild's own
 * review channel. This routes them to a single place. The per-guild review
 * channel is only used as a fallback when no staff server is registered yet,
 * so networks that haven't run `/staffserver register` keep working.
 *
 * Whichever destination succeeds, a `review_posted` history entry is recorded
 * with the channel + message id so the card can be cleaned up on decision
 * (see `clearMarketplaceReviewMessages`), regardless of whether the reviewer
 * acts from Discord or the staff web dashboard.
 */
export const postMarketplaceReviewPreview = async (options: {
    postId: string;
    authorId: string;
    /** Guild the listing originated from, used for log attribution and as the
     *  fallback review destination. */
    sourceGuildId?: string | null;
    /** Free-form label stored on the history entry (e.g. "submit", "web"). */
    source?: string;
}): Promise<PostMarketplaceReviewResult> => {
    const { postId, authorId, sourceGuildId = null, source } = options;

    const preview = await GenerateStaffPreview(postId);
    if (!preview) {
        return {
            delivered: false,
            destination: "none",
            channelId: null,
            messageId: null,
            reason: "preview_failed",
        };
    }

    const recordReviewPosted = async (
        channelId: string,
        messageId: string,
        destination: MarketplaceReviewDestination,
    ) => {
        await recordMarketplaceHistory(authorId, postId, "review_posted", {
            channelId,
            messageId,
            guildId: sourceGuildId,
            source: source ?? null,
            destination,
        });
    };

    // 1) Central staff server marketplace APPROVALS channel, this is the
    // actionable review queue, kept separate from general marketplace logs.
    const central = await sendStaffLog(
        "marketplaceApprovals",
        {
            components: [preview],
            flags: "IsComponentsV2",
        },
        { sourceGuildId },
    );
    if (central.delivered && central.channelId && central.messageId) {
        await recordReviewPosted(
            central.channelId,
            central.messageId,
            "central",
        );
        return {
            delivered: true,
            destination: "central",
            channelId: central.channelId,
            messageId: central.messageId,
        };
    }

    // 2) Fallback: the source guild's own review channel (pre-registration).
    if (sourceGuildId) {
        try {
            const reviewChannelId = await resolveReviewChannelId(sourceGuildId);
            if (reviewChannelId) {
                const reviewChannel =
                    container.client.channels.cache.get(reviewChannelId) ??
                    (await container.client.channels
                        .fetch(reviewChannelId)
                        .catch(() => null));
                if (reviewChannel && reviewChannel.isTextBased()) {
                    const message = await (
                        reviewChannel as GuildTextBasedChannel
                    ).send({
                        components: [preview],
                        flags: "IsComponentsV2",
                    });
                    await recordReviewPosted(
                        reviewChannelId,
                        message.id,
                        "guild",
                    );
                    return {
                        delivered: true,
                        destination: "guild",
                        channelId: reviewChannelId,
                        messageId: message.id,
                    };
                }
            }
        } catch (error) {
            console.error(
                "Failed to post marketplace review to source guild fallback:",
                error,
            );
        }
    }

    return {
        delivered: false,
        destination: "none",
        channelId: null,
        messageId: null,
        reason: central.reason ?? "unconfigured",
    };
};
