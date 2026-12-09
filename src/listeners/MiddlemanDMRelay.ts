import { Listener } from "@sapphire/framework";
import { ButtonStyle, Events, type Message } from "discord.js";
import { Prisma } from "@utils/prisma";
import {
    broadcastMiddlemanMessage,
    resolveMiddlemanAuthorRole,
    resolveMiddlemanUserSummaries,
} from "@/services/MiddlemanService/messaging";
import Configuration from "@/Configuration";
import {
    decodeMiddlemanMessageContent,
    encodeMiddlemanMessageContent,
    extractMiddlemanReferenceFromDiscordMessage,
    resolveMiddlemanDisplayText,
    type MiddlemanMessageAttachment,
} from "@/services/MiddlemanService/messagePayload";
import { componentsV2Payload } from "@/utils/discordComponentsV2";

const CLOSED_STATUSES = new Set(["COMPLETED", "CANCELLED"]);

const normalise = (value: string) => value.toLowerCase();

const findMatchingCase = (content: string, cases: Array<{ id: string }>) => {
    const normalized = normalise(content);
    for (const entry of cases) {
        const full = entry.id.toLowerCase();
        const short = entry.id.slice(0, 8).toLowerCase();
        if (normalized.includes(full) || normalized.includes(short)) {
            return entry.id;
        }
    }
    return null;
};

export default class MiddlemanDMRelayListener extends Listener {
    constructor(context: Listener.LoaderContext, options: Listener.Options) {
        super(context, { ...options, event: Events.MessageCreate });
    }

