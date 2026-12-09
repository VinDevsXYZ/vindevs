// Invite someone to an organization, by Discord ID or by shareable link.
//
// Ported from the POST half of src/routes/organizations/[slug]/invite.ts in
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Every outcome re-renders the invite form — including success, which shows
// either "invitation sent" or the link to copy — so nothing here redirects and
// the page reads the outcome out of `data`.

import Configuration from "@/Configuration";
import {
    createInvite,
    inviteMemberByDiscordId,
    normalizeRole,
    OrgPlanError,
    sanitizePermissions,
} from "@/services/OrganizationService";
import { recordOrgActivity } from "@/services/OrgActivityService";
import { done, rerender, type Action } from "../_types";
import { resolveOrgForAction } from "./_guard";

export const inviteOrgMember: Action = async (ctx) => {
    const guard = await resolveOrgForAction(ctx, {
        permission: "org.members.manage",
    });
    if (!guard.ok) return guard.result;
    const { org } = guard.target;

    const mode = typeof ctx.body.mode === "string" ? ctx.body.mode : "discord";
    // "owner" is never invitable: ownership moves through the settings form's
    // transfer action, which only the registered owner can run.
    const role =
        normalizeRole(ctx.body.role) === "owner"
            ? "member"
            : normalizeRole(ctx.body.role);
    const rawPerms = ctx.body.permissions;
    const permissions = sanitizePermissions(
        Array.isArray(rawPerms) ? rawPerms : rawPerms ? [rawPerms] : [],
    );

    // Primary path: invite by Discord ID → pending membership.
    if (mode !== "link") {
        const discordId =
            typeof ctx.body.discordId === "string" ? ctx.body.discordId : "";
        if (!discordId.trim()) {
            return rerender(400, "Enter a Discord user ID.", {
                variant: "discord",
            });
        }
        try {
            await inviteMemberByDiscordId(org.id, discordId, role, {
                permissions,
                invitedById: ctx.session.user.id,
            });
        } catch (error) {
            // Seat ceilings, invite budgets and declines all surface the same
            // way: back on the form, in place, with the reason.
            const planRefusal = error instanceof OrgPlanError;
            const message =
                error instanceof Error
                    ? error.message
                    : "Could not send the invite.";
            return rerender(planRefusal ? 402 : 400, message, {
                values: { discordId },
                variant: "discord",
            });
        }
        void recordOrgActivity({
            orgId: org.id,
            actorId: ctx.session.user.id,
            action: "member.invited",
            category: "members",
            targetId: discordId.trim(),
            targetLabel: discordId.trim(),
            metadata: { role },
        });
        return done(undefined, {
            sent: `Invitation sent to ${discordId.trim()}, they'll see it under Account menu → Organizations.`,
            discordId: discordId.trim(),
            role,
        });
    }

    // Fallback path: shareable token link.
    let rawToken: string;
    try {
        ({ rawToken } = await createInvite(org.id, {
            email: null,
            role,
            permissions,
            invitedById: ctx.session.user.id,
        }));
    } catch (error) {
        const planRefusal = error instanceof OrgPlanError;
        const message =
            error instanceof Error
                ? error.message
                : "Could not create invite.";
        return rerender(planRefusal ? 402 : 400, message, {
            variant: "link",
        });
    }
    void recordOrgActivity({
        orgId: org.id,
        actorId: ctx.session.user.id,
        action: "invite.created",
        category: "members",
        metadata: { role },
    });
    const base = Configuration.webApp.baseUrl.replace(/\/$/, "");
    return done(undefined, {
        inviteLink: `${base}/join/org/${rawToken}`,
        role,
    });
};
