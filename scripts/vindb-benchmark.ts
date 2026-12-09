/**
 * VinDB micro-benchmark. Measures the hot engine paths against a COPY of the
 * live data directory so real record shapes/volumes are exercised without
 * touching production state.
 *
 * Usage:
 *   node scripts/run-bun.mjs scripts/vindb-benchmark.ts /path/to/data-copy
 *
 * The target directory must be a copy of data/fallback-db (the script refuses
 * to run against the real default directory).
 */

const targetDir = process.argv[2];
if (!targetDir) {
    console.error("Usage: vindb-benchmark.ts <copy-of-fallback-db-dir>");
    process.exit(1);
}
if (targetDir.replace(/\/+$/, "").endsWith("data/fallback-db")) {
    console.error("Refusing to benchmark against the live data directory. Pass a copy.");
    process.exit(1);
}

process.env.VINDB_STORAGE_DIR = targetDir;
process.env.VINDB_FORCE_LOCAL_ONLY = "1";
process.env.PRISMA_READ_CACHE_ENABLED = "0"; // measure the engine, not the TTL cache

const { Prisma, VindbDatabase } = await import("../src/utils/prisma");

const now = () => performance.now();
const fmt = (ms: number) => (ms >= 1 ? `${ms.toFixed(2)}ms` : `${(ms * 1000).toFixed(0)}µs`);

type Stat = { label: string; iterations: number; totalMs: number };
const stats: Stat[] = [];

async function bench(label: string, iterations: number, fn: (i: number) => Promise<unknown>) {
    // warmup
    await fn(0);
    const started = now();
    for (let i = 0; i < iterations; i += 1) {
        await fn(i);
    }
    const totalMs = now() - started;
    stats.push({ label, iterations, totalMs });
    console.log(
        `${label.padEnd(46)} ${String(iterations).padStart(6)}x  total ${fmt(totalMs).padStart(10)}  avg ${fmt(totalMs / iterations).padStart(9)}`,
    );
}

console.log(`\nVinDB benchmark against: ${targetDir}\n`);

const bootStart = now();
await VindbDatabase.warmAllModels();
console.log(`warmAllModels (full boot load)                  1x  total ${fmt(now() - bootStart)}`);

const profiles = await Prisma.userProfile.findMany({ take: 512 });
const profileIds = profiles.map((p: { discordId: string }) => p.discordId);
if (!profileIds.length) {
    console.error("No UserProfile rows found in target dir, wrong directory?");
    process.exit(1);
}
const pick = (i: number) => profileIds[(i * 7919) % profileIds.length]!;

await bench("findUnique UserProfile by discordId", 2000, (i) =>
    Prisma.userProfile.findUnique({ where: { discordId: pick(i) } }),
);

await bench("findFirst UserProfile (miss, filtered)", 200, () =>
    Prisma.userProfile.findFirst({ where: { discordId: "no-such-id-000" } }),
);

await bench("findMany UserProfile take 24", 200, () =>
    Prisma.userProfile.findMany({ take: 24 }),
);

await bench("findMany + where + orderBy + take 24", 100, () =>
    Prisma.userProfile.findMany({
        where: { premiumAccess: false },
        orderBy: { vinylsBalance: "desc" },
        take: 24,
    }),
);

await bench("count UserProfile (filtered)", 100, () =>
    Prisma.userProfile.count({ where: { premiumAccess: false } }),
);

await bench("update UserProfile single field", 40, (i) =>
    Prisma.userProfile.update({
        where: { discordId: pick(i) },
        data: { streakLastClaimed: i },
    }),
);

await bench("small-collection create+delete (FlaggedMessage)", 60, async (i) => {
    const created = await Prisma.flaggedMessage.create({
        data: {
            messageId: `bench-${i}-${Math.random().toString(36).slice(2)}`,
            authorId: "bench-author",
            guildId: "bench-guild",
            channelId: "bench-channel",
            content: "benchmark row",
        },
    });
    await Prisma.flaggedMessage.delete({ where: { id: created.id } });
});

await bench("$transaction (2 reads + 1 write)", 25, (i) =>
    Prisma.$transaction(async (tx: typeof Prisma) => {
        await tx.userProfile.findUnique({ where: { discordId: pick(i) } });
        await tx.guild.findFirst({});
        await tx.userProfile.update({
            where: { discordId: pick(i) },
            data: { streakLastClaimed: i },
        });
    }),
);

// Give any deferred persistence a moment to settle before summarizing so the
// process does not exit with pending writes.
const flushable = VindbDatabase as unknown as { flushPendingPersists?: () => Promise<void> };
if (typeof flushable.flushPendingPersists === "function") {
    const flushStart = now();
    await flushable.flushPendingPersists();
    console.log(`flushPendingPersists (drain write-behind)       1x  total ${fmt(now() - flushStart)}`);
}

console.log("\nJSON_RESULTS " + JSON.stringify(stats));
process.exit(0);
