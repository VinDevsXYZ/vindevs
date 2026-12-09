import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import {
    broadcastMiddlemanMessage,
    resolveMiddlemanAuthorRole,
    resolveMiddlemanUserSummaries,
} from "@/services/MiddlemanService/messaging";
import {
    MIDDLEMAN_HOLD_DAYS,
    resolveCaseFeePercent,
} from "@/services/MiddlemanService/policy";
import {
    deriveMiddlemanWorkflowPhase,
    MIDDLEMAN_PHASE_LABELS,
    MIDDLEMAN_PHASE_TONES,
} from "@/services/MiddlemanService/flow";
import { signMediaPath } from "@/services/MediaService/signedUrls";
import { resolveMiddlemanAttachmentUrl } from "@/services/MiddlemanService/attachments";
import { resolveMiddlemanCaseAccess } from "@/services/MiddlemanService/access";
import {
    dealActionBlockReason,
    extendOfferWindowOnActivity,
} from "@/services/MiddlemanService/dealFlow";
import { aggregateReactionsForMessages } from "@/services/MiddlemanService/reactions";
import {
    decodeMiddlemanMessageContent,
    encodeMiddlemanMessageContent,
    resolveMiddlemanDisplayText,
    resolveMiddlemanPrimaryText,
    resolveMiddlemanReplyExcerpt,
    type MiddlemanMessageAttachment,
    type MiddlemanMessageConcept,
    type MiddlemanMessageModelReview,
    type MiddlemanMessageReplyRef,
} from "@/services/MiddlemanService/messagePayload";

const MAX_MESSAGE_ATTACHMENTS = 8;

/**
 * The 3D-model and concept blocks persist a canonical `storagePath`; resolve it to a
 * browser-usable (signed under R2) URL on every read so links never carry a stale TTL.
 * Shared by GET + POST so both serialize identically to the client renderers.
 */
const serializeModelReviewForClient = (
    review: MiddlemanMessageModelReview | null,
) => {
    if (!review) return null;
    return {
        ...review,
        attachmentUrl:
            review.storagePath || review.attachmentUrl
                ? resolveMiddlemanAttachmentUrl({
                      storagePath: review.storagePath,
                      url: review.attachmentUrl,
                  })
                : null,
        posterUrl: review.posterUrl
            ? resolveMiddlemanAttachmentUrl({
                  storagePath: review.posterUrl,
                  url: review.posterUrl,
              })
            : null,
    };
};

const serializeConceptForClient = (concept: MiddlemanMessageConcept | null) => {
    if (!concept) return null;
    return {
        ...concept,
        imageUrl:
            concept.storagePath || concept.imageUrl
                ? resolveMiddlemanAttachmentUrl({
                      storagePath: concept.storagePath,
                      url: concept.imageUrl,
                  })
                : null,
    };
};

/**
 * Force server-side attribution on any pins supplied when a modelReview block is CREATED via the
 * message POST. Without this the client could forge a pin's authorId/authorName/createdAt, e.g. a
 * green "approved" pin attributed to the counterparty, which is evidentiary in a dispute. Pin
 * status (issue/approved) stays client-chosen: the sender is allowed to mark their own pin. Pins
 * added later go through model-pins.ts, which already stamps identity server-side.
 */
const stampModelReviewPins = (
    input: unknown,
    session: NonNullable<ReturnType<typeof resolveSessionFromRequest>>,
) => {
    if (!input || typeof input !== "object") return input;
    const record = input as Record<string, unknown>;
    if (!Array.isArray(record.pins)) return input;
    const authorName = resolveSessionDisplayName(session);
    const now = new Date().toISOString();
    return {
        ...record,
        pins: record.pins.map((pin) =>
            pin && typeof pin === "object"
                ? {
                      ...(pin as Record<string, unknown>),
                      authorId: session.user.id,
                      authorName,
                      createdAt: now,
                  }
                : pin,
        ),
    };
};

const parseSinceCursor = (value: unknown) => {
    if (typeof value !== "string" || value.trim().length === 0) {
        return null;
    }
    const asNumber = Number(value);
    if (Number.isFinite(asNumber)) {
        const date = new Date(asNumber);
        if (!Number.isNaN(date.getTime())) {
            return date;
        }
    }
    const asDate = new Date(value);
    if (!Number.isNaN(asDate.getTime())) {
        return asDate;
    }
    return null;
};

