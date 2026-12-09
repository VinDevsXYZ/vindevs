import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    getOrgWithMembership,
    isActiveMembership,
} from "@/services/OrganizationService";
import { markPresence } from "@/services/OrgActivityService";

export async function POST(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const session = resolveSessionFromRequest(req);
    if (!session) return res.status(401).json({ ok: false });

    const orgIdParam = String(req.params.orgId ?? "");
    const found = await getOrgWithMembership(orgIdParam, session.user.id);
    if (!found) return res.status(404).json({ ok: false });
    const isOwner = found.org.ownerUserId === session.user.id;
    if (!isOwner && !isActiveMembership(found.membership)) {
        return res.status(403).json({ ok: false });
    }

    const online = markPresence(found.org.id, session.user.id);
    res.json({ ok: true, online: online.length });
}
