import { describe, expect, test } from "bun:test";
import {
    deriveCaseTitle,
    resolveCaseMessagePreview,
} from "../src/services/CaseService/preview";
import { encodeMiddlemanMessageContent } from "../src/services/MiddlemanService/messagePayload";

const ENVELOPE_PREFIX = "__VD_MIDDLEMAN_JSON__";

describe("case list previews", () => {
    test("extracts the project line from a direct-hire first message", () => {
        const title = deriveCaseTitle([
            {
                content: [
                    "Direct hire - Fixed scope",
                    "Project: Obby checkpoint system",
                    "Budget: $250",
                ].join("\n"),
            },
        ]);
        expect(title).toBe("Obby checkpoint system");
    });

    test("extracts the listing title from marketplace-linked cases", () => {
        const title = deriveCaseTitle([
            {
                content: [
                    "Linked from listing: Sword combat framework (abc123XYZ0)",
                    "Buyer profile: someone",
                ].join("\n"),
            },
        ]);
        expect(title).toBe("Sword combat framework");
    });

    test("falls back to the first human-readable line", () => {
        const title = deriveCaseTitle([
            { content: "Need a lobby rebuild for my game.\nMore details soon." },
        ]);
        expect(title).toBe("Need a lobby rebuild for my game.");
    });

    test("never surfaces the middleman JSON envelope", () => {
        const encoded = encodeMiddlemanMessageContent({
            text: "",
            attachments: [
                { url: "https://example.com/file.png", kind: "image" },
            ],
            source: "WEB",
        });
        expect(encoded.startsWith(ENVELOPE_PREFIX)).toBe(true);
        const title = deriveCaseTitle([{ content: encoded }]);
        expect(title.includes(ENVELOPE_PREFIX)).toBe(false);
        expect(title.includes("{")).toBe(false);
        const preview = resolveCaseMessagePreview(encoded);
        expect(preview.includes(ENVELOPE_PREFIX)).toBe(false);
        expect(preview.includes("{")).toBe(false);
        expect(preview.length).toBeGreaterThan(0);
    });

    test("uses envelope text for titles when present", () => {
        const encoded = encodeMiddlemanMessageContent({
            text: "Project: Racing map pass\nKickoff notes attached.",
            source: "WEB",
        });
        expect(deriveCaseTitle([{ content: encoded }])).toBe(
            "Racing map pass"
        );
    });

    test("collapses previews to a single bounded line", () => {
        const preview = resolveCaseMessagePreview(
            `First line\nsecond line ${"x".repeat(300)}`
        );
        expect(preview.includes("\n")).toBe(false);
        expect(preview.length).toBeLessThanOrEqual(120);
    });
});
