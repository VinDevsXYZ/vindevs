import { describe, expect, test } from "bun:test";
import {
    canonicalXAccountUrl,
    parseXTimelinePayload,
    resolveXUsername,
} from "../src/services/XFeedService/parsing";

describe("X account references", () => {
    test("accepts handles and X/Twitter profile URLs", () => {
        expect(resolveXUsername("@VinDevsHQ")).toBe("VinDevsHQ");
        expect(resolveXUsername("https://x.com/VinDevsHQ")).toBe("VinDevsHQ");
        expect(resolveXUsername("twitter.com/VinDevsHQ/status/123")).toBe(
            "VinDevsHQ",
        );
        expect(canonicalXAccountUrl("VinDevsHQ")).toBe(
            "https://x.com/vindevshq",
        );
    });

    test("rejects non-profile and invalid references", () => {
        expect(resolveXUsername("https://example.com/VinDevsHQ")).toBeNull();
        expect(resolveXUsername("https://x.com/home")).toBeNull();
        expect(resolveXUsername("@this_handle_is_far_too_long")).toBeNull();
    });
});

describe("X timeline parsing", () => {
    test("maps authored posts, media, and public metrics", () => {
        const posts = parseXTimelinePayload(
            {
                data: [
                    {
                        id: "1900000000000000001",
                        text: "New VinDevs release https://t.co/media",
                        created_at: "2026-07-16T10:30:00.000Z",
                        attachments: { media_keys: ["3_abc"] },
                        entities: {
                            urls: [
                                {
                                    url: "https://t.co/media",
                                    media_key: "3_abc",
                                },
                            ],
                        },
                        public_metrics: {
                            reply_count: 4,
                            retweet_count: 7,
                            like_count: 42,
                            quote_count: 2,
                        },
                    },
                ],
                includes: {
                    media: [
                        {
                            media_key: "3_abc",
                            type: "photo",
                            url: "https://pbs.twimg.com/media/example.jpg",
                        },
                    ],
                },
            },
            {
                accountId: "account-1",
                username: "VinDevsHQ",
                authorName: "VinDevs",
                profileImageUrl: "https://pbs.twimg.com/profile.jpg",
                accent: "#f5f5f5",
            },
        );

        expect(posts).toHaveLength(1);
        expect(posts[0]).toMatchObject({
            accountId: "account-1",
            postId: "1900000000000000001",
            text: "New VinDevs release",
            url: "https://x.com/VinDevsHQ/status/1900000000000000001",
            mediaUrl: "https://pbs.twimg.com/media/example.jpg",
            mediaType: "photo",
            replyCount: 4,
            repostCount: 7,
            likeCount: 42,
            quoteCount: 2,
        });
    });

    test("ignores duplicate and malformed timeline rows", () => {
        const posts = parseXTimelinePayload(
            {
                data: [
                    {
                        id: "1900000000000000002",
                        text: "Valid",
                        created_at: "2026-07-16T10:30:00.000Z",
                    },
                    {
                        id: "1900000000000000002",
                        text: "Duplicate",
                        created_at: "2026-07-16T10:31:00.000Z",
                    },
                    {
                        id: "bad",
                        text: "Malformed",
                        created_at: "not-a-date",
                    },
                ],
            },
            {
                accountId: "account-1",
                username: "VinDevsHQ",
                authorName: "VinDevs",
                profileImageUrl: null,
                accent: null,
            },
        );

        expect(posts.map((post) => post.text)).toEqual(["Valid"]);
    });
});
