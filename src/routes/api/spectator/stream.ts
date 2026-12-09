import type { Request, Response } from "express";
import {
    getRecentMessages,
    getSpectatorChannels,
    isSpectatorChannel,
    spectatorBus,
    type SpectatorMessage,
} from "@/services/SpectatorService";

const MAX_TOTAL_CONNECTIONS = 300;
const MAX_PER_IP = 6;
const HEARTBEAT_MS = 25_000;

let totalConnections = 0;
const perIp = new Map<string, number>();

const clientIp = (req: Request) => {
    const fwd = req.headers["x-forwarded-for"];
    if (typeof fwd === "string" && fwd.length) {
        return fwd.split(",")[0]!.trim();
    }
    return req.ip ?? req.socket?.remoteAddress ?? "unknown";
};

export async function GET(req: Request, res: Response) {
    const ip = clientIp(req);

    if (totalConnections >= MAX_TOTAL_CONNECTIONS) {
        res.status(503).json({ error: "Spectator at capacity." });
        return;
    }
    const ipCount = perIp.get(ip) ?? 0;
    if (ipCount >= MAX_PER_IP) {
        res.status(429).json({ error: "Too many spectator connections." });
        return;
    }

    const requested =
        typeof req.query.channel === "string" ? req.query.channel : null;
    if (requested && !(await isSpectatorChannel(requested))) {
        res.status(404).json({ error: "Channel is not spectatable." });
        return;
    }

    const allowed = new Set(
        requested
            ? [requested]
            : (await getSpectatorChannels()).map((c) => c.channelId)
    );

    res.statusCode = 200;
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    totalConnections += 1;
    perIp.set(ip, ipCount + 1);

    const send = (event: string, payload: unknown) => {
        res.write(`event: ${event}\n`);
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    // Initial snapshot for each allowed channel.
    try {
        for (const channelId of allowed) {
            const messages = await getRecentMessages(channelId);
            send("snapshot", { channelId, messages });
        }
    } catch {
        // Snapshot best-effort; live stream continues regardless.
    }

    const onMessage = (msg: SpectatorMessage) => {
        if (!allowed.has(msg.channelId)) return;
        send("message", msg);
    };
    spectatorBus.on("message", onMessage);

    const heartbeat = setInterval(() => {
        res.write(`: ping ${Date.now()}\n\n`);
    }, HEARTBEAT_MS);

    let closed = false;
    const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        spectatorBus.off("message", onMessage);
        totalConnections = Math.max(0, totalConnections - 1);
        const next = (perIp.get(ip) ?? 1) - 1;
        if (next <= 0) perIp.delete(ip);
        else perIp.set(ip, next);
        try {
            res.end();
        } catch {
            // already closed
        }
    };

    req.on("close", cleanup);
    req.on("error", cleanup);
    res.on("error", cleanup);
}
