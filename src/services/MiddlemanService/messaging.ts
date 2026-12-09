import Configuration from "@/Configuration";
import { getGuildById } from "@/services/GuildService";
import { sendUserDirectMessage } from "@/services/MessagingService";
import { Prisma } from "@utils/prisma";
import { container } from "@sapphire/framework";
import { createUserNotification } from "@/services/UserNotificationService";
import type {
    MiddlemanMessageAttachment,
    MiddlemanMessageReplyRef,
} from "@/services/MiddlemanService/messagePayload";
import { ButtonStyle } from "discord.js";
import { buildComponentsV2Card } from "@/utils/discordComponentsV2";

type CaseRecord = Awaited<
    ReturnType<typeof Prisma.middlemanCase.findUnique>
>;

type RequiredCaseRecord = NonNullable<CaseRecord>;

const ROLE_LABELS: Record<string, string> = {
    DEVELOPER: "Developer",
    CLIENT: "Client",
    MIDDLEMAN: "Dispute staff",
};

const ROLE_COLOURS: Record<string, number> = {
    DEVELOPER: 0x35d2a8,
    CLIENT: 0x8fb3ff,
    MIDDLEMAN: 0xf0c36a,
};

const truncate = (value: string, limit: number) =>
    value.length > limit ? `${value.slice(0, Math.max(0, limit - 3))}...` : value;