const normalizeIncomingAttachments = (value: unknown) => {
    if (!Array.isArray(value)) return [] as MiddlemanMessageAttachment[];
    return value
        .map((entry) => {
            if (!entry || typeof entry !== "object") return null;
            const record = entry as Record<string, unknown>;
            const storagePath =
                typeof record.storagePath === "string"
                    ? record.storagePath.trim()
                    : "";
            const url = typeof record.url === "string" ? record.url.trim() : "";
            if (!storagePath && !url) return null;
            const mimeType =
                typeof record.mimeType === "string"
                    ? record.mimeType.trim().toLowerCase()
                    : "";
            const size = Number(record.size);
            const safeName =
                typeof record.name === "string" ? record.name.trim() : "";
            const kindInput =
                typeof record.kind === "string"
                    ? record.kind.trim().toLowerCase()
                    : "";
            const candidateUrl = url || storagePath;
            const kind =
                kindInput === "image" ||
                kindInput === "video" ||
                kindInput === "file" ||
                kindInput === "audio"
                    ? (kindInput as "image" | "video" | "file" | "audio")
                    : mimeType.startsWith("image/")
                      ? "image"
                      : mimeType.startsWith("video/")
                        ? "video"
                        : mimeType.startsWith("audio/")
                          ? "audio"
                          : /\.(png|jpe?g|gif|webp|svg|avif)(\?|#|$)/i.test(
                                  candidateUrl,
                              )
                            ? "image"
                            : /\.(mp4|webm|mov|m4v|avi)(\?|#|$)/i.test(
                                    candidateUrl,
                                )
                              ? "video"
                              : /\.(mp3|ogg|oga|wav|m4a|aac|flac|weba|webm)(\?|#|$)/i.test(
                                      candidateUrl,
                                  )
                                ? "audio"
                                : "file";
            return {
                storagePath: storagePath || null,
                url: url || null,
                name: safeName || null,
                mimeType: mimeType || null,
                size: Number.isFinite(size) && size >= 0 ? size : null,
                kind,
            } as MiddlemanMessageAttachment;
        })
        .filter((entry): entry is MiddlemanMessageAttachment => Boolean(entry))
        .slice(0, MAX_MESSAGE_ATTACHMENTS);
};

const resolveSessionDisplayName = (
    session: NonNullable<ReturnType<typeof resolveSessionFromRequest>>,
) =>
    session.user.globalName ||
    session.user.username ||
    `User ${session.user.id.slice(0, 6)}`;

