/* Dependencies */
import { Prisma, generateId } from "@/utils/prisma";
import { TicketStatus, TicketType } from "@/../generated/prisma";

/**
 * Ingests TicketTool.xyz transcripts into the native ticket store so the
 * website's tickets section is populated from real support history.
 *
 * A TicketTool transcript is an HTML/JS blob containing three base64 payloads:
 *   let channel  = "<b64 of {name,id}>";
 *   let server   = "<b64 of {name,id,icon}>";
 *   let messages = "<b64 of MessageObj[]>";
 * optionally preceded by a plaintext header (Server-Info / User-Info).
 */

type TranscriptChannel = { name?: string; id?: string };
type TranscriptServer = { name?: string; id?: string; icon?: string };

type TranscriptMessage = {
    discordData?: Record<
        string,
        { name?: string; tag?: string; nick?: string; avatar?: string }
    >;
    attachments?: Array<{ url?: string; name?: string; size?: number }>;
    reactions?: unknown[];
    embeds?: unknown[];
    content?: string;
    components?: unknown[];
    reference?: { channel?: string; server?: string; message?: string };
    user_id?: string;
    bot?: boolean;
    username?: string;
    nick?: string;
    tag?: string;
    avatar?: string;
    id?: string;
    created?: number;
    edited?: number | null;
};

export type TranscriptParticipant = {
    discordId: string;
    username: string | null;
    discriminator: string | null;
};

export type ParsedTranscript = {
    channel: TranscriptChannel;
    server: TranscriptServer;
    messages: TranscriptMessage[];
    participants: TranscriptParticipant[];
};

export type TranscriptImportStatus =
    | "created"
    | "updated"
    | "duplicate"
    | "invalid"
    | "failed";

export type TranscriptImportResult = {
    status: TranscriptImportStatus;
    ticketId?: string;
    channelId?: string;
    channelName?: string;
    messageCount?: number;
    reason?: string;
};

const decodeBase64Json = <T>(value: string): T | null => {
    try {
        const decoded = Buffer.from(value, "base64").toString("utf-8");
        return JSON.parse(decoded) as T;
    } catch {
        return null;
    }
};

const grabAssignment = (raw: string, variable: string): string | null => {
    // Matches: let channel = "….."  (single or double quotes)
    const match = raw.match(
        new RegExp(`let\\s+${variable}\\s*=\\s*["']([A-Za-z0-9+/=]+)["']`)
    );
    return match?.[1] ?? null;
};

// Parses a plaintext "User-Info" roster entry: "4 - username#0 (DISCORD_USER_ID)".
const parseUserInfoRoster = (raw: string): TranscriptParticipant[] => {
    const participants: TranscriptParticipant[] = [];
    const seen = new Set<string>();
    const lineRegex =
        /\d+\s*-\s*(.+?)#(\w+)\s*\((\d{15,20})\)/g;
    let match: RegExpExecArray | null;
    while ((match = lineRegex.exec(raw)) !== null) {
        const [, username, discriminator, discordId] = match;
        if (seen.has(discordId)) continue;
        seen.add(discordId);
        participants.push({
            discordId,
            username: username?.trim() || null,
            discriminator: discriminator === "0" ? null : discriminator,
        });
    }
    return participants;
};

export const parseTicketToolTranscript = (
    raw: string
): ParsedTranscript | null => {
    if (!raw || typeof raw !== "string") return null;

    const channelB64 = grabAssignment(raw, "channel");
    const serverB64 = grabAssignment(raw, "server");
    const messagesB64 = grabAssignment(raw, "messages");
    if (!channelB64 || !messagesB64) return null;

    const channel = decodeBase64Json<TranscriptChannel>(channelB64) ?? {};
    const server = serverB64
        ? decodeBase64Json<TranscriptServer>(serverB64) ?? {}
        : {};
    const messages =
        decodeBase64Json<TranscriptMessage[]>(messagesB64) ?? null;
    if (!channel.id || !Array.isArray(messages)) return null;

    return {
        channel,
        server,
        messages,
        participants: parseUserInfoRoster(raw),
    };
};

