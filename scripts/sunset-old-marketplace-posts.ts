/**
 * Sunset legacy marketplace posts and notify authors to reupload under the
 * updated Marketplace standards.
 *
 * Defaults to dry-run mode. Pass `--execute` to actually delete matching posts
 * and dispatch notifications (`dm: true`).
 *
 * Usage:
 *   node scripts/run-bun.mjs scripts/sunset-old-marketplace-posts.ts
 *   node scripts/run-bun.mjs scripts/sunset-old-marketplace-posts.ts --before=2026-11-01 --execute
 */

import { Prisma } from "@/utils/prisma";
import { createUserNotification } from "@/services/UserNotificationService";

const execute = process.argv.includes("--execute");
const beforeArg = process.argv.find((arg) => arg.startsWith("--before="));
const cutoffIso = beforeArg
    ? beforeArg.slice("--before=".length)
    : "2026-12-01T00:00:00.000Z";
const cutoff = new Date(cutoffIso);

if (Number.isNaN(cutoff.getTime())) {
    console.error(`Invalid --before date: ${cutoffIso}`);
    process.exit(1);
}

async function main() {
    const legacyPosts = await Prisma.marketplacePost.findMany({
        where: {
            createdAt: { lt: cutoff },
        },
        select: {
            post_id: true,
            post_title: true,
            post_status: true,
            author_id: true,
            createdAt: true,
        },
        orderBy: { createdAt: "asc" },
    });

    console.log(
        `[sunset-marketplace] Found ${legacyPosts.length} post(s) created before ${cutoff.toISOString()} (${execute ? "EXECUTE" : "DRY RUN"}).`,
    );

    if (!legacyPosts.length) return;

    const postsByAuthor = new Map<string, string[]>();
    for (const post of legacyPosts) {
        const list = postsByAuthor.get(post.author_id) ?? [];
        list.push(post.post_title || post.post_id);
        postsByAuthor.set(post.author_id, list);
    }

    if (!execute) {
        for (const [authorId, titles] of postsByAuthor) {
            console.log(
                `  [dry-run] Would notify ${authorId} and delete ${titles.length} listing(s): ${titles.slice(0, 3).join(", ")}`,
            );
        }
        console.log(
            "[sunset-marketplace] Re-run with --execute to delete these listings and send reupload notices.",
        );
        return;
    }

    const ids = legacyPosts.map((p) => p.post_id);
    const deleted = await Prisma.marketplacePost.deleteMany({
        where: { post_id: { in: ids } },
    });
    console.log(`[sunset-marketplace] Deleted ${deleted.count} legacy post(s).`);

    let notified = 0;
    for (const [authorId, titles] of postsByAuthor) {
        const sample = titles.slice(0, 2).join(", ");
        const suffix = titles.length > 2 ? ` and ${titles.length - 2} more` : "";
        await createUserNotification({
            userId: authorId,
            kind: "MARKETPLACE_POST_REMOVED",
            title: "Please reupload your Marketplace listing",
            body: `Legacy Marketplace listings (${sample}${suffix}) were cleared during the VinDevs 3.0 release. Please reupload your updated listing on /marketplace/create.`,
            targetHref: "/marketplace/create",
            dm: true,
        }).catch((err) => {
            console.warn(`  Failed to notify ${authorId}:`, err);
        });
        notified += 1;
    }

    console.log(`[sunset-marketplace] Sent reupload notices to ${notified} author(s).`);
}

main()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error("[sunset-marketplace] Error:", err);
        process.exit(1);
    });
