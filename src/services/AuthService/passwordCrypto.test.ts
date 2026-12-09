import { describe, expect, it } from "bun:test";
import {
    hashPassword,
    verifyPassword,
    verifyPasswordConstantTime,
} from "./passwordCrypto";

describe("passwordCrypto", () => {
    it("verifies a password against its own hash", () => {
        const stored = hashPassword("correct horse battery staple");
        expect(verifyPassword("correct horse battery staple", stored)).toBe(true);
    });

    it("rejects a wrong password", () => {
        const stored = hashPassword("s3cret-passphrase");
        expect(verifyPassword("wrong-passphrase", stored)).toBe(false);
    });

    it("uses a random salt so identical passwords hash differently", () => {
        const a = hashPassword("same-password");
        const b = hashPassword("same-password");
        expect(a.salt).not.toBe(b.salt);
        expect(a.hash).not.toBe(b.hash);
        // Both still verify.
        expect(verifyPassword("same-password", a)).toBe(true);
        expect(verifyPassword("same-password", b)).toBe(true);
    });

    it("records self-describing scrypt params", () => {
        const stored = hashPassword("params-check");
        expect(stored.params.startsWith("scrypt$")).toBe(true);
        expect(stored.params).toContain("keylen=64");
    });

    it("verifyPasswordConstantTime returns false (but runs) for a null record", () => {
        expect(verifyPasswordConstantTime("anything", null)).toBe(false);
    });

    it("verifyPasswordConstantTime matches verifyPassword for a real record", () => {
        const stored = hashPassword("tenant-password");
        expect(verifyPasswordConstantTime("tenant-password", stored)).toBe(true);
        expect(verifyPasswordConstantTime("nope", stored)).toBe(false);
    });

    it("does not throw on a corrupt stored hash", () => {
        expect(
            verifyPassword("whatever", {
                hash: "!!!not-base64!!!",
                salt: "also-bad",
                params: "scrypt$N=16384,r=8,p=1,keylen=64",
            }),
        ).toBe(false);
    });
});
