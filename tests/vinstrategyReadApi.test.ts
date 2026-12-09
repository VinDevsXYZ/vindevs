import { afterEach, describe, expect, test } from "bun:test";
import {
    authenticateVinStrategyRequest,
    hashVinStrategyApiKey,
} from "../src/services/VinStrategyApiService/access";
import {
    listVinStrategyModels,
    prepareVinStrategyReadQuery,
    VINSTRATEGY_DEFAULT_PAGE_SIZE,
    VINSTRATEGY_MAX_PAGE_SIZE,
} from "../src/services/VinStrategyApiService/policy";

const ORIGINAL_HASHES = process.env.VINSTRATEGY_API_KEY_HASHES;

afterEach(() => {
    if (ORIGINAL_HASHES === undefined) {
        delete process.env.VINSTRATEGY_API_KEY_HASHES;
    } else {
        process.env.VINSTRATEGY_API_KEY_HASHES = ORIGINAL_HASHES;
    }
});

const requestWithHeaders = (headers: Record<string, string>) =>
    ({ headers }) as never;

describe("VinStrategy API credential", () => {
    test("accepts a matching Bearer credential and exposes only a fingerprint", () => {
        const rawKey = "vstr_test_read_only_key";
        process.env.VINSTRATEGY_API_KEY_HASHES = hashVinStrategyApiKey(rawKey);

        const access = authenticateVinStrategyRequest(
            requestWithHeaders({
                authorization: `Bearer ${rawKey}`,
            }),
        );

        expect(access.ok).toBe(true);
        if (!access.ok) return;
        expect(access.principal.scope).toBe("superuser:read");
        expect(access.principal.keyId).toBe(
            hashVinStrategyApiKey(rawKey).slice(0, 12),
        );
        expect(JSON.stringify(access)).not.toContain(rawKey);
    });

    test("rejects missing and invalid credentials", () => {
        process.env.VINSTRATEGY_API_KEY_HASHES =
            hashVinStrategyApiKey("correct");

        expect(authenticateVinStrategyRequest(requestWithHeaders({})).ok).toBe(
            false,
        );
        expect(
            authenticateVinStrategyRequest(
                requestWithHeaders({ "x-api-key": "incorrect" }),
            ).ok,
        ).toBe(false);
    });
});

describe("VinStrategy read policy", () => {
    test("catalogs every Prisma model", () => {
        const models = listVinStrategyModels();
        expect(models.length).toBeGreaterThan(100);
        expect(models.some((model) => model.name === "UserProfile")).toBe(true);
        expect(models.some((model) => model.name === "MiddlemanCase")).toBe(
            true,
        );
    });

    test("normalizes model delegates and adds bounded default pagination", () => {
        const query = prepareVinStrategyReadQuery({
            model: "userProfile",
            operation: "findMany",
            args: {
                where: { onboardingCompleted: true },
                orderBy: { updatedAt: "desc" },
            },
        });

        expect(query.model).toBe("UserProfile");
        expect(query.operation).toBe("findMany");
        expect(query.args.take).toBe(VINSTRATEGY_DEFAULT_PAGE_SIZE);
    });

    test("permits all supported read operations", () => {
        for (const operation of [
            "findUnique",
            "findUniqueOrThrow",
            "findFirst",
            "findFirstOrThrow",
            "findMany",
            "count",
            "aggregate",
        ]) {
            expect(
                prepareVinStrategyReadQuery({
                    model: "UserProfile",
                    operation,
                    args: operation.startsWith("findUnique")
                        ? { where: { discordId: "1" } }
                        : {},
                }).operation,
            ).toBe(operation);
        }
    });

    test("rejects every write operation before execution", () => {
        for (const operation of [
            "create",
            "createMany",
            "update",
            "updateMany",
            "upsert",
            "delete",
            "deleteMany",
        ]) {
            expect(() =>
                prepareVinStrategyReadQuery({
                    model: "UserProfile",
                    operation,
                    args: {},
                }),
            ).toThrow("read-only");
        }
    });

    test("rejects unbounded or internal fallback arguments", () => {
        expect(() =>
            prepareVinStrategyReadQuery({
                model: "UserProfile",
                operation: "findMany",
                args: { take: VINSTRATEGY_MAX_PAGE_SIZE + 1 },
            }),
        ).toThrow(`1 to ${VINSTRATEGY_MAX_PAGE_SIZE}`);

        expect(() =>
            prepareVinStrategyReadQuery({
                model: "UserProfile",
                operation: "findMany",
                args: { __seedRecords: [{ discordId: "fake" }] },
            }),
        ).toThrow("not permitted");
    });
});
