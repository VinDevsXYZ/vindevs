export type PageCategory =
    | "profile"
    | "marketplace"
    | "promotions"
    | "reports"
    | "neutral";

const MARKETPLACE_PREFIXES = ["/marketplace", "/hire", "/listings"] as const;

const PROMOTION_PREFIXES = [
    "/promoted-games",
    "/promotions",
    "/activities",
] as const;

const PROFILE_PREFIXES = ["/skills", "/verify", "/profile"] as const;

const REPORT_PREFIXES = [
    "/reports",
    "/support",
    "/help",
    "/scam",
    "/scamlog",
    "/tickets",
    "/appeals",
] as const;

const normalizePath = (raw: string) => {
    if (!raw.trim()) return "/";

    let value = raw.trim();
    try {
        if (/^[a-z][a-z0-9+\-.]*:\/\//i.test(value)) {
            value = new URL(value).pathname;
        }
    } catch {
        // Keep the original value when URL parsing fails.
    }

    if (!value.startsWith("/")) value = `/${value}`;
    value = value.replace(/\/{2,}/g, "/").toLowerCase();
    if (value.length > 1) value = value.replace(/\/+$/g, "");
    return value || "/";
};

const matchesPrefix = (path: string, prefix: string) =>
    path === prefix || path.startsWith(`${prefix}/`);

const matchesAnyPrefix = (path: string, prefixes: readonly string[]) =>
    prefixes.some((prefix) => matchesPrefix(path, prefix));

export const resolvePageCategory = (pathHint?: string | null): PageCategory => {
    if (!pathHint || typeof pathHint !== "string") return "neutral";
    const path = normalizePath(pathHint);

    if (matchesAnyPrefix(path, PROMOTION_PREFIXES)) return "promotions";
    if (matchesAnyPrefix(path, MARKETPLACE_PREFIXES)) return "marketplace";
    if (matchesAnyPrefix(path, PROFILE_PREFIXES)) return "profile";
    if (matchesAnyPrefix(path, REPORT_PREFIXES)) return "reports";
    return "neutral";
};

export const resolvePageCategoryFromHints = (
    ...pathHints: Array<string | null | undefined>
): PageCategory => {
    for (const hint of pathHints) {
        const resolved = resolvePageCategory(hint);
        if (resolved !== "neutral") return resolved;
    }
    return "neutral";
};
