import { describe, expect, mock, test } from "bun:test";

const STAFF_SERVER = "222222222222222222";
const COMMUNITY_GUILD = "111111111111111111";
const OTHER_GUILD = "333333333333333333";
const STAFF_USER = "444444444444444444";

// The registered staff server has to come from somewhere; stubbing the scope
// module keeps this test off the dev database while still exercising the real
// resolver → hasDepartment path that the review-card guards run.
mock.module("@/services/StaffService/staffServerScope", () => ({
    isCrossGuildStaffSurface: async (guildId: string | null | undefined) =>
        guildId === STAFF_SERVER,
    getStaffServerScopeGuildIds: async () => new Set([STAFF_SERVER]),
    invalidateStaffServerScopeCache: () => {},
}));

// A single marketplace assignment scoped to the community guild, exactly what
// `enrollStaffMember` writes when someone is hired in the community server.
mock.module("@/utils/prisma", () => ({
    Prisma: {
        staffDepartmentAssignment: {
            findMany: async () => [
                {
                    userId: STAFF_USER,
                    department: "marketplace",
                    rank: "senior",
                    guildId: COMMUNITY_GUILD,
                    active: true,
                },
            ],
        },
    },
    logPrismaError: () => {},
}));

const { resolveStaffAccessSnapshot, hasDepartment } = await import(
    "@/services/StaffService/permissions"
);

describe("staff server lifts guild scoping", () => {
    // The reported bug: clicking Reject on a centrally-routed review card
    // denied real marketplace staff with "Only Marketplace staff can ...".
    test("marketplace staff can act on cards routed to the staff server", async () => {
        const access = await resolveStaffAccessSnapshot(STAFF_USER, {
            guildId: STAFF_SERVER,
        });

        expect(access.crossGuild).toBe(true);
        expect(access.departments).toHaveLength(1);
        expect(hasDepartment(access, "marketplace", { guildId: STAFF_SERVER })).toBe(
            true,
        );
    });

    test("scoping still applies in an ordinary guild", async () => {
        const access = await resolveStaffAccessSnapshot(STAFF_USER, {
            guildId: OTHER_GUILD,
        });

        expect(access.crossGuild).toBe(false);
        expect(access.departments).toHaveLength(0);
        expect(hasDepartment(access, "marketplace", { guildId: OTHER_GUILD })).toBe(
            false,
        );
    });

    test("their own guild is unaffected", async () => {
        const access = await resolveStaffAccessSnapshot(STAFF_USER, {
            guildId: COMMUNITY_GUILD,
        });

        expect(access.crossGuild).toBe(false);
        expect(
            hasDepartment(access, "marketplace", { guildId: COMMUNITY_GUILD }),
        ).toBe(true);
    });
});
