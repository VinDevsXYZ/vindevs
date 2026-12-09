import { createHmac } from "node:crypto";
import { encryptToken, decryptToken } from "@/services/AuthService/tokenCrypto";

/** Basic identifier privacy for Community integrations, independent of private monitoring. */
export const encryptIdentifier = (value: string) => encryptToken(value);
export const decryptIdentifier = (value: string) =>
    value.startsWith("enc:v1:") ? decryptToken(value) : "";
export const decodePseudonymIdentifier = decryptIdentifier;
export const normalizeUserAgent = (value?: string | null) =>
    (value ?? "").trim().slice(0, 300);
export const pseudonymizeIdentifier = (value: string) => {
    if (!value.trim()) return { hash: "", encrypted: "" };
    const key =
        process.env.SECURITY_PSEUDONYMIZATION_KEY ||
        process.env.WEB_SESSION_SECRET;
    if (!key)
        throw new Error(
            "Set WEB_SESSION_SECRET before processing identifiers.",
        );
    return {
        hash: createHmac("sha256", key)
            .update("community:identifier:")
            .update(value.trim())
            .digest("hex"),
        encrypted: encryptIdentifier(value.trim()),
    };
};
