import type { Request, Response } from "express";
import { container } from "@sapphire/framework";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import { findCreatorMatches } from "@/services/MiddlemanService/intelligence";

type ResolvedUser = {
    discordId: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
    robloxId: string | null;
    postTitle?: string | null;
    category?: string | null;
    role?: string | null;
    dealCount?: number;
};

const resolveDiscordUser = async (id: string) => {
    try {
        const u =
            container.client.users.cache.get(id) ??
            (await container.client.users.fetch(id));
        if (!u) return null;
        return {
            discordId: id,
            username: u.username,
            displayName: u.globalName?.trim() || u.username,
            avatarUrl: u.avatar
                ? `https://cdn.discordapp.com/avatars/${id}/${u.avatar}.png?size=64`
                : null,
        };
    } catch {
        return null;
    }
};

const attachRobloxIds = async (ids: string[]) => {
    if (!ids.length) return new Map<string, string | null>();
    const profiles = await Prisma.userProfile.findMany({
        where: { discordId: { in: ids } },
        select: { discordId: true, robloxId: true },
    });
    const map = new Map<string, string | null>();
    for (const p of profiles) map.set(p.discordId, p.robloxId ?? null);
    return map;
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
    const role = typeof req.query.role === "string" ? req.query.role.trim() : "";
    const best = req.query.best === "1" || req.query.best === "true";

    // Direct Discord ID lookup.
    if (/^\d{17,20}$/.test(q)) {
        const user = await resolveDiscordUser(q);
        if (!user) {
            return res.json({ success: true, mode: "id", results: [] });
        }
        const roblox = await attachRobloxIds([q]);
        return res.json({
            success: true,
            mode: "id",
            results: [{ ...user, robloxId: roblox.get(q) ?? null } satisfies ResolvedUser],
        });
    }

    // Categorical match from marketplace listings (fast pre-filter for AI).
    const matches = await findCreatorMatches({
        category: category || null,
        role: role || null,
        query: q || null,
        limit: best ? 8 : 14,
    });

    const seen = new Set<string>();
    const ordered = matches.filter((m) => {
        if (seen.has(m.authorId)) return false;
        seen.add(m.authorId);
        return true;
    });
    const robloxMap = await attachRobloxIds(ordered.map((m) => m.authorId));
    const resolved = await Promise.all(
        ordered.map(async (m) => {
            const user = await resolveDiscordUser(m.authorId);
            if (!user) return null;
            return {
                ...user,
                robloxId: robloxMap.get(m.authorId) ?? null,
                postTitle: m.title,
                category: m.category,
                role: m.role,
                dealCount: m.dealCount,
            } as ResolvedUser;
        })
    );

    return res.json({
        success: true,
        mode: best ? "best-match" : "search",
        results: resolved.filter((r): r is ResolvedUser => Boolean(r)),
    });
}
