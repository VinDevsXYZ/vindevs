import { unavailable } from "@/community/availability";
export type AltMatch = {
    discordId: string;
    robloxMatches: string[];
    ipMatches: string[];
    relationship: "corroborated" | "possible" | "insufficient";
    confidence: number;
    punitiveEligible: boolean;
    reasonCodes: string[];
    evidence: unknown[];
};
export type AltResult = {
    definiteAlts: AltMatch[];
    possibleAlts: AltMatch[];
    insufficientAlts: AltMatch[];
    candidates: AltMatch[];
    totalMatches: number;
};
export const FindAltAccounts = async (_discordId: string): Promise<AltResult> =>
    unavailable("Private account-correlation analysis");
