import { Listener } from "@sapphire/framework";
import {
    AttachmentBuilder,
    EmbedBuilder,
    Events,
    type Attachment,
    type Message,
    type PartialMessage,
} from "discord.js";
import { getAllGuilds, initializeServerDirectory } from "@/services/GuildService";
import {
    getStaffServer,
    type StaffServerRecord,
} from "@/services/StaffServerService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { consumeAutomodDeletion } from "@/services/AutomodService/deleteSuppression";
import Colours from "@/utils/Colours";

const CONTENT_LIMIT = 900;

// Distinct colours per log type so staff can triage at a glance, sourced from
// the shared brand palette (see src/utils/Colours.ts).
const COLOUR_DELETED = Colours.Brand.Danger; // plain deletions, red
const COLOUR_DELETED_MEDIA = Colours.Violet.Electric_Indigo; // deletions carrying spoilered media, violet
const COLOUR_EDITED = Colours.Brand.Warn; // edits, amber

// Matches CACHE_TTL_MS in StaffServerService so directory changes (guilds
// onboarded or removed mid-run) are picked up without a process restart.
const SERVER_DIRECTORY_TTL_MS = 60_000;

let cachedServerDirectoryEntryIds: Set<string> | null = null;
let cachedServerDirectoryAt = 0;
let serverDirectoryInitialized = false;
let serverDirectoryRebuild: Promise<void> | null = null;

const isServerDirectoryEntry = async (guildId: string | null | undefined) => {
    if (!guildId) return false;
    if (
        !cachedServerDirectoryEntryIds ||
        Date.now() - cachedServerDirectoryAt > SERVER_DIRECTORY_TTL_MS
    ) {
        serverDirectoryRebuild ??= (async () => {
            if (!serverDirectoryInitialized) {
                // Heavy (Discord fetches + DB writes): run once per process.
                await initializeServerDirectory();
                serverDirectoryInitialized = true;
            }
            // Cheap: served from GuildService's in-memory cache, which
            // directory mutations already force-refresh.
            const guilds = await getAllGuilds();
            cachedServerDirectoryEntryIds = new Set(
                guilds.map((guild) => guild.id)
            );
            cachedServerDirectoryAt = Date.now();
        })().finally(() => {
            serverDirectoryRebuild = null;
        });
        await serverDirectoryRebuild;
    }
    return cachedServerDirectoryEntryIds?.has(guildId) ?? false;
};

// The channel plus the ids it hangs under (category, or thread → parent →
// category), so a single blacklist entry can silence one channel OR an entire
// category of admin/ticket/mod channels.
const auditableChannelIds = (message: Message | PartialMessage): string[] => {
    const ids: string[] = [];
    if (message.channelId) ids.push(message.channelId);
    const channel = message.channel;
    if (channel && "parentId" in channel && channel.parentId) {
        ids.push(channel.parentId);
        const parent = "parent" in channel ? channel.parent : null;
        if (parent && "parentId" in parent && parent.parentId) {
            ids.push(parent.parentId);
        }
    }
    return ids;
};

// Admin / moderation / ticket channels opt out here so their deleted or edited
// message content is never mirrored into the staff logs.
const isChannelBlacklisted = (
    message: Message | PartialMessage,
    staffServer: StaffServerRecord | null
): boolean => {
    const blacklist = staffServer?.logBlacklist;
    if (!blacklist?.length) return false;
    const blocked = new Set(blacklist);
    return auditableChannelIds(message).some((id) => blocked.has(id));
};

const truncate = (value: string, max = CONTENT_LIMIT) =>
    value.length > max ? `${value.slice(0, max - 1)}…` : value;

// Truncate BEFORE wrapping so the code fence is never cut off, and break up
// any embedded ``` sequences so user content cannot escape the block.
const toCodeBlock = (value: string) =>
    `\`\`\`\n${truncate(value).replaceAll("```", "`​`​`")}\n\`\`\``;

const MAX_ATTACHMENT_LINES = 5;

const describeAttachments = (message: Message | PartialMessage) => {
    const attachments = message.attachments;
    if (!attachments?.size) return null;
    const names = attachments.map(
        (attachment) => attachment.name ?? "unnamed"
    );
    const shown = names
        .slice(0, MAX_ATTACHMENT_LINES)
        .map((name) => truncate(name, 120));
    const extra = names.length - shown.length;
    return extra > 0 ? `${shown.join("\n")}\n+${extra} more` : shown.join("\n");
};

// ── Media mirroring ──────────────────────────────────────────────────────────
// Deleted image/video attachments are re-uploaded to the log channel as
// spoilers so staff can review them without them being lost to Discord's CDN
// expiry, and without graphic content ambushing the channel.

const MAX_MEDIA_FILES = 4;
// Total re-upload budget kept small so the log message stays deliverable even
// to an un-boosted staff server (which caps uploads at 8 MiB).
const MAX_MIRROR_BYTES = 8 * 1024 * 1024;
const MEDIA_FETCH_TIMEOUT_MS = 5_000;

