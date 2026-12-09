import Configuration from "@/Configuration";
import { container } from "@sapphire/framework";
import {
    type ModerationInterventionType,
    type UserProfile,
} from "@/../generated/prisma";
import Colours from "@/utils/Colours";
import { Prisma } from "@/utils/prisma";
import { AttachmentBuilder, EmbedBuilder } from "discord.js";
import { buildEvidenceLines } from "./InfractionService/utils/evidence";

export type EvidencePayload = {
    evidenceLinks: string[];
    evidenceAttachments: string[];
};

export const buildSignatureSetupUrl = (userId: string) => {
    const base = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    return `${base}/staff/signature?userId=${encodeURIComponent(userId)}`;
};

export const fetchModeratorSignature = async (moderatorId: string) => {
    return Prisma.moderatorSignature.findUnique({
        where: { moderatorId },
    });
};

export const upsertModeratorSignature = async ({
    moderatorId,
    imageData,
}: {
    moderatorId: string;
    imageData: string;
}) => {
    return Prisma.moderatorSignature.upsert({
        where: { moderatorId },
        update: { imageData },
        create: { moderatorId, imageData },
    });
};

type BaseInterventionInput = {
    subjectId: string;
    authorId: string;
    managementSignerId: string;
    reason: string;
    type: ModerationInterventionType;
} & EvidencePayload;

export const createIntervention = async (
    input: BaseInterventionInput & { notifyUser: boolean; signatureId: string }
) => {
    return Prisma.moderationIntervention.create({
        data: {
            type: input.type,
            subjectId: input.subjectId,
            authorId: input.authorId,
            managementSignerId: input.managementSignerId,
            signatureId: input.signatureId,
            reason: input.reason,
            evidenceLinks: input.evidenceLinks ?? [],
            evidenceAttachments: input.evidenceAttachments ?? [],
            notifyUser: input.notifyUser,
        },
    });
};

export const buildInterventionEmbed = async ({
    type,
    subject,
    author,
    reason,
    evidenceLinks,
    evidenceAttachments,
    signatureImageData,
    signedByLabel,
    attachSignature = false,
}: {
    type: ModerationInterventionType;
    subject: UserProfile;
    author: UserProfile;
    reason: string;
    evidenceLinks: string[];
    evidenceAttachments: string[];
    signatureImageData?: string | null;
    signedByLabel: string;
    attachSignature?: boolean;
}): Promise<{ embed: EmbedBuilder; files?: AttachmentBuilder[] } | null> => {
    const client = container.client;
    const subjectUser = await client.users
        .fetch(subject.discordId)
        .catch(() => null);
    const authorUser = await client.users
        .fetch(author.discordId)
        .catch(() => null);

    const safeTag = (user: any, id: string) =>
        user ? `${user.tag} (${user.id})` : `Unknown (${id})`;

    const typeLabels: Record<ModerationInterventionType, string> = {
        COACHING: "Coaching Session",
        COUNSELING: "Counseling Notice",
    };

    const evidenceLines = buildEvidenceLines({
        evidenceLinks,
        evidenceAttachments,
    } as any);

    const embed = new EmbedBuilder()
        .setColor(
            type === "COUNSELING"
                ? Colours.Orange.Aerospace
                : Colours.Discord.Blurple
        )
        .setTitle(typeLabels[type] ?? "Moderation Note")
        .setDescription(reason)
        .addFields(
            {
                name: "Subject",
                value: safeTag(subjectUser, subject.discordId),
                inline: false,
            },
            {
                name: "Filed By",
                value: safeTag(authorUser, author.discordId),
                inline: false,
            }
        )
        .setThumbnail(
            subjectUser?.displayAvatarURL() ??
                "https://cdn.discordapp.com/embed/avatars/0.png"
        )
        .setTimestamp(new Date())
        .setFooter({ text: `Signed by ${signedByLabel}` });

    if (evidenceLines.length > 0) {
        embed.addFields({
            name: "Evidence",
            value: evidenceLines.join("\n"),
            inline: false,
        });
    }

    const files: AttachmentBuilder[] = [];
    if (
        attachSignature &&
        signatureImageData &&
        signatureImageData.startsWith("data:image")
    ) {
        const [meta, base64] = signatureImageData.split(",");
        const match = /^data:image\/(\w+);base64$/.exec(meta ?? "");
        if (match && base64) {
            const ext = match[1] || "png";
            const buffer = Buffer.from(base64, "base64");
            const name = `signature.${ext}`;
            const attachment = new AttachmentBuilder(buffer, { name });
            files.push(attachment);
            embed.setThumbnail(`attachment://${name}`);
        }
    }

    return { embed, files: files.length ? files : undefined };
};
