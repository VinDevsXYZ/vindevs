import { Prisma } from "@/utils/prisma";

/**
 * Staff-server guild scoping.
 *
 * `StaffDepartmentAssignment` rows are written with the guild the member was
 * enrolled in (see `enrollStaffMember`), so a moderator hired in the community
 * server carries `guildId = <community guild>`. Staff *work* however happens in
 * the central staff server: marketplace approval cards, portfolio reviews,
 * banlog buttons, appeals and every `/staff` subcommand are routed there.
 *
 * A guard that scopes access to `interaction.guildId` therefore resolves an
 * empty snapshot for real staff the moment they act inside the staff server,
 * which is exactly the "only Marketplace staff can ..." denial staff hit.
 *
 * The staff server (and any department server registered via
 * `/staffserver department`) is a cross-guild console: inside it, department
 * membership still matters but the *guild scope* of that membership must not.
 * This module answers "is this guild one of those consoles?" cheaply, without
 * importing the heavyweight provisioning service (which pulls in discord.js and
 * would create an import cycle through StaffService).
 */

const CACHE_TTL_MS = 60 * 1000;
const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

type ScopeCache = {
    expiresAt: number;
    guildIds: Set<string>;
};

let cache: ScopeCache | null = null;
let inFlight: Promise<Set<string>> | null = null;

const collectDepartmentServerGuildIds = (value: unknown, into: Set<string>) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    for (const raw of Object.values(value as Record<string, unknown>)) {
        // Stored shape is { guildId }, but bare strings are tolerated upstream.
        let guildId = "";
        if (typeof raw === "string") {
            guildId = raw.trim();
        } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
            const candidate = (raw as { guildId?: unknown }).guildId;
            if (typeof candidate === "string") guildId = candidate.trim();
        }
        if (SNOWFLAKE_PATTERN.test(guildId)) into.add(guildId);
    }
};

const loadStaffServerGuildIds = async (): Promise<Set<string>> => {
    const rows = await Prisma.staffServerRegistration
        .findMany({ where: { active: true } })
        .catch(() => [] as Array<{ guildId: string; departmentServers: unknown }>);

    const guildIds = new Set<string>();
    for (const row of rows) {
        if (typeof row.guildId === "string" && row.guildId.trim()) {
            guildIds.add(row.guildId.trim());
        }
        collectDepartmentServerGuildIds(row.departmentServers, guildIds);
    }
    return guildIds;
};

export const getStaffServerScopeGuildIds = async (): Promise<Set<string>> => {
    const now = Date.now();
    if (cache && cache.expiresAt > now) return cache.guildIds;

    if (!inFlight) {
        inFlight = loadStaffServerGuildIds()
            .then((guildIds) => {
                cache = { expiresAt: Date.now() + CACHE_TTL_MS, guildIds };
                return guildIds;
            })
            .finally(() => {
                inFlight = null;
            });
    }

    return inFlight;
};

/**
 * True when `guildId` is the central staff server or a registered department
 * server, i.e. a surface where staff act across every guild they serve.
 */
export const isCrossGuildStaffSurface = async (
    guildId: string | null | undefined
): Promise<boolean> => {
    if (typeof guildId !== "string" || !guildId.trim()) return false;
    const guildIds = await getStaffServerScopeGuildIds();
    return guildIds.has(guildId.trim());
};

/** Drop the cache after a registration change so guards pick it up at once. */
export const invalidateStaffServerScopeCache = () => {
    cache = null;
};
