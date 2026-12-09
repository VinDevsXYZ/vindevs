const BLOCKED_MEDIA_HOSTS = [
    "pornhub.com",
    "xvideos.com",
    "xnxx.com",
    "onlyfans.com",
    "rule34.",
    "nhentai.",
    "e621.",
    "gelbooru.",
    "danbooru.",
];

const IMAGE_URL_PATTERN =
    /https?:\/\/[^\s)]+\.(?:png|jpe?g|webp|gif)(?:\?[^\s)]*)?/gi;

export function extractImageUrls(text: string): string[] {
    const matches = text.match(IMAGE_URL_PATTERN) ?? [];
    return [...new Set(matches)].slice(0, 4);
}

/**
 * Automated nudity and adult-media guard for feed posts and replies.
 * Uses OpenAI's multimodal moderation endpoint when `OPENAI_API_KEY` is configured,
 * and enforces domain/host safety checks in all environments.
 */
export async function checkFeedMediaSafety(
    body: string,
): Promise<{ ok: true } | { error: string }> {
    const urls = extractImageUrls(body);
    for (const raw of urls) {
        const lower = raw.toLowerCase();
        if (BLOCKED_MEDIA_HOSTS.some((host) => lower.includes(host))) {
            return {
                error: "This image source is blocked by automated safety checks.",
            };
        }
    }

    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey || urls.length === 0) {
        return { ok: true };
    }

    try {
        const inputs: Array<
            | { type: "text"; text: string }
            | { type: "image_url"; image_url: { url: string } }
        > = [
            { type: "text", text: body.slice(0, 1000) },
            ...urls.map((url) => ({
                type: "image_url" as const,
                image_url: { url },
            })),
        ];

        const response = await fetch("https://api.openai.com/v1/moderations", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
                model: "omni-moderation-latest",
                input: inputs,
            }),
            signal: AbortSignal.timeout(6000),
        });

        if (!response.ok) return { ok: true };
        const data = (await response.json()) as {
            results?: Array<{
                flagged?: boolean;
                categories?: Record<string, boolean>;
            }>;
        };
        const result = data?.results?.[0];
        if (
            result?.flagged &&
            (result.categories?.sexual || result.categories?.["sexual/minors"])
        ) {
            return {
                error: "This image was flagged for explicit content by automated safety checks and could not be posted.",
            };
        }
    } catch {
        // Never block normal posts if the external moderation service times out.
    }

    return { ok: true };
}

/**
 * Automated nudity and adult-media guard for directly uploaded image buffers.
 */
export async function checkImageBufferSafety(
    buffer: Buffer,
    mimeType: string,
): Promise<{ ok: true } | { error: string }> {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey || !buffer.length) {
        return { ok: true };
    }

    const safeMime = mimeType.startsWith("image/") ? mimeType : "image/png";
    try {
        const response = await fetch("https://api.openai.com/v1/moderations", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
                model: "omni-moderation-latest",
                input: [
                    {
                        type: "image_url",
                        image_url: {
                            url: `data:${safeMime};base64,${buffer.toString("base64")}`,
                        },
                    },
                ],
            }),
            signal: AbortSignal.timeout(6000),
        });

        if (!response.ok) return { ok: true };
        const data = (await response.json()) as {
            results?: Array<{
                flagged?: boolean;
                categories?: Record<string, boolean>;
            }>;
        };
        const result = data?.results?.[0];
        if (
            result?.flagged &&
            (result.categories?.sexual || result.categories?.["sexual/minors"])
        ) {
            return {
                error: "This photo was flagged for explicit content by automated safety checks and could not be uploaded.",
            };
        }
    } catch {
        // Never block normal uploads if the external moderation service times out.
    }

    return { ok: true };
}
