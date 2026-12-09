import { Prisma } from "@/utils/prisma";
import type { Prisma as PrismaTypes } from "@/../generated/prisma";
import crypto from "node:crypto";
const prismaAny = Prisma as any;

export type AuthProvider = "discord" | "google" | "github" | "vinauth";

export type ProviderIdentityInput = {
    provider: AuthProvider;
    providerAccountId: string;
    userId: string;
    email?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    metadata?: Record<string, unknown> | null;
    authenticated?: boolean;
};

export const upsertProviderIdentity = async (input: ProviderIdentityInput) => {
    const metadata = input.metadata
        ? (input.metadata as PrismaTypes.InputJsonValue)
        : undefined;
    const authenticatedAt = input.authenticated === false ? undefined : new Date();

    return prismaAny.authIdentity.upsert({
        where: {
            provider_providerAccountId: {
                provider: input.provider,
                providerAccountId: input.providerAccountId,
            },
        },
        create: {
            provider: input.provider,
            providerAccountId: input.providerAccountId,
            userId: input.userId,
            email: input.email ?? null,
            displayName: input.displayName ?? null,
            avatarUrl: input.avatarUrl ?? null,
            metadata,
            lastAuthenticatedAt: authenticatedAt,
        },
        update: {
            userId: input.userId,
            email: input.email ?? null,
            displayName: input.displayName ?? null,
            avatarUrl: input.avatarUrl ?? null,
            metadata,
            ...(authenticatedAt ? { lastAuthenticatedAt: authenticatedAt } : {}),
        },
    });
};

export const findProviderIdentity = (
    provider: AuthProvider,
    providerAccountId: string
) =>
    prismaAny.authIdentity.findUnique({
        where: {
            provider_providerAccountId: {
                provider,
                providerAccountId,
            },
        },
    });

export const buildProviderUserId = (
    provider: Exclude<AuthProvider, "discord">,
    providerAccountId: string
) => {
    const digest = crypto
        .createHash("sha256")
        .update(`${provider}:${providerAccountId}`)
        .digest("hex")
        .slice(0, 32);
    return `auth:${provider}:${digest}`;
};

export const userHasProviderIdentity = async (
    userId: string,
    provider: AuthProvider
) => {
    const count = await prismaAny.authIdentity.count({
        where: { userId, provider },
    });
    return count > 0;
};

export const moveProviderIdentitiesToUser = async (
    fromUserId: string,
    toUserId: string,
    providers: AuthProvider[] = ["google", "github"]
) => {
    if (!fromUserId || !toUserId || fromUserId === toUserId) return;
    await prismaAny.authIdentity.updateMany({
        where: {
            userId: fromUserId,
            provider: { in: providers },
        },
        data: { userId: toUserId },
    });
};

export const disconnectProviderIdentity = (
    userId: string,
    provider: Exclude<AuthProvider, "discord">
) =>
    prismaAny.authIdentity.deleteMany({
        where: { userId, provider },
    });