    public async run(message: Message) {
        if (message.author.bot) return;
        if (!message.channel.isDMBased()) return;

        const content = message.content?.trim() ?? "";
        const relayAttachments: MiddlemanMessageAttachment[] = Array.from(
            message.attachments.values()
        )
            .map((attachment): MiddlemanMessageAttachment => {
                const kind: "image" | "video" | "file" =
                    attachment.contentType?.startsWith("image/")
                        ? "image"
                        : attachment.contentType?.startsWith("video/")
                        ? "video"
                        : "file";
                return {
                    url: attachment.url,
                    storagePath: null,
                    name: attachment.name ?? null,
                    mimeType: attachment.contentType ?? null,
                    size: Number.isFinite(attachment.size)
                        ? attachment.size
                        : null,
                    kind,
                };
            })
            .slice(0, 8);
        if (!content && relayAttachments.length === 0) {
            await message.reply(
                componentsV2Payload({
                    title: "Nothing To Forward",
                    text: "Send text, attach files, or reply to a previous deal update.",
                })
            );
            return;
        }

        const authorId = message.author.id;
        const openCases = await Prisma.middlemanCase.findMany({
            where: {
                status: { notIn: ["COMPLETED", "CANCELLED"] },
                OR: [
                    { developerId: authorId },
                    { clientId: authorId },
                    { requesterId: authorId },
                    { assignedMiddlemanId: authorId },
                ],
            },
        });

        if (!openCases.length) {
            await message.reply(
                componentsV2Payload({
                    title: "No Active Case",
                    text: "You do not have any active VinDevs protected deals.",
                    buttons: [
                        {
                            label: "Start Request",
                            url: "https://vindevs.xyz/middleman",
                            style: ButtonStyle.Link,
                        },
                    ],
                })
            );
            return;
        }

        let targetCase = openCases[0];
        let replyToMessageId: string | null = null;
        let replyToAuthorId: string | null = null;
        let replyToExcerpt: string | null = null;

        if (message.reference?.messageId) {
            try {
                const referencedMessage = await message.fetchReference();
                const reference = extractMiddlemanReferenceFromDiscordMessage({
                    content: referencedMessage.content,
                    embeds: referencedMessage.embeds.map((embed) => ({
                        footer: { text: embed.footer?.text ?? null },
                    })),
                });
                if (reference.caseId) {
                    const referencedCase = openCases.find(
                        (entry) => entry.id === reference.caseId
                    );
                    if (referencedCase) {
                        targetCase = referencedCase;
                    }
                }
                if (reference.messageId) {
                    const targetMessage = await Prisma.middlemanMessage.findFirst({
                        where: {
                            id: reference.messageId,
                            caseId: targetCase.id,
                        },
                    });
                    if (targetMessage) {
                        const parsed = decodeMiddlemanMessageContent(
                            targetMessage.content
                        );
                        replyToMessageId = targetMessage.id;
                        replyToAuthorId = targetMessage.authorId;
                        replyToExcerpt = resolveMiddlemanDisplayText(parsed).slice(
                            0,
                            200
                        );
                    }
                }
            } catch {
                // ignore reply parsing errors and continue with normal routing
            }
        }

        if (openCases.length > 1) {
            const matched = findMatchingCase(content, openCases);
            if (!matched) {
                if (replyToMessageId) {
                    // Already resolved through Discord reply reference.
                } else {
                    const summary = openCases
                        .map((entry) => `- ${entry.id.slice(0, 8)} (${entry.status})`)
                        .join("\n");
                    await message.reply(
                        componentsV2Payload({
                            title: "Choose A Case",
                            text: [
                                "It looks like you have multiple open cases.",
                                "Include the case ID, for example `case 1234abcd`, in your message so I know where to post it.",
                                "",
                                summary,
                            ],
                        })
                    );
                    return;
                }
            } else {
                const located = openCases.find((entry) => entry.id === matched);
                if (!located) {
                    await message.reply(
                        componentsV2Payload({
                            title: "Case Not Found",
                            text: "I could not match that case ID. Try again including the full case identifier.",
                        })
                    );
                    return;
                }
                targetCase = located;
            }
        }

        if (CLOSED_STATUSES.has(targetCase.status)) {
            await message.reply(
                componentsV2Payload({
                    title: "Case Closed",
                    text: "That case has been closed. Reach out to VinDevs staff if you need it re-opened.",
                })
            );
            return;
        }

        const conversationUrl = `${Configuration.webApp.baseUrl}/middleman/${targetCase.id}`;
        const authorRole = resolveMiddlemanAuthorRole(targetCase, authorId);
        const replyTo =
            replyToMessageId && replyToAuthorId
                ? {
                      messageId: replyToMessageId,
                      authorId: replyToAuthorId,
                      excerpt: replyToExcerpt,
                  }
                : null;

        const encoded = encodeMiddlemanMessageContent({
            text: content,
            attachments: relayAttachments,
            replyTo,
            source: "DISCORD",
            discordMessageId: message.id,
        });

        const created = await Prisma.middlemanMessage.create({
            data: {
                caseId: targetCase.id,
                authorId,
                authorRole,
                content: encoded,
            },
        });

        const replySummary = replyTo?.authorId
            ? await resolveMiddlemanUserSummaries([replyTo.authorId]).then(
                  (map) => map.get(replyTo.authorId ?? "")?.username ?? null
              )
            : null;
        const broadcastReplyTo = replyTo
            ? {
                  ...replyTo,
                  authorName: replySummary,
              }
            : null;
        const displayText = resolveMiddlemanDisplayText({
            text: content,
            attachments: relayAttachments,
            replyTo: broadcastReplyTo,
            reactions: [],
            paymentCard: null,
            docEmbed: null,
            modelReview: null,
            concept: null,
            source: "DISCORD",
            discordMessageId: message.id,
        });

        await broadcastMiddlemanMessage({
            caseRecord: targetCase,
            authorId,
            authorRole,
            content: displayText,
            attachments: relayAttachments,
            replyTo: broadcastReplyTo,
            messageId: created.id,
        });

        await message.reply(
            componentsV2Payload({
                title: "Message Forwarded",
                text: [
                    "Message forwarded to your protected deal.",
                    relayAttachments.length
                        ? `Included attachments: ${relayAttachments.length}.`
                        : null,
                ],
                buttons: [
                    {
                        label: "Open Case",
                        url: conversationUrl,
                        style: ButtonStyle.Link,
                    },
                ],
            })
        );

        return created;
    }
}
