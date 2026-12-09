export type MiddlemanMessageAttachment = {
    url?: string | null;
    storagePath?: string | null;
    name?: string | null;
    mimeType?: string | null;
    size?: number | null;
    kind?: "image" | "video" | "file" | "audio" | "model";
};

export type MiddlemanMessageReplyRef = {
    messageId: string;
    authorId?: string | null;
    authorName?: string | null;
    excerpt?: string | null;
};

export type MiddlemanMessageReaction = {
    emoji: string;
    count: number;
};

export type MiddlemanMessagePaymentFact = {
    label: string;
    value: string;
};

export type MiddlemanMessagePaymentCard = {
    provider: string | null;
    title: string | null;
    subject: string | null;
    actionLabel: string | null;
    actionUrl: string | null;
    facts: MiddlemanMessagePaymentFact[];
};

/**
 * Inline embed of a slice of a Document Worlds doc (import-from-doc / show-part-of-doc).
 * `snapshotHtml` is the linear HTML of the selected block subset, ALREADY run through the
 * server-side sanitizer (sanitizeDocumentHtml) at insert time, so it is frozen/immutable and
 * safe to render. `docId` + `blockIds` are kept only for the "view live" deep link.
 */
export type MiddlemanMessageDocEmbed = {
    docId: string | null;
    title: string | null;
    icon: string | null;
    blockIds: string[];
    blockCount: number;
    snapshotHtml: string;
    sourceHref: string | null;
};

/** A single red (issue) / green (approved) annotation pin on a 3D model, in model-space coords. */
export type MiddlemanModelPin = {
    id: string;
    x: number;
    y: number;
    z: number;
    status: "issue" | "approved";
    /** "dot" = a point marker (size adjustable), "area" = a highlighted region. */
    kind: "dot" | "area";
    /** Radius in model/world units. 0 = legacy fixed-size dot. */
    radius: number;
    label: string | null;
    authorId: string | null;
    authorName: string | null;
    createdAt: string | null;
};

/** Inline 3D-model review block: a model attachment plus its annotation pins. */
export type MiddlemanMessageModelReview = {
    attachmentUrl: string | null;
    storagePath: string | null;
    fileName: string | null;
    fileSize: number | null;
    format: string | null;
    posterUrl: string | null;
    pins: MiddlemanModelPin[];
};

/**
 * Inline conceptualizer block. `imageUrl` is a flattened raster preview (uploaded to disk).
 * `scene` is an OPAQUE, size-clamped re-editable payload owned entirely by the client
 * (public/ux/concept-pad.js). The server never renders `scene` as HTML, it is replayed into a
 * canvas, so it carries no XSS surface; we only bound its serialized size.
 */
export type MiddlemanMessageConcept = {
    imageUrl: string | null;
    storagePath: string | null;
    title: string | null;
    width: number | null;
    height: number | null;
    scene: unknown | null;
};

export type MiddlemanMessagePayload = {
    text: string;
    attachments: MiddlemanMessageAttachment[];
    replyTo: MiddlemanMessageReplyRef | null;
    reactions: MiddlemanMessageReaction[];
    paymentCard: MiddlemanMessagePaymentCard | null;
    docEmbed: MiddlemanMessageDocEmbed | null;
    modelReview: MiddlemanMessageModelReview | null;
    concept: MiddlemanMessageConcept | null;
    source: "WEB" | "DISCORD" | null;
    discordMessageId: string | null;
};

/** Upper bound on the re-editable concept scene (serialized) before we degrade to image-only. */
const MAX_CONCEPT_SCENE_CHARS = 600_000;
/** Upper bound on a single inline doc-embed snapshot. */
const MAX_DOC_EMBED_HTML_CHARS = 60_000;

const META_PREFIX = "__VD_MIDDLEMAN_JSON__:";
const MESSAGE_ID_PATTERN = /^[a-z0-9]{10,}$/i;

const cleanText = (value: unknown) =>
    typeof value === "string" ? value.trim() : "";

const clampExcerpt = (value: string) =>
    value.length > 200 ? value.slice(0, 197) + "..." : value;

