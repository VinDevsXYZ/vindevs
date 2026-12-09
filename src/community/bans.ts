import { unavailable } from "./availability";
export type BanRecord = {
    id: string;
    reason: string;
    createdAt: string;
    appeals?: { id: string }[];
    appealUrl?: string;
    ip: string;
    userAgentHash?: string;
};
export type GlobalBanRecord = {
    id: string;
    reason?: string;
    message?: string | null;
    appealable?: boolean;
    discordIds?: string[];
};
export const findBan = async (
    _ip: string,
    _device?: string | null,
    _agent?: string | null,
    _options?: { enforceableOnly?: boolean },
): Promise<BanRecord | null> => null;
export const findGlobalBan = async (_input: {
    discordId?: string | null;
    robloxIds?: string[];
    ip?: string;
    userAgent?: string | null;
    region?: string | null;
}): Promise<{ ban: GlobalBanRecord; reason: string } | null> => null;
export const recordAppeal = async (_request: {
    ip: string;
    deviceId?: string | null;
    userAgent?: string | null;
    message: string;
    contact?: string;
}): Promise<{
    ban?: BanRecord;
    appeal?: { id: string; ip: string; userAgentHash?: string };
}> => unavailable("Private security appeals");
export const buildAppealAcceptUrl = (_input: unknown): string =>
    unavailable("Private security appeal signing");
export const verifyAppealActionSignature = (
    _input: unknown,
):
    | { ok: false; error: string }
    | { ok: true; appealId: string; banId: string | null } => ({
    ok: false,
    error: "Private security appeal signing is unavailable in Community.",
});
export const removeBanByAppealId = async (
    _id: string,
): Promise<BanRecord | null> => unavailable("Private ban management");
export const removeBanById = async (_id: string): Promise<BanRecord | null> =>
    unavailable("Private ban management");
export { extractVisitorFingerprint, getRequestRegion } from "./request";
