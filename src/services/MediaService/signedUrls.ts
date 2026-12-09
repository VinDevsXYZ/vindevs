import crypto from "crypto";
import Configuration from "@/Configuration";

const CLOCK_SKEW_SECONDS = 30;

const normalizePath = (value: string) => value.split("?")[0];

const getSecret = () =>
    Configuration.storage?.media?.urlSigningSecret ??
    Configuration.webApp.sessionSecret;

const getTtlSeconds = () =>
    Configuration.storage?.media?.urlTtlSeconds ?? 3600;

const buildSignature = (path: string, expires: number) => {
    const payload = `${path}:${expires}`;
    return crypto.createHmac("sha256", getSecret()).update(payload).digest("hex");
};

export const signMediaPath = (path: string, ttlSeconds = getTtlSeconds()) => {
    const normalized = normalizePath(path);
    const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
    const signature = buildSignature(normalized, expires);
    return `${normalized}?expires=${expires}&signature=${signature}`;
};

export const verifyMediaSignature = (
    path: string,
    expiresRaw: string,
    signature: string
) => {
    const expires = Number(expiresRaw);
    if (!Number.isFinite(expires)) return false;
    const now = Math.floor(Date.now() / 1000);
    if (expires < now - CLOCK_SKEW_SECONDS) return false;
    const normalized = normalizePath(path);
    const expected = buildSignature(normalized, expires);
    if (expected.length !== signature.length) return false;
    return crypto.timingSafeEqual(
        Buffer.from(expected),
        Buffer.from(signature)
    );
};
