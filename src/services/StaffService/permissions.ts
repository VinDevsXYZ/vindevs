import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@/utils/prisma";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_RANK_DEFINITIONS,
    STAFF_RANK_ORDER,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import { resolveLocalTestAccessOverride } from "@/services/AuthService/localTestProfiles";
import { isCrossGuildStaffSurface } from "@/services/StaffService/staffServerScope";

type StaffAccessSource = "superuser" | "native" | "none";

export type StaffDepartmentSummary = {
    key: StaffDepartmentKey;
    label: string;
    rank?: StaffRankKey | null;
    rankLabel?: string | null;
    source: StaffAccessSource;
    guildId?: string | null;
};

export type StaffAccessSnapshot = {
    userId: string;
    isSuperuser: boolean;
    source: StaffAccessSource;
    departments: StaffDepartmentSummary[];
    /** The guild this snapshot was resolved for; null when unscoped. */
    scopeGuildId?: string | null;
    /**
     * True when the snapshot was resolved inside a cross-guild staff surface
     * (the central staff server or a registered department server). Guild
     * scoping is lifted there: a moderator enrolled in the community server is
     * still a moderator when they act on a card routed to the staff server.
     */
    crossGuild?: boolean;
};

const departmentLabelMap = new Map(
    STAFF_DEPARTMENT_DEFINITIONS.map((entry) => [entry.key, entry.label])
);
const rankLabelMap = new Map(
    STAFF_RANK_DEFINITIONS.map((entry) => [entry.key, entry.label])
);
const rankOrderIndex = new Map(
    STAFF_RANK_ORDER.map((rank, index) => [rank, index])
);

const makeDepartmentMapKey = (
    key: StaffDepartmentKey,
    guildId?: string | null
) => `${key}:${guildId ?? "global"}`;

const normalizeText = (value: string) =>
    value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();

const departmentKeySet = new Set<string>(
    STAFF_DEPARTMENT_DEFINITIONS.map((entry) => entry.key)
);

export const normalizeDepartmentKey = (
    value: string
): StaffDepartmentKey | null => {
    // Assignments are written with the canonical key (`enrollStaffMember`
    // stores `input.department`), so match those exactly before falling back to
    // the fuzzy label matching used for legacy/imported rows. Without this,
    // `class_hosting` normalised to "class hosting" and matched no rule below,
    // silently dropping every Class Hosting assignment from the snapshot.
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (departmentKeySet.has(trimmed)) return trimmed as StaffDepartmentKey;

    const normalized = normalizeText(value);

    if (normalized.includes("class")) return "class_hosting";
    if (normalized.includes("admission")) return "admissions_evaluators";
    if (normalized.includes("market")) return "marketplace";
    if (
        normalized.includes("scam") ||
        normalized.includes("fraud") ||
        normalized.includes("anti fraud") ||
        normalized.includes("antifraud") ||
        normalized.includes("middleman") ||
        normalized.includes("middle man")
    ) {
        return "scam_investigation";
    }
    if (
        normalized.includes("community") ||
        normalized.includes("representative") ||
        normalized.includes("rep")
    ) {
        return "community_representatives";
    }
    if (normalized.includes("moderation") || normalized.includes("moderator")) {
        return "moderation";
    }
    if (normalized.includes("administration") || normalized.includes("admin")) {
        return "administration";
    }

    return null;
};

export const normalizeRankKey = (value: string): StaffRankKey | null => {
    const normalized = normalizeText(value);

    if (
        normalized.includes("department leader") ||
        normalized.includes("dept leader")
    ) {
        return "department_leader";
    }
    if (normalized.includes("team leader")) return "team_leader";
    if (normalized.includes("management") || normalized.includes("manager")) {
        return "management";
    }
    if (normalized.includes("senior")) return "senior";
    if (normalized.includes("trial") || normalized.includes("intern")) {
        return "trial";
    }
    if (normalized.includes("base")) return "base";

    return null;
};

const isRankHigher = (
    currentRank: StaffRankKey | null | undefined,
    candidateRank: StaffRankKey | null | undefined
) => {
    if (!candidateRank) return false;
    if (!currentRank) return true;
    const currentIndex = rankOrderIndex.get(currentRank);
    const candidateIndex = rankOrderIndex.get(candidateRank);
    if (currentIndex === undefined || candidateIndex === undefined) {
        return false;
    }
    return candidateIndex < currentIndex;
};

const toDepartmentSummary = (
    key: StaffDepartmentKey,
    rank: StaffRankKey | null,
    source: StaffAccessSource,
    guildId?: string | null
): StaffDepartmentSummary => ({
    key,
    label: departmentLabelMap.get(key) ?? key,
    rank,
    rankLabel: rank ? rankLabelMap.get(rank) ?? rank : null,
    source,
    guildId: guildId ?? null,
});

const resolveStoredDepartments = async (
    userId: string,
    options?: { guildId?: string | null }
) => {
    const assignments = await Prisma.staffDepartmentAssignment
        .findMany({
            where: { userId, active: true },
        })
        .catch(() => []);

    const mapped = assignments
        .filter((entry) =>
            options?.guildId
                ? !entry.guildId || entry.guildId === options.guildId
                : true
        )
        .map((entry) => {
            const key = normalizeDepartmentKey(entry.department ?? "");
            if (!key) return null;
            const rank = entry.rank ? normalizeRankKey(entry.rank) : null;
            return toDepartmentSummary(key, rank, "native", entry.guildId ?? null);
        })
        .filter(
            (entry): entry is StaffDepartmentSummary => entry !== null
        );

    return mapped;
};

