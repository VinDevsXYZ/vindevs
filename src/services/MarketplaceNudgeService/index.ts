import { Prisma } from "@/utils/prisma";
import {
    buildStandardDmEmbed,
    sendUserDirectMessage,
} from "@/services/MessagingService";

// Persistence goes through the model delegates (NOT $runCommandRaw): in VinDB
// local-only mode raw Mongo commands are silently skipped, which used to make
// nudges report success while persisting nothing.
const prismaAny = Prisma as any;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

type NudgeCandidate = {
    key: string;
    title: string;
    lines: string[];
};

const buildCandidate = (post: any): NudgeCandidate | null => {
    const age = Date.now() - new Date(post.createdAt).getTime();
    const views = post.viewCount ?? 0;
    const responses = post.responseCount ?? 0;

    if (age >= 48 * HOUR_MS && responses === 0) {
        return {
            key: "48h-inactive",
            title: "Your listing needs a reset",
            lines: [
                `**${post.post_title ?? "Your listing"}** has been inactive for 48 hours.`,
                "Update the offer, repost, or boost visibility to restart the loop.",
            ],
        };
    }
    if (age >= DAY_MS && views > 0 && responses === 0) {
        return {
            key: "24h-views-no-response",
            title: "Your listing is seen but not converting",
            lines: [
                `${views} view${views === 1 ? "" : "s"} and no responses after 24 hours.`,
                "Improve proof, pricing, title clarity, or boost if the offer is already strong.",
            ],
        };
    }
    if (age >= DAY_MS && views === 0) {
        return {
            key: "24h-no-views",
            title: "Your listing needs distribution",
            lines: [
                "No views after 24 hours.",
                "Repost, broaden the role, share it, or boost visibility.",
            ],
        };
    }
    if (age >= HOUR_MS && views > 0) {
        return {
            key: "1h-first-signal",
            title: "Your listing is getting attention",
            lines: [
                `${views} view${views === 1 ? "" : "s"} already.`,
                "Keep momentum going while the listing is fresh.",
            ],
        };
    }
    if (age >= 10 * MINUTE_MS) {
        return {
            key: "10m-live",
            title: "Your listing is live",
            lines: [
                "Share it or boost it now to create the first signal.",
                "The goal is simple: view, save, response, protected deal.",
            ],
        };
    }
    return null;
};

export const runMarketplaceNudgeSweep = async () => {
    const posts = await prismaAny.marketplacePost.findMany({
        where: {
            post_status: "Approved",
            createdAt: { lte: new Date(Date.now() - 10 * MINUTE_MS) },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
            post_id: true,
            author_id: true,
            post_title: true,
            createdAt: true,
            viewCount: true,
            responseCount: true,
        },
    });

    let created = 0;
    let delivered = 0;

    for (const post of posts) {
        const candidate = buildCandidate(post);
        if (!candidate) continue;

        const postId = post.post_id;
        const existing = await prismaAny.marketplaceNudge.findFirst({
            where: {
                userId: post.author_id,
                postId,
                key: candidate.key,
            },
            select: { id: true },
        });
        if (existing) continue;

        const nudge = await prismaAny.marketplaceNudge.create({
            data: {
                userId: post.author_id,
                postId,
                key: candidate.key,
                status: "PENDING",
                metadata: {
                    title: candidate.title,
                },
            },
        });
        created += 1;

        const sent = await sendUserDirectMessage({
            userId: post.author_id,
            embed: buildStandardDmEmbed({
                title: candidate.title,
                lines: [
                    ...candidate.lines,
                    "",
                    `Open: /marketplace?post=${postId}`,
                ],
                footer: ["VinDevs next best action"],
            }),
        }).catch(() => false);

        if (sent) {
            delivered += 1;
            await prismaAny.marketplaceNudge.update({
                where: { id: nudge.id },
                data: {
                    status: "DELIVERED",
                    deliveredAt: new Date(),
                },
            });
        }
    }

    return { scanned: posts.length, created, delivered };
};