const resolveAttachmentLabel = (
    attachment: MiddlemanMessageAttachment | null,
) => {
    if (!attachment) return "attachment";
    const name = cleanText(attachment.name);
    if (name) return name;
    if (attachment.kind === "image") return "image";
    if (attachment.kind === "video") return "video";
    if (attachment.kind === "model") return "3D model";
    return "attachment";
};

const normalizeAttachmentKind = (
    value: unknown,
    mimeType: string,
    candidateUrl: string,
): "image" | "video" | "file" | "audio" | "model" => {
    if (
        value === "image" ||
        value === "video" ||
        value === "file" ||
        value === "audio" ||
        value === "model"
    ) {
        return value;
    }
    if (mimeType.startsWith("image/")) return "image";
    if (mimeType.startsWith("video/")) return "video";
    if (mimeType.startsWith("audio/")) return "audio";
    if (/\.(png|jpe?g|gif|webp|svg|avif)(\?|#|$)/i.test(candidateUrl)) {
        return "image";
    }
    if (/\.(mp4|webm|mov|m4v|avi)(\?|#|$)/i.test(candidateUrl)) {
        return "video";
    }
    if (
        /\.(mp3|ogg|oga|wav|m4a|aac|flac|weba|webm)(\?|#|$)/i.test(candidateUrl)
    ) {
        return "audio";
    }
    if (/\.(glb|gltf|obj|stl|fbx|ply)(\?|#|$)/i.test(candidateUrl)) {
        return "model";
    }
    return "file";
};

const normalizeAttachment = (
    value: unknown,
): MiddlemanMessageAttachment | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const storagePathRaw = cleanText(record.storagePath);
    const urlRaw = cleanText(record.url);
    const nameRaw = cleanText(record.name);
    const mimeTypeRaw = cleanText(record.mimeType).toLowerCase();
    const sizeValue = Number(record.size);
    const storagePath = storagePathRaw || null;
    const url = urlRaw || null;
    if (!storagePath && !url) return null;
    const candidateUrl = url || storagePath || "";
    return {
        storagePath,
        url,
        name: nameRaw || null,
        mimeType: mimeTypeRaw || null,
        size: Number.isFinite(sizeValue) && sizeValue >= 0 ? sizeValue : null,
        kind: normalizeAttachmentKind(record.kind, mimeTypeRaw, candidateUrl),
    };
};

const normalizeAttachments = (value: unknown) => {
    if (!Array.isArray(value)) return [] as MiddlemanMessageAttachment[];
    return value
        .map((entry) => normalizeAttachment(entry))
        .filter((entry): entry is MiddlemanMessageAttachment => Boolean(entry))
        .slice(0, 8);
};

const normalizeReplyRef = (value: unknown): MiddlemanMessageReplyRef | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const messageId = cleanText(record.messageId);
    if (!MESSAGE_ID_PATTERN.test(messageId)) return null;
    return {
        messageId,
        authorId: cleanText(record.authorId) || null,
        authorName: cleanText(record.authorName) || null,
        excerpt: clampExcerpt(cleanText(record.excerpt)) || null,
    };
};

const normalizeReactions = (value: unknown) => {
    if (!Array.isArray(value)) return [] as MiddlemanMessageReaction[];
    return value
        .map((entry) => {
            if (!entry || typeof entry !== "object") return null;
            const record = entry as Record<string, unknown>;
            const emoji = cleanText(record.emoji);
            const count = Number(record.count);
            if (!emoji || !Number.isFinite(count) || count <= 0) return null;
            return {
                emoji,
                count: Math.max(1, Math.floor(count)),
            } satisfies MiddlemanMessageReaction;
        })
        .filter((entry): entry is MiddlemanMessageReaction => Boolean(entry))
        .slice(0, 20);
};

const normalizePaymentFact = (
    value: unknown,
): MiddlemanMessagePaymentFact | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const label = cleanText(record.label).slice(0, 60);
    const factValue = cleanText(record.value).slice(0, 220);
    if (!label || !factValue) return null;
    return {
        label,
        value: factValue,
    };
};

const normalizePaymentCard = (
    value: unknown,
): MiddlemanMessagePaymentCard | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const provider = cleanText(record.provider).slice(0, 32) || null;
    const title = cleanText(record.title).slice(0, 80) || null;
    const subject = cleanText(record.subject).slice(0, 160) || null;
    const actionLabel = cleanText(record.actionLabel).slice(0, 80) || null;
    const actionUrl = cleanText(record.actionUrl);
    const facts = Array.isArray(record.facts)
        ? record.facts
              .map((entry) => normalizePaymentFact(entry))
              .filter((entry): entry is MiddlemanMessagePaymentFact =>
                  Boolean(entry),
              )
              .slice(0, 8)
        : [];
    const normalizedActionUrl =
        actionUrl && /^https?:\/\//i.test(actionUrl) ? actionUrl : null;
    if (!title && !subject && !normalizedActionUrl && facts.length === 0) {
        return null;
    }
    return {
        provider,
        title,
        subject,
        actionLabel,
        actionUrl: normalizedActionUrl,
        facts,
    };
};

