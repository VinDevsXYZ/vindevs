import crypto from "crypto";

/**
 * Envelope encryption for OAuth access/refresh tokens stored at rest.
 *
 * Tokens used to be persisted in plaintext in `webSessionState`. This module
 * encrypts them with AES-256-GCM before they hit the database and transparently
 * decrypts on read.
 *
 * Backward compatibility: existing rows hold plaintext tokens. `decryptToken`
 * only attempts to decrypt values carrying the versioned `enc:v1:` prefix and
 * returns everything else untouched, so already-stored sessions keep working
 * and get re-encrypted the next time they are persisted.
 *
 * Key management: the 256-bit key is derived from the always-present
 * `WEB_SESSION_SECRET` via scrypt with a fixed, domain-separated salt. This
 * keeps the feature zero-config (no new env var) while keeping the token key
 * distinct from the raw session secret. Rotating `WEB_SESSION_SECRET` rotates
 * this key; old ciphertext then fails to decrypt and the affected users simply
 * re-authenticate.
 *
 * We read `process.env.WEB_SESSION_SECRET` directly rather than going through
 * `Configuration` so this crypto primitive stays free of the heavy,
 * eagerly-validated config graph (and remains unit-testable in isolation).
 */

const ENC_PREFIX = "enc:v1:";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // standard nonce size for GCM
const KEY_DERIVATION_SALT = "vindevs:session-token:v1";

let cachedKey: Buffer | null = null;

const getKey = (): Buffer => {
    if (cachedKey) return cachedKey;
    const secret = process.env.WEB_SESSION_SECRET;
    if (!secret) {
        // Should never happen: WEB_SESSION_SECRET is a required config value.
        throw new Error(
            "Cannot derive token encryption key: WEB_SESSION_SECRET is not set."
        );
    }
    cachedKey = crypto.scryptSync(secret, KEY_DERIVATION_SALT, 32);
    return cachedKey;
};

/** Returns true if the stored value is one of our encrypted envelopes. */
export const isEncryptedToken = (value: string | null | undefined): boolean =>
    typeof value === "string" && value.startsWith(ENC_PREFIX);

/**
 * Encrypts a token for storage. Empty/nullish values are returned as-is so we
 * never emit a ciphertext for an absent token.
 */
export const encryptToken = (plaintext: string | null | undefined): string => {
    if (!plaintext) return plaintext ?? "";
    if (isEncryptedToken(plaintext)) return plaintext; // already encrypted

    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
    const ciphertext = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return (
        ENC_PREFIX +
        [
            iv.toString("base64"),
            authTag.toString("base64"),
            ciphertext.toString("base64"),
        ].join(":")
    );
};

/**
 * Decrypts a stored token. Plaintext (legacy) values are returned unchanged.
 * If decryption fails (e.g. the session secret was rotated), an empty string is
 * returned so the caller treats the token as missing rather than throwing.
 */
export const decryptToken = (stored: string | null | undefined): string => {
    if (!stored) return stored ?? "";
    if (!isEncryptedToken(stored)) return stored; // legacy plaintext

    try {
        const [ivB64, tagB64, dataB64] = stored
            .slice(ENC_PREFIX.length)
            .split(":");
        if (!ivB64 || !tagB64 || !dataB64) return "";

        const decipher = crypto.createDecipheriv(
            ALGORITHM,
            getKey(),
            Buffer.from(ivB64, "base64")
        );
        decipher.setAuthTag(Buffer.from(tagB64, "base64"));
        const plaintext = Buffer.concat([
            decipher.update(Buffer.from(dataB64, "base64")),
            decipher.final(),
        ]);
        return plaintext.toString("utf8");
    } catch {
        // Tampered ciphertext or rotated key, treat as no usable token.
        return "";
    }
};
