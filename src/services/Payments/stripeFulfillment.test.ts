import { beforeEach, describe, expect, it, mock } from "bun:test";

type TransactionRecord = {
    id: string;
    provider: string;
    providerId: string;
    userId: string;
    type: string;
    status: string;
    amountUsd: number | null;
    vinTokens: number | null;
    premiumDays: number | null;
    metadata: Record<string, unknown>;
};

const transactionsByProviderId = new Map<string, TransactionRecord>();
const transactionsById = new Map<string, TransactionRecord>();
const creditCalls: Array<{ userId: string; amount: number }> = [];
const growthEvents: unknown[] = [];
let nextTransactionId = 1;

const cloneTransaction = (record: TransactionRecord) => ({ ...record });

const saveTransaction = (record: TransactionRecord) => {
    transactionsByProviderId.set(record.providerId, record);
    transactionsById.set(record.id, record);
    return record;
};

mock.module("@/Configuration", () => ({
    default: {
        premium: {
            defaultTermDays: 30,
        },
    },
}));

mock.module("@utils/prisma", () => ({
    Prisma: {
        paymentTransaction: {
            findUnique: async ({ where }: { where: { providerId?: string; id?: string } }) => {
                const record = where.providerId
                    ? transactionsByProviderId.get(where.providerId)
                    : where.id
                      ? transactionsById.get(where.id)
                      : null;
                return record ? cloneTransaction(record) : null;
            },
            create: async ({ data }: { data: Omit<TransactionRecord, "id"> }) => {
                if (transactionsByProviderId.has(data.providerId)) {
                    throw { code: "P2002" };
                }
                return cloneTransaction(
                    saveTransaction({
                        id: `tx_${nextTransactionId++}`,
                        ...data,
                    })
                );
            },
            update: async ({
                where,
                data,
            }: {
                where: { id: string };
                data: Partial<TransactionRecord>;
            }) => {
                const existing = transactionsById.get(where.id);
                if (!existing) throw new Error(`Missing transaction ${where.id}`);
                const updated = saveTransaction({
                    ...existing,
                    ...data,
                    metadata:
                        data.metadata && typeof data.metadata === "object"
                            ? (data.metadata as Record<string, unknown>)
                            : existing.metadata,
                });
                return cloneTransaction(updated);
            },
        },
    },
}));

mock.module("@/services/ExperienceService", () => ({
    creditVinTokens: async (userId: string, amount: number) => {
        creditCalls.push({ userId, amount });
        return { vinTokens: amount };
    },
}));

mock.module("@/services/PremiumService", () => ({
    grantPremium: async () => ({ expiresAt: new Date("2026-07-23T00:00:00.000Z") }),
    isPremiumActive: () => false,
}));

mock.module("@/services/Payments/catalog", () => ({
    getStripePackById: (packId: string) =>
        packId === "tokens_100"
            ? {
                  id: packId,
                  type: "vintokens",
                  tokens: 100,
                  amountUsd: 5,
              }
            : null,
}));

mock.module("@/services/AssetMarketplaceService", () => ({
    calculateAssetPlatformFee: () => 10,
}));

mock.module("@/services/MarketplaceSignalService", () => ({
    recordMarketplaceSignal: async () => null,
}));

mock.module("@/community/telemetry", () => ({
    recordGrowthEvent: async (event: unknown) => {
        growthEvents.push(event);
    },
}));

const paidTokenSession = (id: string) =>
    ({
        id,
        status: "complete",
        payment_status: "paid",
        amount_total: 500,
        metadata: {
            userId: "user_1",
            packId: "tokens_100",
            type: "vintokens",
        },
        client_reference_id: "user_1",
        payment_intent: "pi_123",
        subscription: null,
        customer: "cus_123",
    }) as never;

const importFulfillment = async () => await import("./stripeFulfillment");

describe("fulfillStripeCheckoutSession", () => {
    beforeEach(() => {
        transactionsByProviderId.clear();
        transactionsById.clear();
        creditCalls.length = 0;
        growthEvents.length = 0;
        nextTransactionId = 1;
    });

    it("credits a paid VinToken checkout once and records completion", async () => {
        const { fulfillStripeCheckoutSession } = await importFulfillment();

        const result = await fulfillStripeCheckoutSession(
            paidTokenSession("cs_test_first")
        );

        expect(result.status).toBe("completed");
        expect(creditCalls).toEqual([{ userId: "user_1", amount: 100 }]);
        expect(transactionsByProviderId.get("cs_test_first")?.status).toBe(
            "completed"
        );
        expect(growthEvents).toHaveLength(1);
    });

    it("does not double-credit an already completed checkout session", async () => {
        saveTransaction({
            id: "tx_existing",
            provider: "stripe",
            providerId: "cs_test_duplicate",
            userId: "user_1",
            type: "vintokens",
            status: "completed",
            amountUsd: 5,
            vinTokens: 100,
            premiumDays: null,
            metadata: {},
        });
        const { fulfillStripeCheckoutSession } = await importFulfillment();

        const result = await fulfillStripeCheckoutSession(
            paidTokenSession("cs_test_duplicate")
        );

        expect(result).toEqual({
            status: "completed",
            transactionId: "tx_existing",
            reason: "already",
        });
        expect(creditCalls).toEqual([]);
        expect(growthEvents).toEqual([]);
    });

    it("ignores a checkout session already being processed by another delivery", async () => {
        saveTransaction({
            id: "tx_processing",
            provider: "stripe",
            providerId: "cs_test_processing",
            userId: "user_1",
            type: "vintokens",
            status: "processing",
            amountUsd: 5,
            vinTokens: 100,
            premiumDays: null,
            metadata: {},
        });
        const { fulfillStripeCheckoutSession } = await importFulfillment();

        const result = await fulfillStripeCheckoutSession(
            paidTokenSession("cs_test_processing")
        );

        expect(result).toEqual({
            status: "ignored",
            transactionId: "tx_processing",
            reason: "in_progress",
        });
        expect(creditCalls).toEqual([]);
        expect(growthEvents).toEqual([]);
    });
});
