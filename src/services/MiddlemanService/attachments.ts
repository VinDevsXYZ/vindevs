import { signMediaPath } from "@/services/MediaService/signedUrls";
import type { MiddlemanMessageAttachment, MiddlemanMessagePayload } from "@/services/MiddlemanService/messagePayload";

const ATTACHMENT_URL_TTL_SECONDS = 60 * 60 * 24 * 7;

/**
 * Resolve a browser-usable URL for a middleman message attachment. Stored
 * documents are signed so the case room (server-rendered or live) can display
 * them; external links are passed through untouched. Shared by the case page
 * and the message API so both sign identically.
 */
export const resolveMiddlemanAttachmentUrl = (
    attachment: MiddlemanMessageAttachment,
): string => {
    const storagePath =
        typeof attachment.storagePath === "string"
            ? attachment.storagePath.trim()
            : "";
    if (
        storagePath.startsWith("/api/media/documents") ||
        storagePath.startsWith("/api/media/audio") ||
        storagePath.startsWith("/api/media/models")
    ) {
        return signMediaPath(storagePath, ATTACHMENT_URL_TTL_SECONDS);
    }
    if (
        storagePath.startsWith("/media/documents") ||
        storagePath.startsWith("/media/audio") ||
        storagePath.startsWith("/media/models")
    ) {
        return storagePath;
    }
    const url = typeof attachment.url === "string" ? attachment.url.trim() : "";
    if (/^https?:\/\//i.test(url)) return url;
    return /^https?:\/\//i.test(storagePath) ? storagePath : "";
};

/**
 * Re-resolve the model + concept media URLs from their canonical storagePath (signing under R2)
 * on every render, exactly like the message API does, so a server-rendered block never carries a
 * stale signed URL. Attachments are resolved inside renderMessageAttachments already; docEmbed has
 * no media.
 */
export const resolveMessageBlockMedia = (
    payload: MiddlemanMessagePayload,
): MiddlemanMessagePayload => {
    const modelReview = payload.modelReview
        ? {
              ...payload.modelReview,
              attachmentUrl:
                  payload.modelReview.storagePath ||
                  payload.modelReview.attachmentUrl
                      ? resolveMiddlemanAttachmentUrl({
                            storagePath: payload.modelReview.storagePath,
                            url: payload.modelReview.attachmentUrl,
                        })
                      : null,
              posterUrl: payload.modelReview.posterUrl
                  ? resolveMiddlemanAttachmentUrl({
                        storagePath: payload.modelReview.posterUrl,
                        url: payload.modelReview.posterUrl,
                    })
                  : null,
          }
        : null;
    const concept = payload.concept
        ? {
              ...payload.concept,
              imageUrl:
                  payload.concept.storagePath || payload.concept.imageUrl
                      ? resolveMiddlemanAttachmentUrl({
                            storagePath: payload.concept.storagePath,
                            url: payload.concept.imageUrl,
                        })
                      : null,
          }
        : null;
    return { ...payload, modelReview, concept };
};
