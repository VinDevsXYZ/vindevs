import { Prisma } from "@/utils/prisma";
import {
    hashPassword,
    verifyPasswordConstantTime,
} from "@/services/AuthService/passwordCrypto";
import {
    createVerificationToken,
    hashVerificationToken,
    isVerificationTokenValid,
    VERIFY_TOKEN_TTL_MS,
    RESET_TOKEN_TTL_MS,
} from "@/services/AuthService/verificationTokens";
import {
    buildProviderUserId,
    upsertProviderIdentity,
} from "@/services/AuthService/identities";
import { createOrganization, normalizeOrgKind } from "./organizations";

const MAX_FAILED_ATTEMPTS = 5;
const MAX_LOCK_MS = 30 * 60 * 1000; // 30 min ceiling

export const normalizeEmail = (email: string): string =>
    (email || "").trim().toLowerCase();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isValidEmail = (email: string): boolean =>
    EMAIL_RE.test(normalizeEmail(email));

export class EmailInUseError extends Error {
    constructor() {
        super("An account with that email already exists.");
        this.name = "EmailInUseError";
    }
}

const backoffFor = (attempts: number): number => {
    const over = Math.max(0, attempts - MAX_FAILED_ATTEMPTS);
    return Math.min(MAX_LOCK_MS, 2 ** over * 60 * 1000);
};

/**
 * Register a first-party org credential. Creates (or reuses) a synthetic
 * UserProfile principal (auth:vinauth:<digest>), an AuthIdentity(provider:
 * "vinauth"), the OrgCredential secret, and a bootstrap Organization owned by
 * the principal. The raw email-verification token is returned once.
 */
export const registerOrgCredential = async (input: {
    email: string;
    password: string;
    orgName: string;
    kind?: string;
    representativeName?: string | null;
}): Promise<{
    principalUserId: string;
    orgId: string;
    orgSlug: string;
    rawVerifyToken: string;
}> => {
    const email = normalizeEmail(input.email);
    if (!isValidEmail(email)) throw new Error("Enter a valid email address.");
    if (!input.password || input.password.length < 8) {
        throw new Error("Password must be at least 8 characters.");
    }
    if (!input.orgName?.trim()) throw new Error("Organization name is required.");

    const existing = await Prisma.orgCredential.findUnique({ where: { email } });
    if (existing) throw new EmailInUseError();

    const principalUserId = buildProviderUserId("vinauth", email);
    const displayName = input.representativeName?.trim() || input.orgName.trim();

    // Synthetic principal + provider identity (mirrors the OAuth flow).
    await Prisma.userProfile.upsert({
        where: { discordId: principalUserId },
        create: { discordId: principalUserId },
        update: {},
    });
    await upsertProviderIdentity({
        provider: "vinauth",
        providerAccountId: email,
        userId: principalUserId,
        email,
        displayName,
        authenticated: false,
    });

    const { organization } = await createOrganization({
        name: input.orgName,
        kind: normalizeOrgKind(input.kind),
        ownerUserId: principalUserId,
        contactEmail: email,
    });

    const secret = hashPassword(input.password);
    const verify = createVerificationToken(VERIFY_TOKEN_TTL_MS);
    await Prisma.orgCredential.create({
        data: {
            userId: principalUserId,
            orgId: organization.id,
            email,
            passwordHash: secret.hash,
            passwordSalt: secret.salt,
            passwordParams: secret.params,
            verifyToken: verify.hash,
            verifyExpiresAt: verify.expiresAt,
        },
    });

    return {
        principalUserId,
        orgId: organization.id,
        orgSlug: organization.slug,
        rawVerifyToken: verify.raw,
    };
};

export type LoginResult =
    | {
          ok: true;
          principalUserId: string;
          orgId: string | null;
          emailVerified: boolean;
      }
    | { ok: false; reason: "invalid" | "locked" };

