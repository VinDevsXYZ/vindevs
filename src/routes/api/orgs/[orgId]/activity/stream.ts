import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    getOrgWithMembership,
    isActiveMembership,
    resolveOrgPermissions,
} from "@/services/OrganizationService";
import {
    orgActivityBus,
    onlineUserIds,
    visibleActivityCategories,
    type OrgActivityEntry,
    type OrgPresencePayload,
} from "@/services/OrgActivityService";

const MAX_TOTAL_CONNECTIONS = 400;
const MAX_PER_IP = 8;
const HEARTBEAT_MS = 25_000;

let totalConnections = 0;
const perIp = new Map<string, number>();

const clientIp = (req: Request) => {
    const fwd = req.headers["x-forwarded-for"];
    if (typeof fwd === "string" && fwd.length) return fwd.split(",")[0]!.trim();
    return req.ip ?? req.socket?.remoteAddress ?? "unknown";
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({ error: "Not signed in." });
        return;
    }
    const orgIdParam = String(req.params.orgId ?? "");
    const found = await getOrgWithMembership(orgIdParam, session.user.id);
    if (!found) {
        res.status(404).json({ error: "Organization not found." });
        return;
    }
    const isOwner = found.org.ownerUserId === session.user.id;
    if (!isOwner && !isActiveMembership(found.membership)) {
        res.status(403).json({ error: "Not a member." });
        return;
    }
    const orgId = found.org.id;
    // The bus carries every entry, including the administrative categories the
    // feed itself withholds. Ticking "member.role_changed" at someone who may
    // not read member history hands them that history one event at a time.
    const readable = new Set<string>(
        visibleActivityCategories(
            resolveOrgPermissions(found.membership, found.org, session.user.id),
        ),
    );

    const ip = clientIp(req);
    if (totalConnections >= MAX_TOTAL_CONNECTIONS) {
        res.status(503).json({ error: "Activity stream at capacity." });
        return;
    }
    const ipCount = perIp.get(ip) ?? 0;
    if (ipCount >= MAX_PER_IP) {
        res.status(429).json({ error: "Too many connections." });
        return;
    }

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

    send("presence", { online: onlineUserIds(orgId).length });

    const onActivity = (entry: OrgActivityEntry) => {
        if (entry.orgId !== orgId) return;
        if (!readable.has(entry.category)) return;
        send("activity", { id: entry.id, action: entry.action, category: entry.category });
    };
    const onPresence = (payload: OrgPresencePayload) => {
        if (payload.orgId !== orgId) return;
        send("presence", { online: payload.online.length });
    };
    orgActivityBus.on("activity", onActivity);
    orgActivityBus.on("presence", onPresence);

    const heartbeat = setInterval(() => {
        res.write(`: ping ${Date.now()}\n\n`);
    }, HEARTBEAT_MS);

    let closed = false;
    const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        orgActivityBus.off("activity", onActivity);
        orgActivityBus.off("presence", onPresence);
        totalConnections = Math.max(0, totalConnections - 1);
        const next = (perIp.get(ip) ?? 1) - 1;
        if (next <= 0) perIp.delete(ip);
        else perIp.set(ip, next);
        try {
            res.end();
        } catch {
            /* already closed */
        }
    };

    req.on("close", cleanup);
    req.on("error", cleanup);
    res.on("error", cleanup);
}
