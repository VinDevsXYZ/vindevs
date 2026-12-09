import { describe, expect, it, beforeAll } from "bun:test";

// WEB_SESSION_SECRET is required to derive the key; set it before importing.
beforeAll(() => {
    process.env.WEB_SESSION_SECRET ??= "test-session-secret-for-token-crypto";
});

const importCrypto = async () => await import("./tokenCrypto");

describe("tokenCrypto", () => {
    it("round-trips a token through encrypt/decrypt", async () => {
        const { encryptToken, decryptToken } = await importCrypto();
        const plaintext = "ya29.A0ARrdaM-EXAMPLE-access-token";
        const encrypted = encryptToken(plaintext);

        expect(encrypted).not.toBe(plaintext);
        expect(encrypted.startsWith("enc:v1:")).toBe(true);
        expect(decryptToken(encrypted)).toBe(plaintext);
    });

    it("produces a different ciphertext each time (random IV)", async () => {
        const { encryptToken } = await importCrypto();
        const a = encryptToken("same-token");
        const b = encryptToken("same-token");
        expect(a).not.toBe(b);
    });

    it("passes through legacy plaintext on decrypt (backward compat)", async () => {
        const { decryptToken } = await importCrypto();
        const legacy = "legacy-plaintext-token";
        expect(decryptToken(legacy)).toBe(legacy);
    });

    it("does not double-encrypt an already-encrypted value", async () => {
        const { encryptToken } = await importCrypto();
        const once = encryptToken("token");
        const twice = encryptToken(once);
        expect(twice).toBe(once);
    });

    it("returns empty string for empty/nullish input", async () => {
        const { encryptToken, decryptToken } = await importCrypto();
        expect(encryptToken("")).toBe("");
        expect(encryptToken(null)).toBe("");
        expect(encryptToken(undefined)).toBe("");
        expect(decryptToken("")).toBe("");
        expect(decryptToken(null)).toBe("");
    });

    it("returns empty string when ciphertext is tampered", async () => {
        const { encryptToken, decryptToken } = await importCrypto();
        const encrypted = encryptToken("secret");
        // Flip a character in the ciphertext body.
        const tampered = encrypted.slice(0, -2) + (encrypted.endsWith("A") ? "B" : "A");
        expect(decryptToken(tampered)).toBe("");
    });
});
