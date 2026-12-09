/**
 * Request-path sanitiser for anything that STORES a path.
 *
 * `/proposals/:token` is a bearer credential: the token alone grants read and
 * accept on a managed proposal, and that route's header comment promises it is
 * never written to a log, a staff channel, or an error message. Any durable or
 * operator-visible record of `req.path` is exactly such a write, so the token is
 * replaced with a literal placeholder first.
 *
 * This lives in `utils` rather than in VinGrowthService so the operational
 * analytics middleware can reuse it without importing that service (which pulls
 * the AI board and its dependencies into the request path, the same reason
 * `boardRead.ts` / `briefingRead.ts` exist).
 *
 * Grouping is deliberate: the funnel signal survives because the sanitised path
 * still resolves to the same feature, and the real proposal-view event is
 * recorded separately with a proposalId instead of a token.
 */

const isPathUnder = (path: string, prefix: string) =>
    path === prefix || path.startsWith(`${prefix}/`);

export const sanitizeTrackedPath = (path: string) =>
    isPathUnder(path, "/proposals") && path !== "/proposals"
        ? "/proposals/:token"
        : path;
