import {
    decodeMiddlemanMessageContent,
    resolveMiddlemanDisplayText,
} from "@/services/MiddlemanService/messagePayload";

const PROJECT_TITLE_LINE = /^\s*(?:Project|Deal|Title)\s*:\s*(.+)$/im;
const LINKED_LISTING_LINE =
    /^\s*Linked from listing:\s*(.+?)(?:\s*\([A-Za-z0-9_-]{6,}\))?\s*$/im;

const clampSingleLine = (value: string, limit: number) => {
    const collapsed = value.replace(/\s+/g, " ").trim();
    if (!collapsed) return "";
    return collapsed.length > limit
        ? `${collapsed.slice(0, Math.max(0, limit - 3)).trimEnd()}...`
        : collapsed;
};

/**
 * Derives a clean, human-readable case title from the earliest case
 * messages. Never returns raw stored content, everything is routed
 * through the middleman payload decoder so the __VD_MIDDLEMAN_JSON__
 * envelope can never leak into UI.
 */
export const deriveCaseTitle = (
    messages: Array<{ content: string | null }>
) => {
    const payloads = messages.map((message) =>
        decodeMiddlemanMessageContent(message.content)
    );
    for (const payload of payloads) {
        const display = resolveMiddlemanDisplayText(payload);
        const match =
            display.match(PROJECT_TITLE_LINE) ??
            display.match(LINKED_LISTING_LINE);
        if (match?.[1]) return clampSingleLine(match[1], 90);
    }
    for (const payload of payloads) {
        if (!payload.text) continue;
        const firstLine = payload.text
            .split("\n")
            .map((line) => line.trim())
            .find(Boolean);
        if (firstLine) return clampSingleLine(firstLine, 90);
    }
    return "";
};

/**
 * Safe one-line preview of a stored middleman message. Decodes the
 * payload envelope first so internal JSON never surfaces.
 */
export const resolveCaseMessagePreview = (
    content: string | null | undefined
) =>
    clampSingleLine(
        resolveMiddlemanDisplayText(decodeMiddlemanMessageContent(content)),
        120
    );
