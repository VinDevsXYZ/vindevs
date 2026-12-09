import type { Request, Response } from "express";
import { Prisma } from "@/utils/prisma";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { hasDiscordMarketplaceAccess } from "@/services/AuthService/marketplaceAccess";

const asString = (value: unknown, limit = 160) =>
    typeof value === "string" ? value.trim().slice(0, limit) : "";

const parseMoney = (value: unknown) => {
    const raw = typeof value === "string" || typeof value === "number" ? String(value) : "";
    const match = raw.replace(/,/g, "").match(/\d+(?:\.\d+)?/);
    if (!match) return null;
    const amount = Number(match[0]);
    return Number.isFinite(amount) && amount > 0 ? amount : null;
};

const tokens = (value: string) =>
    Array.from(
        new Set(
            value
                .toLowerCase()
                .split(/[^a-z0-9]+/)
                .map((part) => part.trim())
                .filter((part) => part.length >= 2)
        )
    );

const identityLabel = (
    userId: string,
    identity?: { displayName?: string | null; username?: string | null; avatarUrl?: string | null }
) => {
    const display = identity?.displayName || identity?.username || "Creator";
    const username = identity?.username || "discord";
    return `${display} (${username} / ${userId})`;
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!(await hasDiscordMarketplaceAccess(session))) {
        return res.status(session ? 403 : 401).json({
            success: false,
            error: "Marketplace access required.",
        });
    }

    const target = asString(req.query.target, 120);
    const role = asString(req.query.role, 80);
    const scope = asString(req.query.scope, 600);
    const budget = parseMoney(req.query.budget);
    const searchTokens = tokens(`${target} ${role} ${scope}`);
    const directId = /^\d{6,24}$/.test(target) ? target : "";

    // No `post_category` filter in the query. Supply-side listings carry a
    // discipline name from the Discord flow ("Programming", "Building", "3D
    // Modeling", …) or "for-hire" from the web flow, so an allow-list of web
    // vocabulary matched nothing that actually exists. Buyer-side ("hiring")
    // rows are excluded in memory below instead: post_category is nullable, and
    // a nullable field cannot be filtered in a VinDB where clause.
    const scanned = await Prisma.marketplacePost.findMany({
        where: {
            post_status: "Approved",
            ...(directId ? { author_id: directId } : {}),
        },
        orderBy: [{ boostedUntil: "desc" }, { dealCount: "desc" }, { updatedAt: "desc" }],
        // Window is wider than the 8 rows this returns because the buyer-side
        // rows are now dropped after the fetch.
        take: directId ? 24 : 240,
        select: {
            post_id: true,
            post_title: true,
            post_description: true,
            post_role: true,
            post_category: true,
            payment_usd: true,
            payment_robux: true,
            portfolioUrl: true,
            attachedPortfolioId: true,
            author_id: true,
            viewCount: true,
            saveCount: true,
            responseCount: true,
            dealCount: true,
            scamFlagged: true,
            scamFlagSummary: true,
            updatedAt: true,
        },
    });
    const posts = scanned.filter(
        (post) => (post.post_category ?? "").toLowerCase() !== "hiring",
    );

    const authorIds = Array.from(new Set(posts.map((post) => post.author_id)));
    const [snapshots, identities] = await Promise.all([
        Prisma.userIdentitySnapshot.findMany({
            where: { userId: { in: authorIds } },
            orderBy: { capturedAt: "desc" },
            take: authorIds.length * 2,
        }),
        Prisma.authIdentity.findMany({
            where: { userId: { in: authorIds }, provider: "discord" },
            orderBy: { updatedAt: "desc" },
            take: authorIds.length * 2,
        }),
    ]);
    const identityByUser = new Map<string, { displayName?: string | null; username?: string | null; avatarUrl?: string | null }>();
    for (const snapshot of snapshots) {
        if (!identityByUser.has(snapshot.userId)) {
            identityByUser.set(snapshot.userId, {
                displayName: snapshot.username,
                username: snapshot.username,
                avatarUrl: snapshot.avatarUrl,
            });
        }
    }
    for (const identity of identities) {
        if (!identityByUser.has(identity.userId)) {
            const metadata =
                identity.metadata && typeof identity.metadata === "object"
                    ? (identity.metadata as Record<string, unknown>)
                    : {};
            identityByUser.set(identity.userId, {
                displayName: identity.displayName,
                username:
                    typeof metadata.username === "string"
                        ? metadata.username
                        : identity.displayName,
                avatarUrl: identity.avatarUrl,
            });
        }
    }

    const candidates = posts
        .map((post) => {
            const haystack = [
                post.post_title,
                post.post_description,
                post.post_role,
                post.author_id,
                identityByUser.get(post.author_id)?.displayName,
                identityByUser.get(post.author_id)?.username,
            ]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();
            const matchedTokens = searchTokens.filter((token) => haystack.includes(token));
            const listingBudget = parseMoney(post.payment_usd);
            const budgetScore =
                budget && listingBudget
                    ? Math.max(0, 22 - Math.min(22, Math.abs(listingBudget - budget) / Math.max(1, budget) * 28))
                    : 5;
            const roleScore =
                role && post.post_role && post.post_role.toLowerCase().includes(role.toLowerCase())
                    ? 20
                    : 0;
            const directScore = target && haystack.includes(target.toLowerCase()) ? 24 : 0;
            const score = Math.round(
                35 +
                    directScore +
                    roleScore +
                    matchedTokens.length * 6 +
                    budgetScore +
                    Math.min(18, Number(post.dealCount ?? 0) * 5) +
                    Math.min(12, Number(post.responseCount ?? 0) * 2) +
                    Math.min(8, Number(post.saveCount ?? 0)) -
                    (post.scamFlagged ? 35 : 0)
            );
            const identity = identityByUser.get(post.author_id);
            return {
                score: Math.max(0, Math.min(100, score)),
                postId: post.post_id,
                authorId: post.author_id,
                label: identityLabel(post.author_id, identity),
                displayName: identity?.displayName || "Creator",
                username: identity?.username || null,
                avatarUrl: identity?.avatarUrl || null,
                title: post.post_title || "For-hire listing",
                role: post.post_role || "Creator",
                category: post.post_category || "for-hire",
                budgetUsd: listingBudget,
                paymentRobux: post.payment_robux || null,
                portfolioUrl: post.portfolioUrl || null,
                profileUrl: `/help/creators/${encodeURIComponent(post.author_id)}`,
                listingUrl: `/marketplace?post=${encodeURIComponent(post.post_id)}`,
                stats: {
                    views: post.viewCount,
                    saves: post.saveCount,
                    responses: post.responseCount,
                    deals: post.dealCount,
                },
                reasons: [
                    matchedTokens.length ? `${matchedTokens.length} scope match${matchedTokens.length === 1 ? "" : "es"}` : null,
                    roleScore ? "role match" : null,
                    budgetScore >= 16 ? "budget fit" : null,
                    Number(post.dealCount ?? 0) > 0 ? `${post.dealCount} deal${post.dealCount === 1 ? "" : "s"}` : null,
                ].filter(Boolean),
                risk: post.scamFlagged
                    ? post.scamFlagSummary || "Scam flag present"
                    : "No active listing risk flag",
            };
        })
        .filter((candidate) => directId || !searchTokens.length || candidate.score >= 38)
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);

    return res.json({ success: true, candidates });
}
