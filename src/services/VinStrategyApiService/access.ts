import crypto from "node:crypto";
import type { Request, Response } from "express";

const API_KEY_HASH_ENV = "VINSTRATEGY_API_KEY_HASHES";
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/i;

export type VinStrategyApiPrincipal = {
    name: "vinstrategy";
    keyId: string;
    scope: "superuser:read";
};

type VinStrategyAccessResult =
    | {
          ok: true;
          principal: VinStrategyApiPrincipal;
      }
    | {
          ok: false;
          status: 401 | 503;
          error: string;
      };

const firstHeader = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;

const readBearerToken = (req: Request) => {
    const authorization = firstHeader(req.headers.authorization)?.trim();
    if (!authorization) return null;
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    return match?.[1]?.trim() || null;
};

const readApiKeyHeader = (req: Request) => {
    const value = firstHeader(req.headers["x-api-key"]);
    return typeof value === "string" && value.trim() ? value.trim() : null;
};

export const readVinStrategyApiKey = (req: Request) =>
    readBearerToken(req) ?? readApiKeyHeader(req);

export const hashVinStrategyApiKey = (rawKey: string) =>
    crypto.createHash("sha256").update(rawKey, "utf8").digest("hex");

export const configuredVinStrategyApiKeyHashes = () =>
    (process.env[API_KEY_HASH_ENV] ?? "")
        .split(/[,\s]+/)
        .map((value) => value.trim().toLowerCase())
        .filter((value) => SHA256_HEX_PATTERN.test(value));

const hashesMatch = (left: string, right: string) => {
    const leftBuffer = Buffer.from(left, "hex");
    const rightBuffer = Buffer.from(right, "hex");
    return (
        leftBuffer.length === rightBuffer.length &&
        crypto.timingSafeEqual(leftBuffer, rightBuffer)
    );
};

export const authenticateVinStrategyRequest = (
    req: Request,
): VinStrategyAccessResult => {
    const configuredHashes = configuredVinStrategyApiKeyHashes();
    if (!configuredHashes.length) {
        return {
            ok: false,
            status: 503,
            error: "VinStrategy API access is not configured.",
        };
    }

    const apiKey = readVinStrategyApiKey(req);
    if (!apiKey) {
        return {
            ok: false,
            status: 401,
            error: "A VinStrategy API key is required.",
        };
    }

    const candidateHash = hashVinStrategyApiKey(apiKey);
    if (
        !configuredHashes.some((configuredHash) =>
            hashesMatch(candidateHash, configuredHash),
        )
    ) {
        return {
            ok: false,
            status: 401,
            error: "The VinStrategy API key is invalid.",
        };
    }

    return {
        ok: true,
        principal: {
            name: "vinstrategy",
            keyId: candidateHash.slice(0, 12),
            scope: "superuser:read",
        },
    };
};

export const requireVinStrategyReadAccess = (
    req: Request,
    res: Response,
): VinStrategyApiPrincipal | null => {
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Vary", "Authorization, X-API-Key");

    const access = authenticateVinStrategyRequest(req);
    if (access.ok) return access.principal;

    if (access.status === 401) {
        res.setHeader(
            "WWW-Authenticate",
            'Bearer realm="vinstrategy", error="invalid_token"',
        );
    }
    res.status(access.status).json({
        success: false,
        readOnly: true,
        error: access.error,
    });
    return null;
};
