import type { Request, Response } from "express";
import {
    getRecentMessages,
    isSpectatorChannel,
} from "@/services/SpectatorService";

export async function GET(req: Request, res: Response) {
    const channel =
        typeof req.query.channel === "string" ? req.query.channel : null;
    if (!channel) {
        res.status(400).json({ error: "channel query param required." });
        return;
    }
    if (!(await isSpectatorChannel(channel))) {
        res.status(404).json({ error: "Channel is not spectatable." });
        return;
    }
    const messages = await getRecentMessages(channel);
    res.setHeader("Cache-Control", "no-store");
    res.json({ channelId: channel, messages });
}
