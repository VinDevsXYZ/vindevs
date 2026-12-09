/**
 * Grandfather every organization that existed before plans shipped.
 *
 * Organizations were free and unlimited until the paid tier was introduced.
 * Retroactively paywalling what someone already has is the fastest route to
 * chargebacks and public complaints, so every pre-existing organization is
 * marked `grandfathered`: permanently paid, no seat ceiling, never touched by
 * the expiry sweep. Only organizations created after this run start on the free
 * Workroom tier.
 *
 * Idempotent. An organization that already carries a plan state is left exactly
 * as it is, so re-running can neither downgrade a paying customer nor reset a
 * term.
 *
 * Run with the server STOPPED, write-behind is disabled here so mutations
 * flush before exit, and a running server would fight over the same shards.
 *
 * Usage:
 *   node scripts/run-bun.mjs scripts/backfill-org-plans.ts --dry-run
 *   node scripts/run-bun.mjs scripts/backfill-org-plans.ts
 */

import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
);

const dryRun =
    process.argv.includes("--dry-run") || process.argv.includes("--dry");

// Must be set BEFORE importing the prisma client so writes flush synchronously
// rather than sitting in the write-behind queue when the process exits.
process.env.VINDB_WRITE_BEHIND = "0";
process.env.PRISMA_READ_CACHE_ENABLED = "0";

const { Prisma } = await import(path.join(rootDir, "src/utils/prisma"));

const organizations = await Prisma.organization.findMany({});

let grandfathered = 0;
let skipped = 0;

for (const org of organizations) {
    // Anything already carrying a plan decision is left alone: a paid term, an
    // earlier grandfather pass, or an expiry the sweep has already recorded.
    if (org.planStatus && org.planStatus !== "none") {
        skipped += 1;
        continue;
    }

    if (dryRun) {
        console.log(`would grandfather: ${org.name} (${org.slug})`);
        grandfathered += 1;
        continue;
    }

    await Prisma.organization.update({
        where: { id: org.id },
        data: {
            tier: "organization",
            planStatus: "grandfathered",
            planKey: null,
            planStartedAt: org.createdAt,
            // No expiry and no grace window: entitlements resolve these to null
            // for a grandfathered org, and the sweep filters it out entirely.
            planCurrentPeriodEnd: null,
            planGraceEndsAt: null,
            // null = unlimited seats.
            planSeatLimit: null,
            status: org.status ?? "active",
        },
    });
    grandfathered += 1;
}

console.log(
    `${dryRun ? "[dry run] " : ""}organizations: ${organizations.length} total, ${grandfathered} grandfathered, ${skipped} already had a plan state.`,
);

process.exit(0);
