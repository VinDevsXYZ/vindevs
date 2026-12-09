import { unavailable } from "./availability";
export type KeywordRule = {
    keyword: string;
    rating: number;
    category?: string;
    enabled?: boolean;
};
export type ScamlogEntry = {
    scamlog_id: string;
    username: string;
    guild_of_ban: string[];
    robloxId?: string;
    userId?: string[];
    scam_reason?: string;
    evidence?: string[];
    reportedAt?: string;
};
export type SafetyLedgerEntry = ScamlogEntry;
export const getScamlogEntries = async (): Promise<ScamlogEntry[]> => [];
export const getFlaggedUserIds = async (): Promise<Set<string>> => new Set();
export const searchScamlogs = async (
    _query: string,
): Promise<ScamlogEntry[]> => [];
export const fetchSafetyLedger = async (
    _query?: string,
    _limit?: number,
): Promise<SafetyLedgerEntry[]> => unavailable("Private safety ledger");
export const searchBehaviorSignals = async (
    _query: string,
    _guildId?: string,
    _options?: object,
): Promise<{
    severity: string;
    score: number;
    signals: { type: string; timestamp?: Date | string | null }[];
    keywordHits: {
        term: string;
        keyword: string;
        count: number;
        rating: number;
    }[];
}> => unavailable("Private risk assessment");
export const loadKeywordRules = async (): Promise<KeywordRule[]> => [];
export const findKeywordHits = (_text: string, _rules: KeywordRule[]) =>
    [] as (KeywordRule & { score: number })[];
export const recordFlaggedMessage = async (_input: object) => null;
export const recordIdentitySnapshot = async (_input: object) => null;
export const markFlaggedMessageDeleted = async (_id: string) => {};
