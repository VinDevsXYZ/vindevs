import "dotenv/config";
import Configuration from "../src/Configuration.ts";
import { Prisma } from "../src/utils/prisma.ts";

// Uses the Guild model delegate (NOT $runCommandRaw) so the write is
// intercepted and persisted by VinDB in local-only mode. The obsolete
// "isPrimary" flag is no longer unset: it is not part of the schema, so VinDB
// never stores it, and the retired external Mongo primary no longer matters.
const mainServerId = Configuration.discordApp.servers.main;

const flaggedMain = await Prisma.guild.updateMany({
    where: { id: mainServerId },
    data: { isMainServer: true },
});
const clearedOthers = await Prisma.guild.updateMany({
    where: { id: { not: mainServerId } },
    data: { isMainServer: false },
});

console.log(JSON.stringify({ flaggedMain, clearedOthers }, null, 2));
