/**
 * Which URL paths are internal product surfaces rather than public pages.
 *
 * This exists because `resolveSeo` used to default every page to
 * `robots: index, follow`. Internal consoles answer 200 to logged-out
 * requests (they render a "sign in" state rather than a 401), so crawlers
 * were free to index them: "Security Center", "Payments, exceptions" and
 * "Ticket Management" all shipped indexable titles and descriptions.
 *
 * The default is now driven by the request path, so a new internal route is
 * private without the author remembering to opt in. Pages that genuinely
 * want indexing still win by passing `robots` explicitly.
 */

const INTERNAL_PREFIXES = [
    "/staff",
    "/workspaces",
    "/cases",
    "/middleman",
    "/documents",
    "/organizations",
    "/orgs",
    "/proposals",
    "/special-access",
    "/vinauth",
    "/auth",
    "/login",
    "/join",
    "/redirect",
    "/testing-program",
] as const;

/**
 * Paths under an internal prefix that are still public pages. `/staff/apps`
 * and `/staff/applications` serve the public Careers listing to signed-out
 * visitors and the hiring console to staff, so they must stay indexable.
 */
const PUBLIC_EXCEPTIONS = ["/staff/apps", "/staff/applications"] as const;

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

export const isInternalSurfacePath = (pathHint?: string | null): boolean => {
    if (!pathHint || typeof pathHint !== "string") return false;
    const path = normalizePath(pathHint);

    if (PUBLIC_EXCEPTIONS.some((prefix) => matchesPrefix(path, prefix))) {
        return false;
    }
    return INTERNAL_PREFIXES.some((prefix) => matchesPrefix(path, prefix));
};

export const INTERNAL_ROBOTS = "noindex, nofollow";
export const PUBLIC_ROBOTS = "index, follow";