export const resolveStaffAccessSnapshot = async (
    userId: string,
    options?: {
        guildId?: string | null;
        /**
         * @deprecated Ignored. Staff access is derived purely from
         * `StaffDepartmentAssignment` rows, the Discord-role fallback was
         * removed deliberately and no role→department mapping exists to
         * restore it. Callers still pass this; it grants nothing. Do not rely
         * on it, and do not describe any guard as "role-derived".
         */
        memberRoleIds?: string[];
        /** @deprecated Ignored. Snapshots are not narrowed by candidate guilds. */
        candidateGuildIds?: string[] | null;
    }
): Promise<StaffAccessSnapshot> => {
    // Local testing mode: the synthetic "Test Staff" profile has no DB
    // membership records, so guards resolving fresh snapshots by user id
    // get their departments from the active testing profile instead.
    // Inert unless LOCAL_TEST_DISABLE_AUTH is on in development.
    const localTestOverride = resolveLocalTestAccessOverride(userId);
    if (localTestOverride) {
        return localTestOverride;
    }

    const isSuperuser = canManageVinDevsStaff(userId);
    if (isSuperuser) {
        return {
            userId,
            isSuperuser: true,
            source: "superuser",
            departments: [],
            scopeGuildId: options?.guildId ?? null,
            crossGuild: true,
        };
    }

    // Staff work is routed to the central staff server, but assignments are
    // stored against the guild the member was enrolled in. Scoping to the
    // interaction guild there would filter out every real staff member, so the
    // staff server (and registered department servers) resolve unscoped.
    const requestedGuildId = options?.guildId ?? null;
    const crossGuild = requestedGuildId
        ? await isCrossGuildStaffSurface(requestedGuildId)
        : false;
    const scopeGuildId = crossGuild ? null : requestedGuildId;

    const storedDepartments = await resolveStoredDepartments(userId, {
        guildId: scopeGuildId,
    });

    const merged = new Map<string, StaffDepartmentSummary>();
    const mergeDepartment = (entry: StaffDepartmentSummary) => {
        const mapKey = makeDepartmentMapKey(entry.key, entry.guildId);
        const existing = merged.get(mapKey);
        if (!existing) {
            merged.set(mapKey, entry);
            return;
        }
        if (isRankHigher(existing.rank ?? null, entry.rank ?? null)) {
            merged.set(mapKey, entry);
        }
    };

    storedDepartments.forEach(mergeDepartment);

    let departments = Array.from(merged.values());
    if (scopeGuildId) {
        departments = departments.filter(
            (entry) => !entry.guildId || entry.guildId === scopeGuildId
        );
    }
    departments = departments.filter((entry) => !isHiddenGuildId(entry.guildId));

    const source = departments.length ? "native" : "none";

    return {
        userId,
        isSuperuser: false,
        source,
        departments,
        scopeGuildId: requestedGuildId,
        crossGuild,
    };
};

/**
 * Does this snapshot's entry apply to `guildId`?
 *
 * Global (guild-less) assignments always apply. Inside a cross-guild staff
 * surface the caller's `guildId` is the staff server, which no assignment will
 * ever match, so the scope check is skipped, the snapshot was already resolved
 * unscoped for exactly that reason.
 */
const entryAppliesToGuild = (
    snapshot: StaffAccessSnapshot,
    entry: StaffDepartmentSummary,
    guildId?: string | null
) =>
    snapshot.crossGuild === true ||
    !guildId ||
    !entry.guildId ||
    entry.guildId === guildId;

export const hasDepartment = (
    snapshot: StaffAccessSnapshot,
    department: StaffDepartmentKey,
    options?: { guildId?: string | null }
) =>
    snapshot.isSuperuser ||
    snapshot.departments.some(
        (entry) =>
            entry.key === department &&
            entryAppliesToGuild(snapshot, entry, options?.guildId)
    );

export const hasDepartments = (
    snapshot: StaffAccessSnapshot,
    departments: StaffDepartmentKey[]
) =>
    snapshot.isSuperuser ||
    departments.every((dept) =>
        snapshot.departments.some((entry) => entry.key === dept)
    );

export const hasDepartmentRank = (
    snapshot: StaffAccessSnapshot,
    department: StaffDepartmentKey,
    minimumRank: StaffRankKey,
    options?: { guildId?: string | null }
) => {
    if (snapshot.isSuperuser) return true;
    const minimumIndex = rankOrderIndex.get(minimumRank);
    if (minimumIndex === undefined) return false;

    // A member can hold the same department in several guilds at different
    // ranks. Take the *highest* rank they hold, not whichever row happens to
    // come first, otherwise a moderation lead enrolled elsewhere as base gets
    // denied senior-only tools (appeals) at random.
    return snapshot.departments.some((entry) => {
        if (entry.key !== department || !entry.rank) return false;
        if (!entryAppliesToGuild(snapshot, entry, options?.guildId)) {
            return false;
        }
        const entryIndex = rankOrderIndex.get(entry.rank);
        return entryIndex !== undefined && entryIndex <= minimumIndex;
    });
};

export const hasAnyDepartmentLeader = (snapshot: StaffAccessSnapshot) =>
    snapshot.isSuperuser ||
    snapshot.departments.some((entry) => entry.rank === "department_leader");

export const hasAnyDepartment = (snapshot: StaffAccessSnapshot) =>
    snapshot.isSuperuser || snapshot.departments.length > 0;

export const hasAnyDepartmentOf = (
    snapshot: StaffAccessSnapshot,
    departments: StaffDepartmentKey[]
) =>
    snapshot.isSuperuser ||
    departments.some((dept) =>
        snapshot.departments.some((entry) => entry.key === dept)
    );
