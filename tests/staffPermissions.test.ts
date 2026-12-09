import { describe, expect, test } from "bun:test";
import {
    hasDepartment,
    hasDepartmentRank,
    normalizeDepartmentKey,
    type StaffAccessSnapshot,
    type StaffDepartmentSummary,
} from "../src/services/StaffService/permissions";
import { STAFF_DEPARTMENT_DEFINITIONS } from "../src/services/StaffService/definitions";

const COMMUNITY_GUILD = "111111111111111111";
const STAFF_SERVER = "222222222222222222";

const dept = (
    partial: Partial<StaffDepartmentSummary> &
        Pick<StaffDepartmentSummary, "key">,
): StaffDepartmentSummary => ({
    label: partial.key,
    rank: null,
    rankLabel: null,
    source: "native",
    guildId: null,
    ...partial,
});

const snapshot = (
    departments: StaffDepartmentSummary[],
    extra: Partial<StaffAccessSnapshot> = {},
): StaffAccessSnapshot => ({
    userId: "user-1",
    isSuperuser: false,
    source: departments.length ? "native" : "none",
    departments,
    ...extra,
});

describe("normalizeDepartmentKey", () => {
    // Assignments are written with the canonical key, so every key must survive
    // a round-trip. `class_hosting` used to normalise to "class hosting", match
    // no heuristic, and drop the assignment on the floor.
    test("round-trips every canonical department key", () => {
        for (const definition of STAFF_DEPARTMENT_DEFINITIONS) {
            expect(normalizeDepartmentKey(definition.key)).toBe(definition.key);
        }
    });

    test("round-trips every department label", () => {
        for (const definition of STAFF_DEPARTMENT_DEFINITIONS) {
            expect(normalizeDepartmentKey(definition.label)).toBe(
                definition.key,
            );
        }
    });

    test("still resolves legacy free-text departments", () => {
        expect(normalizeDepartmentKey("Marketplace Team")).toBe("marketplace");
        expect(normalizeDepartmentKey("Anti-Fraud")).toBe("scam_investigation");
        expect(normalizeDepartmentKey("Moderators")).toBe("moderation");
        expect(normalizeDepartmentKey("Class Hosts")).toBe("class_hosting");
    });

    test("returns null for unknown departments", () => {
        expect(normalizeDepartmentKey("Landscaping")).toBeNull();
    });
});

describe("hasDepartment guild scoping", () => {
    const communityMarketplace = snapshot([
        dept({ key: "marketplace", guildId: COMMUNITY_GUILD }),
    ]);

    test("matches within the department's own guild", () => {
        expect(
            hasDepartment(communityMarketplace, "marketplace", {
                guildId: COMMUNITY_GUILD,
            }),
        ).toBe(true);
    });

    test("does not leak into an unrelated guild", () => {
        expect(
            hasDepartment(communityMarketplace, "marketplace", {
                guildId: "999999999999999999",
            }),
        ).toBe(false);
    });

    // The regression: review cards are routed to the central staff server, so
    // the guard's guildId is the staff server, which no assignment matches.
    test("cross-guild snapshots ignore the guild scope", () => {
        const staffServerView = snapshot(
            [dept({ key: "marketplace", guildId: COMMUNITY_GUILD })],
            { scopeGuildId: STAFF_SERVER, crossGuild: true },
        );
        expect(
            hasDepartment(staffServerView, "marketplace", {
                guildId: STAFF_SERVER,
            }),
        ).toBe(true);
    });

    test("global (guild-less) assignments apply everywhere", () => {
        expect(
            hasDepartment(snapshot([dept({ key: "marketplace" })]), "marketplace", {
                guildId: STAFF_SERVER,
            }),
        ).toBe(true);
    });

    test("superusers pass regardless of scope", () => {
        const superuser = snapshot([], { isSuperuser: true });
        expect(
            hasDepartment(superuser, "marketplace", { guildId: STAFF_SERVER }),
        ).toBe(true);
    });
});

describe("hasDepartmentRank", () => {
    // Same department held in two guilds at different ranks. Picking whichever
    // row came first denied senior-only tools (appeals) at random.
    const splitRank = snapshot([
        dept({ key: "moderation", rank: "base", guildId: COMMUNITY_GUILD }),
        dept({ key: "moderation", rank: "department_leader", guildId: STAFF_SERVER }),
    ]);

    test("uses the highest rank held, not the first row", () => {
        expect(hasDepartmentRank(splitRank, "moderation", "senior")).toBe(true);
    });

    test("still denies when no entry meets the bar", () => {
        const onlyTrial = snapshot([dept({ key: "moderation", rank: "trial" })]);
        expect(hasDepartmentRank(onlyTrial, "moderation", "senior")).toBe(false);
    });

    test("denies when the department carries no rank", () => {
        const unranked = snapshot([dept({ key: "moderation", rank: null })]);
        expect(hasDepartmentRank(unranked, "moderation", "senior")).toBe(false);
    });

    test("honours guild scoping when asked", () => {
        const scoped = snapshot([
            dept({ key: "moderation", rank: "department_leader", guildId: COMMUNITY_GUILD }),
        ]);
        expect(
            hasDepartmentRank(scoped, "moderation", "senior", {
                guildId: "999999999999999999",
            }),
        ).toBe(false);
        expect(
            hasDepartmentRank(scoped, "moderation", "senior", {
                guildId: COMMUNITY_GUILD,
            }),
        ).toBe(true);
    });
});
