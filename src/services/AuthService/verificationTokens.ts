import crypto from "crypto";
import { customAlphabet } from "nanoid";

/**
 * Single-use verification / password-reset tokens for VinAuth credentials.
 *
 * Only the SHA-256 of a token is ever persisted (in OrgCredential.verifyToken /
 * resetToken). The raw token exists solely inside the emailed URL, so a database
 * read alone cannot mint a valid link. Lookups compare hashes in constant time
 * and enforce expiry.
 */

const RAW_ALPHABET =
    "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const rawTokenFactory = customAlphabet(RAW_ALPHABET, 32);

export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24h
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1h

/** SHA-256 hex digest of a raw token, this is what we store. */
export const hashVerificationToken = (raw: string): string =>
    crypto.createHash("sha256").update(raw).digest("hex");

/** Mints a raw token + its stored hash + expiry for the given TTL. */
export const createVerificationToken = (
    ttlMs: number,
): { raw: string; hash: string; expiresAt: Date } => {
    const raw = rawTokenFactory();
    return {
        raw,
        hash: hashVerificationToken(raw),
        expiresAt: new Date(Date.now() + ttlMs),
    };
};

/**
 * True only when the raw token matches the stored hash (constant-time) AND the
 * token has not expired. A missing hash/expiry is always invalid.
 */
export const isVerificationTokenValid = (
    stored: { hash: string | null | undefined; expiresAt: Date | null | undefined },
    raw: string | null | undefined,
): boolean => {
    if (!raw || !stored.hash || !stored.expiresAt) return false;
    if (new Date(stored.expiresAt).getTime() < Date.now()) return false;
    const candidate = Buffer.from(hashVerificationToken(raw), "hex");
    const expected = Buffer.from(stored.hash, "hex");
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected);
};