const buildAvatarUrl = (
    userId: string | undefined,
    avatarHash: string | undefined
): string | null => {
    if (!userId || !avatarHash) return null;
    const extension = avatarHash.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${userId}/${avatarHash}.${extension}?size=128`;
};

const buildAuthorTag = (message: TranscriptMessage): string | null => {
    if (!message.username) return null;
    if (message.tag && message.tag !== "0") {
        return `${message.username}#${message.tag}`;
    }
    return message.username;
};

// The opener is the author of the first non-bot message; falls back to the
// user pinged in the bot's welcome message, then to the roster.
const resolveOpenerId = (parsed: ParsedTranscript): string | null => {
    const firstHuman = parsed.messages.find(
        (message) => message.bot !== true && message.user_id
    );
    if (firstHuman?.user_id) return firstHuman.user_id;

    for (const message of parsed.messages) {
        const mention = message.content?.match(/<@!?(\d{15,20})>/);
        if (mention) return mention[1];
    }

    const rosterHuman = parsed.participants.find(
        (participant) => !/ticket tool/i.test(participant.username ?? "")
    );
    return rosterHuman?.discordId ?? null;
};

const inferStatus = (parsed: ParsedTranscript): TicketStatus => {
    // A saved transcript is an archived (closed) conversation by definition,
    // but respect an explicit "Ticket Closed" marker when present.
    const closed = parsed.messages.some((message) =>
        (message.embeds ?? []).some((embed) => {
            const description = (embed as { description?: string })?.description;
            return (
                typeof description === "string" &&
                /ticket closed/i.test(description)
            );
        })
    );
    return closed ? TicketStatus.CLOSED : TicketStatus.CLOSED;
};

const firstHumanContent = (parsed: ParsedTranscript): string | null => {
    const message = parsed.messages.find(
        (entry) => entry.bot !== true && entry.content && entry.content.trim()
    );
    return message?.content?.trim() ?? null;
};

/**
 * Idempotently imports a single TicketTool transcript. Keyed on
 * `tt_<channelId>`; re-importing skips by default, or rebuilds when
 * `options.replace` is set.
 */