const BLOCK_ID_PATTERN = /^b_[a-z0-9]{2,24}$/i;
const RELATIVE_HREF_PATTERN = /^\/[a-z0-9][\w\-./]*$/i;

/** Accept an internal relative path (/workspaces/documents/:id) or an absolute http(s) URL. */
const normalizeInternalHref = (value: unknown): string | null => {
    const href = cleanText(value);
    if (!href) return null;
    if (RELATIVE_HREF_PATTERN.test(href)) return href.slice(0, 400);
    if (/^https?:\/\//i.test(href)) return href.slice(0, 400);
    return null;
};

/**
 * Accept media URLs the app itself produced: signed /api/media/... or unsigned /media/...
 * relative paths, or absolute http(s). Rejects javascript:, data:, and other schemes.
 */
const normalizeMediaUrl = (value: unknown): string | null => {
    const url = cleanText(value);
    if (!url) return null;
    if (url.startsWith("/media/") || url.startsWith("/api/media/")) {
        return url.slice(0, 600);
    }
    if (/^https?:\/\//i.test(url)) return url.slice(0, 600);
    return null;
};

const normalizeDocEmbed = (
    value: unknown,
): MiddlemanMessageDocEmbed | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const snapshotHtml = typeof record.snapshotHtml === "string"
        ? record.snapshotHtml.slice(0, MAX_DOC_EMBED_HTML_CHARS)
        : "";
    if (!snapshotHtml) return null;
    const blockIds = Array.isArray(record.blockIds)
        ? record.blockIds
              .map((entry) => cleanText(entry))
              .filter((id) => BLOCK_ID_PATTERN.test(id))
              .slice(0, 200)
        : [];
    const blockCountRaw = Number(record.blockCount);
    return {
        docId: cleanText(record.docId).slice(0, 64) || null,
        title: cleanText(record.title).slice(0, 200) || null,
        icon: cleanText(record.icon).slice(0, 16) || null,
        blockIds,
        blockCount:
            Number.isFinite(blockCountRaw) && blockCountRaw > 0
                ? Math.floor(blockCountRaw)
                : blockIds.length,
        snapshotHtml,
        sourceHref: normalizeInternalHref(record.sourceHref),
    };
};

const normalizeModelPin = (value: unknown): MiddlemanModelPin | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const id = cleanText(record.id).slice(0, 40);
    if (!id) return null;
    const x = Number(record.x);
    const y = Number(record.y);
    const z = Number(record.z);
    if (![x, y, z].every((n) => Number.isFinite(n))) return null;
    const statusRaw = cleanText(record.status).toLowerCase();
    const status: "issue" | "approved" =
        statusRaw === "approved" ? "approved" : "issue";
    const clampCoord = (n: number) => Math.max(-100000, Math.min(100000, n));
    const kind: "dot" | "area" =
        cleanText(record.kind).toLowerCase() === "area" ? "area" : "dot";
    const radiusRaw = Number(record.radius);
    const radius = Number.isFinite(radiusRaw)
        ? Math.max(0, Math.min(100000, radiusRaw))
        : 0;
    return {
        id,
        x: clampCoord(x),
        y: clampCoord(y),
        z: clampCoord(z),
        status,
        kind,
        radius,
        label: cleanText(record.label).slice(0, 280) || null,
        authorId: cleanText(record.authorId).slice(0, 64) || null,
        authorName: cleanText(record.authorName).slice(0, 120) || null,
        createdAt: cleanText(record.createdAt).slice(0, 40) || null,
    };
};