const MEDIA_EXTENSION_PATTERN =
    /\.(png|jpe?g|gif|webp|bmp|avif|heic|mp4|mov|webm|mkv|avi|m4v)$/i;

const isImageOrVideo = (attachment: Attachment): boolean => {
    const type = attachment.contentType?.toLowerCase() ?? "";
    if (type.startsWith("image/") || type.startsWith("video/")) return true;
    return MEDIA_EXTENSION_PATTERN.test(attachment.name ?? "");
};

const sanitizeMediaName = (attachment: Attachment): string => {
    const base = (attachment.name ?? "attachment").replace(/[^\w.-]+/g, "_");
    return base.length ? base : "attachment";
};

type MirroredMedia = {
    files: AttachmentBuilder[];
    mirrored: number;
    skipped: number;
};

const collectDeletedMedia = async (
    message: Message | PartialMessage
): Promise<MirroredMedia> => {
    const result: MirroredMedia = { files: [], mirrored: 0, skipped: 0 };
    const attachments = message.attachments;
    if (!attachments?.size) return result;

    let budget = MAX_MIRROR_BYTES;
    for (const attachment of attachments.values()) {
        if (!isImageOrVideo(attachment)) continue;
        if (result.files.length >= MAX_MEDIA_FILES) {
            result.skipped++;
            continue;
        }
        // Skip oversized files up front so the fetch below can never blow the
        // upload budget and make the whole log message fail to send.
        if (typeof attachment.size === "number" && attachment.size > budget) {
            result.skipped++;
            continue;
        }

        const controller = new AbortController();
        const timer = setTimeout(
            () => controller.abort(),
            MEDIA_FETCH_TIMEOUT_MS
        );
        try {
            const response = await fetch(attachment.url, {
                signal: controller.signal,
            });
            if (!response.ok) throw new Error(`status ${response.status}`);
            const buffer = Buffer.from(await response.arrayBuffer());
            if (buffer.byteLength > budget) {
                result.skipped++;
                continue;
            }
            budget -= buffer.byteLength;
            // setSpoiler(true) prefixes SPOILER_ so Discord hides the media
            // behind a click-to-reveal in the log channel.
            result.files.push(
                new AttachmentBuilder(buffer, {
                    name: sanitizeMediaName(attachment),
                }).setSpoiler(true)
            );
            result.mirrored++;
        } catch {
            // CDN link already expired, timed out, or fetch failed, fall back
            // to the plain-text attachment listing.
            result.skipped++;
        } finally {
            clearTimeout(timer);
        }
    }
    return result;
};

const describeMediaWarning = (media: MirroredMedia): string | null => {
    if (media.mirrored > 0) {
        const parts = [
            `⚠️ ${media.mirrored} attachment${
                media.mirrored === 1 ? "" : "s"
            } mirrored below as ${
                media.mirrored === 1 ? "a spoiler" : "spoilers"
            }, may contain graphic or sensitive content.`,
        ];
        if (media.skipped > 0) {
            parts.push(
                `${media.skipped} could not be mirrored (too large or the link expired).`
            );
        }
        return parts.join(" ");
    }
    if (media.skipped > 0) {
        return `⚠️ ${media.skipped} media attachment${
            media.skipped === 1 ? "" : "s"
        } could not be mirrored (too large or the link expired).`;
    }
    return null;
};

const applyAuthorHeader = (
    embed: EmbedBuilder,
    message: Message | PartialMessage
) => {
    const author = message.author;
    if (!author) return embed;
    return embed.setAuthor({
        name: author.tag ?? author.username,
        iconURL: author.displayAvatarURL(),
    });
};