export const importTicketToolTranscript = async (
    raw: string,
    options?: { replace?: boolean }
): Promise<TranscriptImportResult> => {
    const parsed = parseTicketToolTranscript(raw);
    if (!parsed || !parsed.channel.id) {
        return { status: "invalid", reason: "Could not decode transcript." };
    }

    const channelId = parsed.channel.id;
    const ticketId = `tt_${channelId}`;

    try {
        const existing = await Prisma.ticket.findUnique({
            where: { id: ticketId },
            select: { id: true },
        });
        if (existing && !options?.replace) {
            return {
                status: "duplicate",
                ticketId,
                channelId,
                channelName: parsed.channel.name ?? undefined,
                messageCount: parsed.messages.length,
            };
        }

        const openerId = resolveOpenerId(parsed);
        if (!openerId) {
            return {
                status: "invalid",
                reason: "Could not determine the ticket opener.",
                channelId,
            };
        }

        // Collect every human participant so FK-backed rows resolve.
        const humanIds = new Set<string>([openerId]);
        for (const message of parsed.messages) {
            if (message.bot !== true && message.user_id) {
                humanIds.add(message.user_id);
            }
        }
        for (const participant of parsed.participants) {
            if (!/ticket tool/i.test(participant.username ?? "")) {
                humanIds.add(participant.discordId);
            }
        }

        // Ensure UserProfile rows exist for opener + assignees (FK targets).
        const idList = Array.from(humanIds);
        const existingProfiles = await Prisma.userProfile.findMany({
            where: { discordId: { in: idList } },
            select: { discordId: true },
        });
        const existingIds = new Set(
            existingProfiles.map((p: { discordId: string }) => p.discordId)
        );
        const missingProfiles = idList.filter((id) => !existingIds.has(id));
        if (missingProfiles.length) {
            await Prisma.userProfile.createMany({
                data: missingProfiles.map((discordId) => ({ discordId })),
            } as any);
        }

        const attachments = Array.from(
            new Set(
                parsed.messages.flatMap((message) =>
                    (message.attachments ?? [])
                        .map((attachment) => attachment.url ?? "")
                        .filter((url) => url.length > 0)
                )
            )
        );

        const timestamps = parsed.messages
            .map((message) => message.created)
            .filter(
                (value): value is number =>
                    typeof value === "number" && Number.isFinite(value)
            );
        const openedAt = timestamps.length
            ? new Date(Math.min(...timestamps))
            : null;
        const closedAt = timestamps.length
            ? new Date(Math.max(...timestamps))
            : null;

        const openerName =
            parsed.participants.find((p) => p.discordId === openerId)
                ?.username ??
            parsed.messages.find(
                (message) => message.user_id === openerId && message.username
            )?.username ??
            null;

        const title = openerName
            ? `Support - ${openerName}`
            : parsed.channel.name || `Ticket ${channelId}`;
        const description =
            firstHumanContent(parsed) ??
            `Imported TicketTool transcript from #${
                parsed.channel.name ?? channelId
            }.`;

        // Rebuild path: clear any prior imported messages/assignments.
        if (existing && options?.replace) {
            await Prisma.ticketMessage.deleteMany({ where: { ticketId } });
            await Prisma.ticketAssignment.deleteMany({ where: { ticketId } });
        }

        const ticketData = {
            id: ticketId,
            type: TicketType.SUPPORT,
            status: inferStatus(parsed),
            title: title.slice(0, 240),
            description: description.slice(0, 2000),
            attachments,
            createdById: openerId,
            assignedQueue: "support",
            source: "tickettool",
            sourceChannelId: channelId,
            sourceServerId: parsed.server.id ?? null,
            sourceServerName: parsed.server.name ?? null,
            externalRef: `tickettool:${channelId}`,
            openedAt,
            closedAt,
        };

        if (existing && options?.replace) {
            await Prisma.ticket.update({
                where: { id: ticketId },
                data: {
                    type: ticketData.type,
                    status: ticketData.status,
                    title: ticketData.title,
                    description: ticketData.description,
                    attachments: ticketData.attachments,
                    assignedQueue: ticketData.assignedQueue,
                    source: ticketData.source,
                    sourceChannelId: ticketData.sourceChannelId,
                    sourceServerId: ticketData.sourceServerId,
                    sourceServerName: ticketData.sourceServerName,
                    externalRef: ticketData.externalRef,
                    openedAt: ticketData.openedAt,
                    closedAt: ticketData.closedAt,
                } as any,
            });
        } else {
            await Prisma.ticket.create({ data: ticketData as any });
        }

        // Faithful per-message log.
        if (parsed.messages.length) {
            await Prisma.ticketMessage.createMany({
                data: parsed.messages.map((message, index) => {
                    const created =
                        typeof message.created === "number"
                            ? new Date(message.created)
                            : new Date(Date.now() + index);
                    return {
                        id: generateId(),
                        ticketId,
                        discordMessageId: message.id ?? null,
                        authorId: message.user_id ?? null,
                        authorTag: buildAuthorTag(message),
                        authorName: message.nick || message.username || null,
                        authorAvatar: buildAvatarUrl(
                            message.user_id,
                            message.avatar
                        ),
                        isBot: Boolean(message.bot),
                        content: message.content || null,
                        embedsJson: message.embeds?.length
                            ? JSON.stringify(message.embeds)
                            : null,
                        attachmentsJson: message.attachments?.length
                            ? JSON.stringify(message.attachments)
                            : null,
                        reactionsJson: message.reactions?.length
                            ? JSON.stringify(message.reactions)
                            : null,
                        referenceJson: message.reference
                            ? JSON.stringify(message.reference)
                            : null,
                        sentAt: created,
                        editedAt:
                            typeof message.edited === "number"
                                ? new Date(message.edited)
                                : null,
                    };
                }),
            } as any);
        }

        // Non-opener human participants become assignments (staff/participants).
        const assigneeIds = idList.filter((id) => id !== openerId);
        for (const assigneeId of assigneeIds) {
            await Prisma.ticketAssignment.create({
                data: {
                    id: generateId(),
                    ticketId,
                    assigneeId,
                    role: "Transcript Participant",
                },
            });
        }

        return {
            status: existing ? "updated" : "created",
            ticketId,
            channelId,
            channelName: parsed.channel.name ?? undefined,
            messageCount: parsed.messages.length,
        };
    } catch (error) {
        console.error("Failed to import TicketTool transcript:", error);
        return {
            status: "failed",
            channelId,
            reason: error instanceof Error ? error.message : String(error),
        };
    }
};