const resolveSessionAvatarUrl = (
    session: NonNullable<ReturnType<typeof resolveSessionFromRequest>>,
) =>
    session.user.avatar
        ? `https://cdn.discordapp.com/avatars/${session.user.id}/${session.user.avatar}.png`
        : null;

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({
            success: false,
            error: "Missing caseId.",
        });
    }

    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({
            success: false,
            error: access.error,
        });
    }

    const since = parseSinceCursor(req.query.since);
    const before = parseSinceCursor(req.query.before);
    const limitRaw = Number.parseInt(String(req.query.limit ?? ""), 10);
    const limit = Number.isFinite(limitRaw)
        ? Math.min(100, Math.max(1, limitRaw))
        : 50;

    // A `since` poll reads forward from a cursor. Everything else reads
    // BACKWARD from the newest message and is reversed for output. Reading
    // `asc, take: 50` with no cursor served the OLDEST 50 messages, so
    // /workspaces/messages opened on a year-old conversation and dripped the
    // backlog in 50-message bursts on every poll.
    const page = await Prisma.middlemanMessage.findMany({
        where: {
            caseId,
            ...(since ? { createdAt: { gt: since } } : {}),
            ...(before && !since ? { createdAt: { lt: before } } : {}),
        },
        orderBy: { createdAt: since ? "asc" : "desc" },
        take: limit + 1,
    });
    const hasMore = !since && page.length > limit;
    const messages = since
        ? page.slice(0, limit)
        : page.slice(0, limit).reverse();
    // 10s poll fast path: case-room.js only reads `messages` from since-polls
    // (it ignores files/case metadata), so skip the remaining queries when
    // nothing new arrived.
    if (since && messages.length === 0) {
        return res.json({ success: true, messages: [] });
    }
    const files = since
        ? []
        : await Prisma.middlemanFile.findMany({
              where: { caseId },
              orderBy: { uploadedAt: "desc" },
              take: 50,
          });
    const decodedMessages = messages.map((message) => ({
        message,
        payload: decodeMiddlemanMessageContent(message.content),
    }));
    const authorIds = Array.from(
        new Set(
            decodedMessages
                .flatMap(({ message, payload }) =>
                    [message.authorId, payload.replyTo?.authorId].filter(
                        (entry): entry is string =>
                            typeof entry === "string" &&
                            entry.trim().length > 0,
                    ),
                )
                .filter(
                    (entry): entry is string =>
                        typeof entry === "string" && entry.length > 0,
                ),
        ),
    );
    const authorSummaries = await resolveMiddlemanUserSummaries(authorIds);
    const reactionsByMessage = await aggregateReactionsForMessages(
        messages.map((message) => message.id),
        session.user.id,
    );
    const workflowPhase = deriveMiddlemanWorkflowPhase(access.caseRecord);

    return res.json({
        success: true,
        // Cursor for "load older": the oldest message in this page. Null when
        // the thread has been read to its beginning.
        hasMore,
        oldestCursor:
            hasMore && messages.length
                ? new Date(messages[0].createdAt).toISOString()
                : null,
        caseStatus: access.caseRecord.status,
        flowStage: workflowPhase,
        flowStageLabel: MIDDLEMAN_PHASE_LABELS[workflowPhase] ?? workflowPhase,
        flowStageTone: MIDDLEMAN_PHASE_TONES[workflowPhase] ?? "info",
        case: {
            id: access.caseRecord.id,
            assignedMiddlemanId: access.caseRecord.assignedMiddlemanId,
            requesterId: access.caseRecord.requesterId,
            developerId: access.caseRecord.developerId,
            clientId: access.caseRecord.clientId,
            paymentMethod: access.caseRecord.paymentMethod,
            paymentStatus: access.caseRecord.paymentStatus,
            paymentReference: access.caseRecord.paymentReference,
            paymentAmountUsd: access.caseRecord.paymentAmountUsd,
            policy: {
                // The rate THIS case carries, so a managed case never reports
                // the self-serve rate to a client reading this payload.
                platformFeePercent: resolveCaseFeePercent(access.caseRecord),
                holdDays: MIDDLEMAN_HOLD_DAYS,
            },
        },
        messages: decodedMessages.map(({ message, payload }) => {
            const attachments = payload.attachments.map((attachment) => ({
                ...attachment,
                url: resolveMiddlemanAttachmentUrl(attachment),
            }));
            const replyTo = payload.replyTo
                ? {
                      ...payload.replyTo,
                      authorName:
                          payload.replyTo.authorName ||
                          (payload.replyTo.authorId
                              ? (authorSummaries.get(payload.replyTo.authorId)
                                    ?.username ??
                                `User ${payload.replyTo.authorId.slice(0, 6)}`)
                              : null),
                  }
                : null;
            return {
                id: message.id,
                authorRole: message.authorRole,
                authorId: message.authorId,
                authorName:
                    authorSummaries.get(message.authorId)?.username ??
                    `User ${message.authorId.slice(0, 6)}`,
                authorAvatarUrl:
                    authorSummaries.get(message.authorId)?.avatarUrl ?? null,
                text: resolveMiddlemanPrimaryText(payload),
                content: resolveMiddlemanDisplayText({
                    ...payload,
                    attachments,
                }),
                excerpt: resolveMiddlemanReplyExcerpt({
                    ...payload,
                    attachments,
                }),
                attachments,
                paymentCard: payload.paymentCard,
                docEmbed: payload.docEmbed,
                modelReview: serializeModelReviewForClient(payload.modelReview),
                concept: serializeConceptForClient(payload.concept),
                replyTo,
                reactions: reactionsByMessage.get(message.id) ?? [],
                source: payload.source,
                discordMessageId: payload.discordMessageId,
                createdAt: message.createdAt.toISOString(),
            };
        }),
        files: files.map((file) => ({
            id: file.id,
            fileName: file.fileName,
            fileType: file.fileType,
            fileSize: file.fileSize,
            uploaderRole: file.uploaderRole,
            uploadedAt: file.uploadedAt.toISOString(),
            isExternal:
                file.fileType === "external/link" ||
                /^https?:\/\//i.test(file.storagePath),
            url: file.storagePath.startsWith("/api/media/")
                ? signMediaPath(file.storagePath, 60 * 60 * 24 * 7)
                : file.storagePath,
        })),
    });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const caseId = req.params.caseId;
    if (!caseId) {
        return res.status(400).json({
            success: false,
            error: "Missing caseId.",
        });
    }

    const {
        content,
        attachments: attachmentInput,
        replyToMessageId,
        modelReview: modelReviewInput,
        concept: conceptInput,
    } = req.body ?? {};
    const trimmedContent = typeof content === "string" ? content.trim() : "";
    const normalizedAttachments = normalizeIncomingAttachments(attachmentInput);
    // A rich block (3D model review / concept sketch) is a valid message on its own, even with no
    // text or file attachment. docEmbed is intentionally NOT accepted here: its snapshot HTML must
    // originate from the server-side sanitizer (the doc-import endpoint), never from the client.
    const hasBlockInput =
        (!!modelReviewInput && typeof modelReviewInput === "object") ||
        (!!conceptInput && typeof conceptInput === "object");
    if (!trimmedContent && normalizedAttachments.length === 0 && !hasBlockInput) {
        return res.status(400).json({
            success: false,
            error: "Write a message or attach at least one file.",
        });
    }

    const access = await resolveMiddlemanCaseAccess(caseId, session.user.id);
    if (!access.caseRecord) {
        return res.status(access.status).json({
            success: false,
            error: access.error,
        });
    }

    // Protected Deal cases: closed offers are read-only; a clarification
    // message from the offer recipient keeps the response window alive.
    const chatBlockReason = dealActionBlockReason(access.caseRecord, "chat");
    if (chatBlockReason && !access.roles.isSuperuser) {
        return res.status(409).json({ success: false, error: chatBlockReason });
    }
    await extendOfferWindowOnActivity(access.caseRecord, session.user.id).catch(
        () => null
    );

    const authorRole = resolveMiddlemanAuthorRole(
        access.caseRecord,
        session.user.id,
    );

    let replyTo: MiddlemanMessageReplyRef | null = null;
    const replyId =
        typeof replyToMessageId === "string" ? replyToMessageId.trim() : "";
    if (replyId.length) {
        const targetMessage = await Prisma.middlemanMessage.findFirst({
            where: {
                id: replyId,
                caseId,
            },
        });
        if (!targetMessage) {
            return res.status(400).json({
                success: false,
                error: "Reply target was not found in this case.",
            });
        }
        const parsedTarget = decodeMiddlemanMessageContent(
            targetMessage.content,
        );
        replyTo = {
            messageId: targetMessage.id,
            authorId: targetMessage.authorId,
            excerpt: resolveMiddlemanReplyExcerpt(parsedTarget),
        };
    }

    const storedContent = encodeMiddlemanMessageContent({
        text: trimmedContent,
        attachments: normalizedAttachments,
        replyTo,
        source: "WEB",
        modelReview: stampModelReviewPins(modelReviewInput, session),
        concept: conceptInput,
    });
    // Decode back so the write, the response, and any later GET all serialize from ONE canonical,
    // fully-normalized payload (blocks that failed validation are dropped here, not stored raw).
    const storedPayload = decodeMiddlemanMessageContent(storedContent);
    if (
        !storedPayload.text &&
        storedPayload.attachments.length === 0 &&
        !storedPayload.modelReview &&
        !storedPayload.concept
    ) {
        return res.status(400).json({
            success: false,
            error: "Nothing to send, the attached block was empty or invalid.",
        });
    }

    const created = await Prisma.middlemanMessage.create({
        data: {
            caseId,
            authorId: session.user.id,
            authorRole,
            content: storedContent,
        },
    });

    const attachmentsWithUrls = storedPayload.attachments.map((attachment) => ({
        ...attachment,
        url: resolveMiddlemanAttachmentUrl(attachment),
    }));
    const serializedModelReview = serializeModelReviewForClient(
        storedPayload.modelReview,
    );
    const serializedConcept = serializeConceptForClient(storedPayload.concept);
    const displayText = resolveMiddlemanDisplayText({
        ...storedPayload,
        attachments: attachmentsWithUrls,
    });

    broadcastMiddlemanMessage({
        caseRecord: access.caseRecord,
        authorId: session.user.id,
        authorRole,
        content: displayText,
        attachments: attachmentsWithUrls,
        replyTo,
        messageId: created.id,
    }).catch((error) => {
        console.error("Failed to bridge middleman message to Discord:", error);
    });
    const workflowPhase = deriveMiddlemanWorkflowPhase(access.caseRecord);
    const responseReplyTo = replyTo
        ? {
              ...replyTo,
              authorName:
                  replyTo.authorName ||
                  (replyTo.authorId
                      ? `User ${replyTo.authorId.slice(0, 6)}`
                      : null),
          }
        : null;

    return res.json({
        success: true,
        id: created.id,
        text: storedPayload.text,
        content: displayText,
        excerpt: resolveMiddlemanReplyExcerpt({
            ...storedPayload,
            attachments: attachmentsWithUrls,
        }),
        attachments: attachmentsWithUrls,
        paymentCard: storedPayload.paymentCard,
        docEmbed: storedPayload.docEmbed,
        modelReview: serializedModelReview,
        concept: serializedConcept,
        replyTo: responseReplyTo,
        reactions: [],
        createdAt: created.createdAt.toISOString(),
        authorRole,
        authorId: created.authorId,
        authorName: resolveSessionDisplayName(session),
        authorAvatarUrl: resolveSessionAvatarUrl(session),
        flowStage: workflowPhase,
        flowStageLabel: MIDDLEMAN_PHASE_LABELS[workflowPhase] ?? workflowPhase,
        flowStageTone: MIDDLEMAN_PHASE_TONES[workflowPhase] ?? "info",
    });
}
