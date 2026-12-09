import Colours from "@utils/Colours";
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
} from "discord.js";
import { FetchInfraction } from "../../Infractions/modules/FetchInfraction";
import { type Infraction } from "../../Infractions/types";
import { buildEvidenceLines } from "../../utils/evidence";
import { container } from "@sapphire/framework";
import { findIdentitySnapshotNear } from "@/services/UserIdentitySnapshotService";

export type InfractionEmbedConfig = {
    infractionType?: Infraction;
    titleOverride?: string;
    colorOverride?: number;
    includeFooter?: boolean;
};

// Infractions form ONE unified VinDevs banner across the network, so the copy
// references VinDevs regardless of which guild issued the action.
const infractionActionCopy: Record<Infraction, string> = {
    BAN: "banned from VinDevs",
    SOFTBAN: "softbanned from VinDevs",
    KICK: "kicked from VinDevs",
    MUTE: "muted in VinDevs",
    WARN: "warned in VinDevs",
};

const APPEALS_URL = "https://www.vindevs.xyz/appeals";

/**
 * A one-click "Appeal this action" link button for the infraction DM, deep-linking
 * to the central VinDevs appeals page pre-filled with the infraction reference.
 */
export const buildInfractionAppealRow = (infractionId: string) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel("Appeal this action")
            .setURL(
                `${APPEALS_URL}?type=moderation&reference=${encodeURIComponent(
                    infractionId
                )}`
            )
    );

export default async function buildInfractionEmbed(
    infractionId: string,
    config?: InfractionEmbedConfig
) {
    try {
        const prismaInfraction = await FetchInfraction(infractionId);
        if (!prismaInfraction) {
            throw new Error("Could not fetch infraction.");
        }

        const client = container.client;
        const moderatorProfile = await client.users.fetch(
            prismaInfraction.infractionAuthorId
        );

        const actionCopy =
            (prismaInfraction.infractionType &&
                infractionActionCopy[
                    prismaInfraction.infractionType as Infraction
                ]) ||
            "actioned in VinDevs";

        const issuedAt = Math.floor(
            Number(prismaInfraction.issuedTimestamp) / 1000
        );
        const expiresAt = prismaInfraction.endTimestamp
            ? Math.floor(Number(prismaInfraction.endTimestamp) / 1000)
            : null;

        const evidenceLines = buildEvidenceLines(prismaInfraction);
        const moderatorSnapshot = await findIdentitySnapshotNear(
            moderatorProfile.id,
            Number(prismaInfraction.issuedTimestamp)
        ).catch(() => null);

        const embed = new EmbedBuilder()
            .setColor(config?.colorOverride ?? Colours.Red.Candy_Apple)
            .setTitle(config?.titleOverride ?? "Moderation Notice")
            .setDescription(
                [
                    `You have been **${actionCopy}**.`,
                    prismaInfraction.infractionReason ??
                        "`<No reason provided>`",
                ].join("\n\n")
            )
            .addFields(
                {
                    name: "Issued By",
                    value: `${moderatorProfile.tag} (${moderatorProfile.id})`,
                    inline: false,
                },
                {
                    name: "Timeline",
                    value: [
                        `Issued: <t:${issuedAt}:F>`,
                        expiresAt
                            ? `Expires: <t:${expiresAt}:F> (<t:${expiresAt}:R>)`
                            : "Expires: Not scheduled",
                    ].join("\n"),
                    inline: false,
                }
            );

        if (evidenceLines.length > 0) {
            embed.addFields({
                name: "Evidence",
                value: evidenceLines.join("\n"),
                inline: false,
            });
        }

        embed.addFields({
            name: "Reference",
            value: [
                prismaInfraction.infractionId,
                `Appeal: ${APPEALS_URL}?type=moderation&reference=${encodeURIComponent(
                    prismaInfraction.infractionId
                )}`,
            ].join("\n"),
            inline: false,
        });

        embed.setThumbnail(
            moderatorSnapshot?.avatarUrl ??
                moderatorProfile.displayAvatarURL({ extension: "png", size: 256 })
        );

        if (config?.includeFooter !== false) {
            embed.setFooter({
                text: "If you believe this was issued in error, submit an appeal with the reference ID.",
            });
        }

        return embed;
    } catch (e) {
        console.error("Failed to generate infraction embed:", e);
        return null;
    }
}
