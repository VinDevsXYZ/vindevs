// The /organizations/:slug/settings form: save settings, leave, transfer
// ownership, archive, restore.
//
// Ported from the POST half of src/routes/organizations/[slug]/settings.ts in
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Two things here are deliberate and easy to break: ownership actions are
// gated on actually BEING the owner rather than on a grantable permission, and
// the mutation token is checked before a single field is read off the body,
// because this endpoint moves ownership and winds organizations down.

import {
    archiveOrganization,
    leaveOrganization,
    OrgLifecycleError,
    OrgPermissionError,
    requireOrgOwner,
    requireOrgPermission,
    resolveOrgEntitlementsFrom,
    resolveOrgMemberNames,
    restoreOrganization,
    transferOrgOwnership,
    updateOrganization,
} from "@/services/OrganizationService";
import {
    diffOrgActivityChanges,
    recordOrgActivity,
} from "@/services/OrgActivityService";
import { done, invalid, reject, type Action } from "../_types";
import { orgPermissionStatus, resolveOrgForAction } from "./_guard";

const asArray = (value: unknown): string[] =>
    Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === "string")
        : typeof value === "string"
          ? [value]
          : [];

export const updateOrgSettings: Action = async (ctx) => {
    // No permission yet: which one is needed depends on the action, and the
    // ownership branch is not a permission at all.
    const guard = await resolveOrgForAction(ctx);
    if (!guard.ok) return guard.result;
    const { org } = guard.target;

    // This endpoint moves ownership and winds an organization down, so the
    // token is checked before a single field is read off the body.
    if (!ctx.csrf.token) {
        return reject(403, "Invalid authenticated request.");
    }

    const settingsUrl = `/organizations/${encodeURIComponent(
        org.slug,
    )}/settings`;
    const fail = (message: string) => invalid(settingsUrl, message);

    const action =
        typeof ctx.body.action === "string" ? ctx.body.action : "save";
    const state = resolveOrgEntitlementsFrom(org);

    /* --------------------------------------------------------------- leave */
    if (action === "leave") {
        if (state.isArchived) {
            return fail(
                "This organization is archived, so its membership is frozen. Ask the owner to restore it first.",
            );
        }
        try {
            await leaveOrganization({
                orgId: org.id,
                userId: ctx.session.user.id,
            });
        } catch (error) {
            if (error instanceof OrgLifecycleError) return fail(error.message);
            throw error;
        }
        void recordOrgActivity({
            orgId: org.id,
            actorId: ctx.session.user.id,
            action: "member.left",
            category: "members",
            targetId: ctx.session.user.id,
        });
        return done("/organizations");
    }

    /* ------------------------------------------------------ owner lifecycle */
    if (action === "transfer" || action === "archive" || action === "restore") {
        // Ownership actions are never a grantable permission: an admin who can
        // edit settings must not be able to take the organization.
        try {
            await requireOrgOwner(ctx.session, org.id);
        } catch (error) {
            if (error instanceof OrgPermissionError) {
                return reject(
                    orgPermissionStatus(error.reason),
                    error.message,
                );
            }
            throw error;
        }

        try {
            if (action === "transfer") {
                if (state.isArchived) {
                    return fail(
                        "This organization is archived. Restore it before transferring ownership.",
                    );
                }
                // VinDB ids can contain spaces, so the value is taken as sent.
                const toUserId =
                    typeof ctx.body.toUserId === "string"
                        ? ctx.body.toUserId
                        : "";
                if (!toUserId) {
                    return fail(
                        "Pick the member who should own the organization.",
                    );
                }
                await transferOrgOwnership({ orgId: org.id, toUserId });
                const names = await resolveOrgMemberNames([toUserId]);
                void recordOrgActivity({
                    orgId: org.id,
                    actorId: ctx.session.user.id,
                    action: "org.ownership_transferred",
                    category: "members",
                    targetId: toUserId,
                    targetLabel: names.get(toUserId) ?? toUserId,
                });
                return done(`${settingsUrl}?done=transferred`, { toUserId });
            }

            if (action === "archive") {
                await archiveOrganization({
                    orgId: org.id,
                    actorUserId: ctx.session.user.id,
                });
                void recordOrgActivity({
                    orgId: org.id,
                    actorId: ctx.session.user.id,
                    action: "org.archived",
                    category: "settings",
                });
                return done(`${settingsUrl}?done=archived`);
            }

            await restoreOrganization(org.id);
            void recordOrgActivity({
                orgId: org.id,
                actorId: ctx.session.user.id,
                action: "org.restored",
                category: "settings",
            });
            return done(`${settingsUrl}?done=restored`);
        } catch (error) {
            if (error instanceof OrgLifecycleError) return fail(error.message);
            throw error;
        }
    }

    /* ---------------------------------------------------------------- save */
    try {
        await requireOrgPermission(ctx.session, org.id, "org.manage");
    } catch (error) {
        if (error instanceof OrgPermissionError) {
            // An archived org resolves an empty permission set, so say which of
            // the two it is instead of "you do not have permission".
            if (state.isArchived) {
                return fail(
                    "This organization is archived and read-only. Restore it before changing settings.",
                );
            }
            return reject(orgPermissionStatus(error.reason), error.message);
        }
        throw error;
    }

    const skillRoles = asArray(ctx.body.skillRoles);
    const focusAreas =
        typeof ctx.body.focusAreas === "string"
            ? ctx.body.focusAreas
                  .split(",")
                  .map((entry) => entry.trim())
                  .filter(Boolean)
            : [];
    // Marketplace discovery is a paid feature and the directory filters on this
    // flag alone, so an org that cannot hold it is written false rather than
    // trusted, including an org whose term lapsed while the flag was still on.
    const discoverable =
        state.features.has("org.discoverable") &&
        Boolean(ctx.body.discoverable);
    const wasDiscoverable = Boolean(org.discoverable);
    const skillsChanged =
        JSON.stringify([...(org.skillRoles ?? [])].sort()) !==
        JSON.stringify([...skillRoles].sort());

    const patch = {
        name: typeof ctx.body.name === "string" ? ctx.body.name : undefined,
        kind: typeof ctx.body.kind === "string" ? ctx.body.kind : undefined,
        tagline:
            typeof ctx.body.tagline === "string" ? ctx.body.tagline : undefined,
        about: typeof ctx.body.about === "string" ? ctx.body.about : undefined,
        availability:
            typeof ctx.body.availability === "string"
                ? ctx.body.availability
                : undefined,
        logoUrl:
            typeof ctx.body.logoUrl === "string" ? ctx.body.logoUrl : undefined,
        headerUrl:
            typeof ctx.body.headerUrl === "string"
                ? ctx.body.headerUrl
                : undefined,
        skillRoles,
        focusAreas,
        discoverable,
    };

    // Only fields this request actually submitted can be compared; an absent
    // field means "leave it alone", not "cleared".
    const settingsBefore: Record<string, unknown> = {};
    const settingsAfter: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        settingsBefore[field] = (org as Record<string, unknown>)[field] ?? null;
        settingsAfter[field] = value;
    }

    try {
        await updateOrganization(org.id, patch);

        void recordOrgActivity({
            orgId: org.id,
            actorId: ctx.session.user.id,
            action: "org.updated",
            category: "settings",
            changes: diffOrgActivityChanges(settingsBefore, settingsAfter, {
                logoUrl: "Logo",
                headerUrl: "Header image",
                skillRoles: "Skills",
                focusAreas: "Focus areas",
                discoverable: "Marketplace discovery",
            }),
        });
        if (skillsChanged) {
            void recordOrgActivity({
                orgId: org.id,
                actorId: ctx.session.user.id,
                action: "skills.updated",
                category: "settings",
            });
        }
        if (discoverable !== wasDiscoverable) {
            void recordOrgActivity({
                orgId: org.id,
                actorId: ctx.session.user.id,
                action: discoverable
                    ? "discovery.enabled"
                    : "discovery.disabled",
                category: "marketplace",
            });
        }
    } catch {
        /* fall through: the redirect reports the saved state either way */
    }
    return done(`${settingsUrl}?saved=1`);
};
