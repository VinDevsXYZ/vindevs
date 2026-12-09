/* Dependencies */
import { container } from "@sapphire/framework";
import { EmbedBuilder } from "discord.js";
import { resolveGuildChannelId } from "@/services/GuildService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { Prisma } from "@/utils/prisma";
import { FetchInfraction } from "./FetchInfraction";

/* Functions */
import { Modlog } from "../../Generators/containers/ModerationLog";

type ModlogPayload =
    | string
    | EmbedBuilder
    | { embed: EmbedBuilder; files?: any[] };

const auditInfractionLogDelivery = async (
    infractionId: string,
    guildId: string | null,
    delivered: boolean,
    error?: unknown,
    centralChannelId?: string | null
) => {
    const infraction = await FetchInfraction(infractionId).catch(() => null);
    if (!infraction) return;
    await Prisma.staffAuditLog
        .create({
            data: {
                guildId: guildId ?? "global",
                actorId: infraction.infractionAuthorId,
                action: `moderation.${infraction.infractionType.toLowerCase()}.modlog_${
                    delivered ? "delivered" : "failed"
                }`,
                targetId: infraction.infractionRecipientId,
                metadata: JSON.stringify({
                    infractionId,
                    modlogDelivered: delivered,
                    ...(centralChannelId
                        ? { central: true, centralChannelId }
                        : {}),
                    ...(error ? { error: String(error) } : {}),
                }),
            },
        })
        .catch((auditError) =>
            console.error("Failed to persist moderation audit trail:", auditError)
        );
};

export const SendModlog = async function (
    infraction: ModlogPayload,
    guildId?: string | null
) {
    try {
        const client = container.client;

        let embedPayload: EmbedBuilder | null = null;
        let files: any[] | undefined;

        if (typeof infraction === "string") {
            embedPayload = await new Modlog(infraction).Build();
        } else if (infraction instanceof EmbedBuilder) {
            embedPayload = infraction;
        } else if (infraction && "embed" in infraction) {
            embedPayload = infraction.embed;
            files = infraction.files;
        }

        if (!embedPayload) {
            throw new Error("Failed to generate modlog embed.");
        }

        const central = await sendStaffLog(
            "moderation",
            { embeds: [embedPayload], files },
            { sourceGuildId: guildId ?? null }
        );
        if (central.delivered) {
            if (typeof infraction === "string") {
                await auditInfractionLogDelivery(
                    infraction,
                    guildId ?? null,
                    true,
                    undefined,
                    central.channelId ?? null
                );
            }
            return {
                central: true as const,
                channelId: central.channelId ?? null,
            };
        }

        const modlogChannelId = await resolveGuildChannelId(
            guildId ?? null,
            "moderationLogs"
        );
        if (!modlogChannelId) {
            throw new Error("Modlog channel is not configured.");
        }

        let modlogChannel = client.channels.cache.get(modlogChannelId);

        if (!modlogChannel) {
            const tempChannel = await client.channels.fetch(modlogChannelId);
            if (tempChannel) {
                modlogChannel = tempChannel;
            } else {
                throw new Error("Failed to find modlog channel.");
            }
        }

        if (!modlogChannel.isSendable()) {
            throw new Error("Modlog channel is not sendable.");
        }

        const message = await modlogChannel.send({
            embeds: [embedPayload],
            files,
        });
        if (typeof infraction === "string") {
            await auditInfractionLogDelivery(infraction, guildId ?? null, true);
        }
        return message;
    } catch (e) {
        console.error("Failed to send Modlog: ", e);
        if (typeof infraction === "string") {
            await auditInfractionLogDelivery(infraction, guildId ?? null, false, e);
        }
        return null;
    }
};

export const SendModlogOrThrow = async (
    infraction: ModlogPayload,
    guildId?: string | null
) => {
    const result = await SendModlog(infraction, guildId);
    if (!result) {
        throw new Error("Modlog delivery failed (channel missing or not sendable).");
    }
    return result;
};
