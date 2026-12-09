import Configuration from "@/Configuration";

const MEMBERSHIP_CACHE_TTL_MS = 5 * 60 * 1000;
const MEMBERSHIP_CACHE = new Map<
    string,
    { isMember: boolean; expiresAt: number }
>();

const normalizeRobloxNumericId = (value: string | null | undefined) => {
    const raw = String(value ?? "").trim();
    if (!raw.length) return null;
    if (!/^\d+$/.test(raw)) return null;
    return raw;
};

export const resolveRobuxPayoutGroup = () => {
    const groupId = normalizeRobloxNumericId(
        Configuration.thirdParty.robuxPayments.payoutGroupId
    );
    if (!groupId) return null;
    const configuredUrl = String(
        Configuration.thirdParty.robuxPayments.payoutGroupUrl ?? ""
    ).trim();
    const groupUrl = configuredUrl.length
        ? configuredUrl
        : `https://www.roblox.com/communities/${encodeURIComponent(groupId)}`;
    return { groupId, groupUrl };
};

export const isRobloxUserInGroup = async (options: {
    robloxUserId: string;
    groupId: string;
}) => {
    const robloxUserId = normalizeRobloxNumericId(options.robloxUserId);
    const groupId = normalizeRobloxNumericId(options.groupId);
    if (!robloxUserId || !groupId) return false;

    const cacheKey = `${groupId}:${robloxUserId}`;
    const now = Date.now();
    const cached = MEMBERSHIP_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > now) {
        return cached.isMember;
    }

    let isMember = false;
    try {
        const response = await fetch(
            `https://groups.roblox.com/v2/users/${encodeURIComponent(
                robloxUserId
            )}/groups/roles`,
            {
                method: "GET",
                headers: { Accept: "application/json" },
            }
        );
        const payload = (await response.json().catch(() => null)) as
            | { data?: Array<{ group?: { id?: number | string } }> }
            | null;
        if (response.ok && Array.isArray(payload?.data)) {
            isMember = payload.data.some((entry) => {
                const entryId = normalizeRobloxNumericId(
                    String(entry?.group?.id ?? "")
                );
                return entryId === groupId;
            });
        }
    } catch {
        isMember = false;
    }

    MEMBERSHIP_CACHE.set(cacheKey, {
        isMember,
        expiresAt: now + MEMBERSHIP_CACHE_TTL_MS,
    });

    return isMember;
};