export class MessageDeleteAuditListener extends Listener<typeof Events.MessageDelete> {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options
    ) {
        super(context, {
            ...options,
            name: "message-audit-log-delete",
            event: Events.MessageDelete,
        });
    }

    public async run(message: Message | PartialMessage) {
        try {
            if (!message.guildId) return;
            if (message.channel?.isDMBased?.()) return;

            // Automod posts its own review card for anything it removes.
            // Bailing here is a safety control, not just de-duplication:
            // `collectDeletedMedia` below re-uploads the deleted attachments as
            // spoilers, which for an NSFW or child-safety removal would
            // re-distribute the material into the staff server.
            if (consumeAutomodDeletion(message.id)) return;

            const staffServer = await getStaffServer();
            // Skip anything originating in the staff server itself so the
            // central log channels can never feed themselves.
            if (staffServer && staffServer.guildId === message.guildId) return;
            if (!(await isServerDirectoryEntry(message.guildId))) return;
            // Blacklisted admin/mod/ticket channels never leak their content.
            if (isChannelBlacklisted(message, staffServer)) return;

            let hydrated: Message | PartialMessage = message;
            if (message.partial) {
                try {
                    hydrated = await message.fetch();
                } catch {
                    // Deleted messages usually cannot be fetched; log what is known.
                }
            }

            // Unhydratable partial: the author is unknown, so the bot filter
            // below cannot run (other bots' cleanup of pre-boot messages would
            // leak through) and the embed would carry no useful content. Skip.
            if (message.partial && !hydrated.author) return;

            if (hydrated.author?.bot) return;

            const content = hydrated.content?.trim().length
                ? toCodeBlock(hydrated.content)
                : "*No text content*";
            const attachmentsLine = describeAttachments(hydrated);
            const media = await collectDeletedMedia(hydrated);
            const mediaWarning = describeMediaWarning(media);

            const embed = applyAuthorHeader(
                new EmbedBuilder()
                    .setTitle("Message Deleted")
                    .setColor(
                        media.mirrored > 0
                            ? COLOUR_DELETED_MEDIA
                            : COLOUR_DELETED
                    )
                    .addFields(
                        {
                            name: "Author",
                            value: hydrated.author
                                ? `<@${hydrated.author.id}> (${hydrated.author.id})`
                                : "Unknown author",
                        },
                        {
                            name: "Channel",
                            value: `<#${hydrated.channelId}>`,
                            inline: true,
                        },
                        { name: "Content", value: content },
                        ...(attachmentsLine
                            ? [{ name: "Attachments", value: attachmentsLine }]
                            : []),
                        ...(mediaWarning
                            ? [{ name: "Media", value: mediaWarning }]
                            : [])
                    )
                    .setFooter({ text: `Message ID: ${hydrated.id}` })
                    .setTimestamp(),
                hydrated
            );

            await sendStaffLog(
                "messages",
                {
                    embeds: [embed],
                    ...(media.files.length ? { files: media.files } : {}),
                },
                {
                    sourceGuildId: message.guildId,
                    sourceChannelId: message.channelId,
                }
            );
        } catch (error) {
            console.error("Failed to route message-delete audit log:", error);
        }
    }
}

export class MessageUpdateAuditListener extends Listener<typeof Events.MessageUpdate> {
    public constructor(
        context: Listener.LoaderContext,
        options: Listener.Options
    ) {
        super(context, {
            ...options,
            name: "message-audit-log-update",
            event: Events.MessageUpdate,
        });
    }

    public async run(
        oldMessage: Message | PartialMessage,
        newMessage: Message | PartialMessage
    ) {
        try {
            if (!newMessage.guildId) return;
            if (newMessage.channel?.isDMBased?.()) return;

            const staffServer = await getStaffServer();
            if (staffServer && staffServer.guildId === newMessage.guildId) {
                return;
            }
            if (!(await isServerDirectoryEntry(newMessage.guildId))) return;
            // Blacklisted admin/mod/ticket channels never leak their content.
            if (isChannelBlacklisted(newMessage, staffServer)) return;

            let hydrated: Message | PartialMessage = newMessage;
            if (newMessage.partial) {
                try {
                    hydrated = await newMessage.fetch();
                } catch {
                    // Without the updated payload there is nothing to compare.
                    return;
                }
            }

            if (hydrated.author?.bot) return;

            // With an uncached original there is no content to diff against;
            // pin/embed-suppress/unfurl updates never set editedTimestamp,
            // while real edits always do. Skip the non-edit noise.
            if (oldMessage.partial && !hydrated.editedTimestamp) return;

            const oldContent = oldMessage.partial
                ? null
                : (oldMessage.content ?? "");
            const newContent = hydrated.content ?? "";
            // Only log real content edits (embed unfurls, pins, etc. also
            // emit messageUpdate with identical content).
            if (oldContent !== null && oldContent === newContent) return;
            if (oldContent === null && !newContent.trim().length) return;

            const beforeValue =
                oldContent === null
                    ? "*Original content unavailable*"
                    : oldContent.trim().length
                      ? toCodeBlock(oldContent)
                      : "*Empty*";
            const afterValue = newContent.trim().length
                ? toCodeBlock(newContent)
                : "*Empty*";

            const embed = applyAuthorHeader(
                new EmbedBuilder()
                    .setTitle("Message Edited")
                    .setColor(COLOUR_EDITED)
                    .addFields(
                        { name: "Old Content", value: beforeValue },
                        { name: "New Content", value: afterValue },
                        {
                            name: "Channel",
                            value: `<#${hydrated.channelId}>`,
                            inline: true,
                        },
                        {
                            name: "Message Link",
                            value: `[Jump to message](${hydrated.url})`,
                            inline: true,
                        }
                    )
                    .setFooter({ text: `Message ID: ${hydrated.id}` })
                    .setTimestamp(),
                hydrated
            );

            await sendStaffLog(
                "messages",
                { embeds: [embed] },
                {
                    sourceGuildId: newMessage.guildId,
                    sourceChannelId: newMessage.channelId,
                }
            );
        } catch (error) {
            console.error("Failed to route message-edit audit log:", error);
        }
    }
}