const normalizeModelReview = (
    value: unknown,
): MiddlemanMessageModelReview | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const attachmentUrl = normalizeMediaUrl(record.attachmentUrl);
    const storagePath = cleanText(record.storagePath).slice(0, 600) || null;
    if (!attachmentUrl && !storagePath) return null;
    const pins = Array.isArray(record.pins)
        ? record.pins
              .map((entry) => normalizeModelPin(entry))
              .filter((entry): entry is MiddlemanModelPin => Boolean(entry))
              .slice(0, 200)
        : [];
    const fileSizeValue = Number(record.fileSize);
    return {
        attachmentUrl,
        storagePath,
        fileName: cleanText(record.fileName).slice(0, 200) || null,
        fileSize:
            Number.isFinite(fileSizeValue) && fileSizeValue >= 0
                ? fileSizeValue
                : null,
        format: cleanText(record.format).slice(0, 12).toLowerCase() || null,
        posterUrl: normalizeMediaUrl(record.posterUrl),
        pins,
    };
};

const normalizeConcept = (
    value: unknown,
): MiddlemanMessageConcept | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const imageUrl = normalizeMediaUrl(record.imageUrl);
    const storagePath = cleanText(record.storagePath).slice(0, 600) || null;
    if (!imageUrl && !storagePath) return null;
    const widthValue = Number(record.width);
    const heightValue = Number(record.height);
    // `scene` is opaque; keep it only when it round-trips within the size bound, else degrade
    // gracefully to an image-only (non-re-editable) concept.
    let scene: unknown | null = null;
    if (record.scene && typeof record.scene === "object") {
        try {
            const serialized = JSON.stringify(record.scene);
            if (serialized && serialized.length <= MAX_CONCEPT_SCENE_CHARS) {
                scene = JSON.parse(serialized);
            }
        } catch {
            scene = null;
        }
    }
    return {
        imageUrl,
        storagePath,
        title: cleanText(record.title).slice(0, 160) || null,
        width:
            Number.isFinite(widthValue) && widthValue > 0
                ? Math.floor(widthValue)
                : null,
        height:
            Number.isFinite(heightValue) && heightValue > 0
                ? Math.floor(heightValue)
                : null,
        scene,
    };
};

const normalizePayloadObject = (value: Record<string, unknown>) => {
    const sourceValue = cleanText(value.source).toUpperCase();
    return {
        text: cleanText(value.text),
        attachments: normalizeAttachments(value.attachments),
        replyTo: normalizeReplyRef(value.replyTo),
        reactions: normalizeReactions(value.reactions),
        paymentCard: normalizePaymentCard(value.paymentCard),
        docEmbed: normalizeDocEmbed(value.docEmbed),
        modelReview: normalizeModelReview(value.modelReview),
        concept: normalizeConcept(value.concept),
        source:
            sourceValue === "WEB" || sourceValue === "DISCORD"
                ? (sourceValue as "WEB" | "DISCORD")
                : null,
        discordMessageId: cleanText(value.discordMessageId) || null,
    } satisfies MiddlemanMessagePayload;
};

// CRITICAL: any new payload field that carries content MUST be listed here, or encode() stores the
// bare text string and silently drops the block on save (a data-loss bug that still typechecks).
const hasMetadata = (payload: MiddlemanMessagePayload) =>
    payload.attachments.length > 0 ||
    Boolean(payload.replyTo) ||
    payload.reactions.length > 0 ||
    Boolean(payload.paymentCard) ||
    Boolean(payload.docEmbed) ||
    Boolean(payload.modelReview) ||
    Boolean(payload.concept) ||
    payload.source !== null ||
    Boolean(payload.discordMessageId);

export const resolveMiddlemanDisplayText = (
    payload: MiddlemanMessagePayload,
) => {
    if (payload.text) return payload.text;
    if (payload.paymentCard?.subject)
        return clampExcerpt(payload.paymentCard.subject);
    if (payload.paymentCard?.title)
        return clampExcerpt(payload.paymentCard.title);
    return resolveMiddlemanReplyExcerpt(payload);
};

export const resolveMiddlemanPrimaryText = (payload: MiddlemanMessagePayload) =>
    payload.text;

