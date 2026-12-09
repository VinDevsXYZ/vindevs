import crypto from "crypto";

/**
 * Password hashing for VinAuth first-party organization credentials.
 *
 * The repo has no bcrypt/argon2 dependency, so hashing uses Node's built-in
 * scrypt (the same primitive `tokenCrypto.ts` derives its key with). Each
 * credential gets its OWN random 16-byte salt, the salt is NOT derived from
 * `WEB_SESSION_SECRET`, so a database-plus-secret compromise still cannot
 * precompute a rainbow table across accounts.
 *
 * Stored shape (three columns on OrgCredential):
 *   passwordHash   base64 of the scrypt-derived key
 *   passwordSalt   base64 of the per-credential random salt
 *   passwordParams self-describing "scrypt$N=..,r=..,p=..,keylen=.." so the
 *                  cost can be raised later while old hashes stay verifiable.
 *
 * Like `tokenCrypto.ts`, this module stays free of the Configuration graph so
 * it remains unit-testable in isolation.
 */

// N=16384 (2^14), r=8, p=1 → ~16MB working memory, comfortably under maxmem.
const DEFAULT_N = 16384;
const DEFAULT_R = 8;
const DEFAULT_P = 1;
const DEFAULT_KEYLEN = 64;
const SALT_BYTES = 16;
// 128 * N * r for N=16384,r=8 is 16MB; give scrypt generous headroom.
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

export type StoredPassword = {
    hash: string;
    salt: string;
    params: string;
};

type ScryptParams = { n: number; r: number; p: number; keylen: number };

const formatParams = (p: ScryptParams) =>
    `scrypt$N=${p.n},r=${p.r},p=${p.p},keylen=${p.keylen}`;

const parseParams = (params: string | null | undefined): ScryptParams => {
    // Fall back to defaults for a malformed/absent params string rather than
    // throwing, a bad params column should read as "won't verify", not crash.
    const fallback: ScryptParams = {
        n: DEFAULT_N,
        r: DEFAULT_R,
        p: DEFAULT_P,
        keylen: DEFAULT_KEYLEN,
    };
    if (!params || !params.startsWith("scrypt$")) return fallback;
    const body = params.slice("scrypt$".length);
    const out = { ...fallback };
    for (const part of body.split(",")) {
        const [key, value] = part.split("=");
        const num = Number.parseInt(value ?? "", 10);
        if (!Number.isFinite(num) || num <= 0) continue;
        if (key === "N") out.n = num;
        else if (key === "r") out.r = num;
        else if (key === "p") out.p = num;
        else if (key === "keylen") out.keylen = num;
    }
    return out;
};

const deriveKey = (
    plaintext: string,
    salt: Buffer,
    params: ScryptParams,
): Buffer =>
    crypto.scryptSync(plaintext, salt, params.keylen, {
        N: params.n,
        r: params.r,
        p: params.p,
        maxmem: SCRYPT_MAXMEM,
    });

/** Hashes a plaintext password with a fresh random salt. */
export const hashPassword = (plaintext: string): StoredPassword => {
    const params: ScryptParams = {
        n: DEFAULT_N,
        r: DEFAULT_R,
        p: DEFAULT_P,
        keylen: DEFAULT_KEYLEN,
    };
    const salt = crypto.randomBytes(SALT_BYTES);
    const derived = deriveKey(plaintext, salt, params);
    return {
        hash: derived.toString("base64"),
        salt: salt.toString("base64"),
        params: formatParams(params),
    };
};

/** Constant-time verification of a plaintext against a stored hash. */
export const verifyPassword = (
    plaintext: string,
    stored: StoredPassword,
): boolean => {
    let expected: Buffer;
    try {
        expected = Buffer.from(stored.hash, "base64");
        const salt = Buffer.from(stored.salt, "base64");
        const params = parseParams(stored.params);
        const derived = deriveKey(plaintext, salt, params);
        // timingSafeEqual throws on length mismatch, guard first.
        if (derived.length !== expected.length) return false;
        return crypto.timingSafeEqual(derived, expected);
    } catch {
        return false;
    }
};

// A fixed dummy record so the null path still pays a full scrypt cost, keeping
// the "no such account" and "wrong password" timings indistinguishable.
const DUMMY_SALT = Buffer.alloc(SALT_BYTES, 7);
const DUMMY_PARAMS: ScryptParams = {
    n: DEFAULT_N,
    r: DEFAULT_R,
    p: DEFAULT_P,
    keylen: DEFAULT_KEYLEN,
};

/**
 * Enumeration-safe verify: when `stored` is null (unknown email), still runs a
 * scrypt pass against a dummy salt before returning false, so an attacker
 * cannot distinguish "no account" from "wrong password" by response time.
 */
export const verifyPasswordConstantTime = (
    plaintext: string,
    stored: StoredPassword | null | undefined,
): boolean => {
    if (!stored) {
        deriveKey(plaintext, DUMMY_SALT, DUMMY_PARAMS);
        return false;
    }
    return verifyPassword(plaintext, stored);
};