/** Enumeration-safe + lockout-aware credential verification. */
export const verifyOrgCredentialLogin = async (
    email: string,
    password: string,
): Promise<LoginResult> => {
    const normalized = normalizeEmail(email);
    const cred = await Prisma.orgCredential.findUnique({
        where: { email: normalized },
    });

    if (cred?.lockedUntil && new Date(cred.lockedUntil).getTime() > Date.now()) {
        // Still burn a hash to keep timing flat.
        verifyPasswordConstantTime(password, {
            hash: cred.passwordHash,
            salt: cred.passwordSalt,
            params: cred.passwordParams,
        });
        return { ok: false, reason: "locked" };
    }

    const matches = verifyPasswordConstantTime(
        password,
        cred
            ? {
                  hash: cred.passwordHash,
                  salt: cred.passwordSalt,
                  params: cred.passwordParams,
              }
            : null,
    );

    if (!cred || !matches) {
        if (cred) {
            const attempts = cred.failedAttempts + 1;
            await Prisma.orgCredential.update({
                where: { id: cred.id },
                data: {
                    failedAttempts: attempts,
                    lockedUntil:
                        attempts >= MAX_FAILED_ATTEMPTS
                            ? new Date(Date.now() + backoffFor(attempts))
                            : null,
                },
            });
        }
        return { ok: false, reason: "invalid" };
    }

    if (cred.failedAttempts !== 0 || cred.lockedUntil) {
        await Prisma.orgCredential.update({
            where: { id: cred.id },
            data: { failedAttempts: 0, lockedUntil: null },
        });
    }

    return {
        ok: true,
        principalUserId: cred.userId,
        orgId: cred.orgId ?? null,
        emailVerified: cred.emailVerified,
    };
};

/**
 * Begin a password reset. Always resolves; returns the raw token only when an
 * account exists (the caller responds identically either way to avoid leaking
 * which emails are registered).
 */
export const requestPasswordReset = async (
    email: string,
): Promise<{ rawResetToken: string | null }> => {
    const cred = await Prisma.orgCredential.findUnique({
        where: { email: normalizeEmail(email) },
    });
    if (!cred) return { rawResetToken: null };
    const reset = createVerificationToken(RESET_TOKEN_TTL_MS);
    await Prisma.orgCredential.update({
        where: { id: cred.id },
        data: { resetToken: reset.hash, resetExpiresAt: reset.expiresAt },
    });
    return { rawResetToken: reset.raw };
};

/** Complete a password reset. Rotates the hash and clears lock + reset token. */
export const resetPassword = async (
    rawResetToken: string,
    newPassword: string,
): Promise<{ ok: boolean; principalUserId?: string }> => {
    if (!newPassword || newPassword.length < 8) {
        throw new Error("Password must be at least 8 characters.");
    }
    const hashed = hashVerificationToken(rawResetToken);
    const cred = await Prisma.orgCredential.findFirst({
        where: { resetToken: hashed },
    });
    if (
        !cred ||
        !isVerificationTokenValid(
            { hash: cred.resetToken, expiresAt: cred.resetExpiresAt },
            rawResetToken,
        )
    ) {
        return { ok: false };
    }
    const secret = hashPassword(newPassword);
    await Prisma.orgCredential.update({
        where: { id: cred.id },
        data: {
            passwordHash: secret.hash,
            passwordSalt: secret.salt,
            passwordParams: secret.params,
            resetToken: null,
            resetExpiresAt: null,
            failedAttempts: 0,
            lockedUntil: null,
        },
    });
    return { ok: true, principalUserId: cred.userId };
};

/** Mark a credential's email verified from the emailed token. */
export const verifyEmail = async (
    rawVerifyToken: string,
): Promise<{ ok: boolean }> => {
    const hashed = hashVerificationToken(rawVerifyToken);
    const cred = await Prisma.orgCredential.findFirst({
        where: { verifyToken: hashed },
    });
    if (
        !cred ||
        !isVerificationTokenValid(
            { hash: cred.verifyToken, expiresAt: cred.verifyExpiresAt },
            rawVerifyToken,
        )
    ) {
        return { ok: false };
    }
    await Prisma.orgCredential.update({
        where: { id: cred.id },
        data: { emailVerified: true, verifyToken: null, verifyExpiresAt: null },
    });
    return { ok: true };
};