export const resolveMiddlemanReplyExcerpt = (
    payload: MiddlemanMessagePayload,
) => {
    if (payload.text) return clampExcerpt(payload.text);
    if (payload.paymentCard?.subject) {
        return clampExcerpt(payload.paymentCard.subject);
    }
    if (payload.paymentCard?.title) {
        return clampExcerpt(payload.paymentCard.title);
    }
    if (payload.docEmbed) {
        return clampExcerpt(
            payload.docEmbed.title
                ? `Shared from doc: ${payload.docEmbed.title}`
                : "Shared a document excerpt.",
        );
    }
    if (payload.modelReview) {
        const openIssues = payload.modelReview.pins.filter(
            (pin) => pin.status === "issue",
        ).length;
        const base = payload.modelReview.fileName
            ? `3D review: ${payload.modelReview.fileName}`
            : "Shared a 3D model for review.";
        return clampExcerpt(
            openIssues > 0 ? `${base} (${openIssues} open)` : base,
        );
    }
    if (payload.concept) {
        return clampExcerpt(
            payload.concept.title
                ? `Concept: ${payload.concept.title}`
                : "Shared a concept sketch.",
        );
    }
    if (payload.attachments.length === 1) {
        return clampExcerpt(
            `Shared ${resolveAttachmentLabel(payload.attachments[0])}.`,
        );
    }
    if (payload.attachments.length > 1) {
        return `Shared ${payload.attachments.length} attachments.`;
    }
    return "Update posted.";
};

// Single source of truth for a bare/plain-text payload. Keeping this in one place means a new
// payload field cannot be forgotten in one of the (previously duplicated) decode fallbacks.
const plainTextPayload = (text: string): MiddlemanMessagePayload => ({
    text,
    attachments: [],
    replyTo: null,
    reactions: [],
    paymentCard: null,
    docEmbed: null,
    modelReview: null,
    concept: null,
    source: null,
    discordMessageId: null,
});

export const decodeMiddlemanMessageContent = (
    raw: string | null | undefined,
): MiddlemanMessagePayload => {
    const content = cleanText(raw);
    if (!content) return plainTextPayload("");
    if (!content.startsWith(META_PREFIX)) return plainTextPayload(content);
    try {
        const decoded = JSON.parse(content.slice(META_PREFIX.length));
        if (!decoded || typeof decoded !== "object") {
            throw new Error("Invalid middleman payload.");
        }
        return normalizePayloadObject(decoded as Record<string, unknown>);
    } catch {
        return plainTextPayload(content);
    }
};

export const encodeMiddlemanMessageContent = (input: {
    text?: string | null;
    attachments?: unknown;
    replyTo?: unknown;
    reactions?: unknown;
    paymentCard?: unknown;
    docEmbed?: unknown;
    modelReview?: unknown;
    concept?: unknown;
    source?: unknown;
    discordMessageId?: unknown;
}) => {
    const normalized = normalizePayloadObject({
        text: input.text,
        attachments: input.attachments,
        replyTo: input.replyTo,
        reactions: input.reactions,
        paymentCard: input.paymentCard,
        docEmbed: input.docEmbed,
        modelReview: input.modelReview,
        concept: input.concept,
        source: input.source,
        discordMessageId: input.discordMessageId,
    });
    if (!hasMetadata(normalized)) {
        return normalized.text;
    }
    return META_PREFIX + JSON.stringify(normalized);
};

export const extractMiddlemanReferenceFromDiscordMessage = (message: {
    content?: string | null;
    embeds?: Array<{ footer?: { text?: string | null } }>;
}) => {
    const sources = [
        cleanText(message.content),
        ...(Array.isArray(message.embeds)
            ? message.embeds
                  .map((embed) => cleanText(embed?.footer?.text))
                  .filter(Boolean)
            : []),
    ];
    const combined = sources.join(" ");
    if (!combined) {
        return {
            caseId: null as string | null,
            messageId: null as string | null,
        };
    }
    const caseMatch = combined.match(/Case ID:\s*([a-z0-9]+)/i);
    const messageMatch = combined.match(/Message Ref:\s*([a-z0-9]+)/i);
    return {
        caseId: caseMatch?.[1] ?? null,
        messageId: messageMatch?.[1] ?? null,
    };
};