const resolveAvatarUrl = (
    user: { id: string; avatar: string | null; discriminator: string }
) => {
    if (!user.avatar) return null;
    const extension = user.avatar.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${extension}?size=128`;
};

export const resolveMiddlemanUserSummaries = async (userIds: string[]) => {
    const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
    const summaries = new Map<
        string,
        { username: string; avatarUrl: string | null }
    >();
    await Promise.all(
        uniqueIds.map(async (userId) => {
            try {
                const cached = container.client.users.cache.get(userId);
                const user = cached ?? (await container.client.users.fetch(userId));
                if (!user) return;
                summaries.set(userId, {
                    username:
                        user.globalName?.trim() ||
                        user.username ||
                        `User ${userId.slice(0, 6)}`,
                    avatarUrl: resolveAvatarUrl({
                        id: user.id,
                        avatar: user.avatar,
                        discriminator: user.discriminator,
                    }),
                });
            } catch {
                summaries.set(userId, {
                    username: `User ${userId.slice(0, 6)}`,
                    avatarUrl: null,
                });
            }
        })
    );
    return summaries;
};

const determineRecipients = (
    caseRecord: RequiredCaseRecord,
    authorId: string,
    authorRole: string
): Set<string> => {
    const recipients = new Set<string>();
    const { developerId, clientId, requesterId, assignedMiddlemanId } =
        caseRecord;

    if (authorRole === "MIDDLEMAN") {
        if (developerId) recipients.add(developerId);
        if (clientId) recipients.add(clientId);
        if (requesterId) recipients.add(requesterId);
    } else if (authorRole === "DEVELOPER") {
        if (clientId) recipients.add(clientId);
        if (assignedMiddlemanId) recipients.add(assignedMiddlemanId);
        if (requesterId) recipients.add(requesterId);
    } else if (authorRole === "CLIENT") {
        if (developerId) recipients.add(developerId);
        if (assignedMiddlemanId) recipients.add(assignedMiddlemanId);
        if (requesterId) recipients.add(requesterId);
    } else {
        if (developerId) recipients.add(developerId);
        if (clientId) recipients.add(clientId);
        if (assignedMiddlemanId) recipients.add(assignedMiddlemanId ?? "");
        if (requesterId) recipients.add(requesterId);
    }

    recipients.delete("");
    recipients.delete(authorId);
    return recipients;
};

export const resolveMiddlemanAuthorRole = (
    caseRecord: RequiredCaseRecord,
    authorId: string
) => {
    if (caseRecord.developerId === authorId) return "DEVELOPER";
    if (caseRecord.clientId === authorId) return "CLIENT";
    return "MIDDLEMAN";
};

export const broadcastMiddlemanMessage = async ({
    caseRecord,
    authorId,
    authorRole,
    content,
    attachments,
    replyTo,
    messageId,
}: {
    caseRecord: RequiredCaseRecord;
    authorId: string;
    authorRole: string;
    content: string;
    attachments?: MiddlemanMessageAttachment[];
    replyTo?: MiddlemanMessageReplyRef | null;
    messageId?: string | null;
}) => {
    const recipients = determineRecipients(caseRecord, authorId, authorRole);
    if (recipients.size === 0) return;

    const guild = await getGuildById(caseRecord.guildId);
    const conversationUrl = `${Configuration.webApp.baseUrl}/cases/${caseRecord.id}`;
    const notificationHref = `/cases/${caseRecord.id}${
        messageId ? `#message-${messageId}` : ""
    }`;
    const roleLabel = ROLE_LABELS[authorRole] ?? "Participant";
    const attachmentLines = (attachments ?? [])
        .map((entry, index) => {
            const label = entry.name?.trim() || `Attachment ${index + 1}`;
            const url = entry.url?.trim() || entry.storagePath?.trim();
            return url ? `${index + 1}. ${label}: ${url}` : null;
        })
        .filter((entry): entry is string => Boolean(entry))
        .slice(0, 6);
    const replyLabel = replyTo ? "previous update" : "another message";
    const updateText = content.trim().length
        ? content
        : attachmentLines.length
        ? `Shared ${attachmentLines.length} attachment${
              attachmentLines.length === 1 ? "" : "s"
          }.`
        : "Update posted.";

    const colour = ROLE_COLOURS[authorRole] ?? 0x5865f2;
    const authorSummary = await resolveMiddlemanUserSummaries([authorId]).then(
        (summaries) => summaries.get(authorId)?.username ?? roleLabel
    );
    await Promise.all(
        Array.from(recipients).map((userId) =>
            createUserNotification({
                userId,
                actorId: authorId,
                kind: "CASE_MESSAGE",
                title: "New case message",
                body: `${authorSummary}: ${truncate(updateText, 220)}`,
                targetHref: notificationHref,
                metadata: {
                    relatedEntityType: "middleman_case",
                    relatedEntityId: caseRecord.id,
                    messageId: messageId ?? null,
                    authorRole,
                    authorName: authorSummary,
                },
            }).catch((error) =>
                console.error("Failed to create case notification:", {
                    userId,
                    error,
                })
            )
        )
    );
    const attachmentSummary = (attachments ?? []).length
        ? `${attachments?.length ?? 0} attachment${
              (attachments?.length ?? 0) === 1 ? "" : "s"
          } shared. Images are watermarked in the case room preview.`
        : null;
    const components = buildComponentsV2Card({
        title: "VinDevs Case Update",
        text: [
            `**Case:** ${caseRecord.id.slice(0, 8)} - ${
                guild?.name ?? "Server"
            }`,
            `**From:** ${roleLabel}`,
            replyTo
                ? [
                      "",
                      `**Replying To:** ${replyLabel}`,
                      replyTo.excerpt?.trim()
                          ? `> ${replyTo.excerpt.trim()}`
                          : null,
                  ]
                      .filter(Boolean)
                      .join("\n")
                : null,
            "",
            "**Update**",
            truncate(updateText, 900),
            attachmentSummary ? `\n**Attachments:** ${attachmentSummary}` : null,
            attachmentLines.length
                ? ["", "**Links**", ...attachmentLines.map((line) => truncate(line, 220))].join(
                      "\n"
                  )
                : null,
            "",
            "-# Reply to this DM to keep everyone in sync.",
        ],
        accentColor: colour,
        buttons: [
            {
                label: "Open Case",
                url: conversationUrl,
                style: ButtonStyle.Link,
            },
        ],
    });

    await Promise.all(
        Array.from(recipients).map((userId) =>
            sendUserDirectMessage({
                userId,
                components: components as unknown as Array<Record<string, unknown>>,
            }).catch((error) =>
                console.error("Failed to broadcast case DM:", {
                    userId,
                    error,
                })
            )
        )
    );
};
