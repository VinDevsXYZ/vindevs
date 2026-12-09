import type { Request, Response } from "express";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { getMarketplaceAnalytics } from "@/services/MarketplaceAnalyticsService";

const csv = (value: unknown) => `"${String(value ?? "").replace(/"/g, `""`)}"`;

export async function GET(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;
    const analytics = await getMarketplaceAnalytics(session.user.id);
    if (!analytics.premium?.active) {
        return res.status(403).json({ success: false, error: "Premium required." });
    }
    const rows = [
        ["date", "views", "clicks", "saves", "responses", "deals"],
        ...analytics.daily.map((day) => [day.date, day.views, day.clicks, day.saves, day.responses, day.deals]),
    ];
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="marketplace-analytics-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(rows.map((row) => row.map(csv).join(",")).join("\n"));
}
