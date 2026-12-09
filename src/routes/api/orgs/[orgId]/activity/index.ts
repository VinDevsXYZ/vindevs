import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    getOrgWithMembership,
    isActiveMembership,
    resolveOrgMemberNames,
    resolveOrgPermissions,
    resolveOrgEntitlementsFrom,
} from "@/services/OrganizationService";
import {
    listOrgActivity,
    onlineUserIds,
} from "@/services/OrgActivityService";
import { renderActivityFeed } from "@/routes/organizations/_ui";

type OrgMemberCheck =
    | { ok: false; status: number }
    | {
          ok: true;
          session: NonNullable<ReturnType<typeof resolveSessionFromRequest>>;
          org: NonNullable<Awaited<ReturnType<typeof getOrgWithMembership>>>["org"];
          membership: NonNullable<
              Awaited<ReturnType<typeof getOrgWithMembership>>
          >["membership"];
      };

/** Resolve the org and assert the session is an active member (or owner). */
export const requireOrgMember = async (req: Request): Promise<OrgMemberCheck> => {
    const session = resolveSessionFromRequest(req);
    if (!session) return { ok: false, status: 401 };
    const orgId = String(req.params.orgId ?? "");
    const found = await getOrgWithMembership(orgId, session.user.id);
    if (!found) return { ok: false, status: 404 };
    const isOwner = found.org.ownerUserId === session.user.id;
    if (!isOwner && !isActiveMembership(found.membership)) {
        return { ok: false, status: 403 };
    }
    return { ok: true, session, org: found.org, membership: found.membership };
};

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");
    const ctx = await requireOrgMember(req);
    if (!ctx.ok) return res.status(ctx.status).json({ ok: false });
    const { org } = ctx;

    const limit = Math.min(
        Math.max(parseInt(String(req.query.limit ?? "40"), 10) || 40, 1),
        80,
    );
    const category =
        typeof req.query.category === "string" && req.query.category
            ? req.query.category
            : undefined;

    // This endpoint refreshes the HQ feed, so it has to answer with the same
    // rows the page rendered: the viewer's own permissions decide which
    // administrative categories are readable, and a free Workroom sees the
    // same retention window here as it does on the activity page.
    const permissions = resolveOrgPermissions(
        ctx.membership,
        org,
        ctx.session.user.id,
    );
    const retentionDays = resolveOrgEntitlementsFrom(org).activityRetentionDays;
    const activity = await listOrgActivity(org.id, {
        limit,
        category,
        viewerPermissions: permissions,
        since: retentionDays
            ? new Date(Date.now() - retentionDays * 86_400_000)
            : null,
    });
    const names = await resolveOrgMemberNames(activity.map((a) => a.actorId));
    const online = onlineUserIds(org.id);

    res.json({
        ok: true,
        online: online.length,
        html: renderActivityFeed(activity, names, { live: true }),
    });
}
