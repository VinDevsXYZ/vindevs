// Create a project inside an organization.
//
// Ported from the POST half of src/routes/organizations/[slug]/projects.ts in
// Phase 2 of docs/frontend-rebuild-plan.md. Keeps the mutation-token check that
// route gained: the form had always carried `_csrf` and nothing was verifying
// it, so any site could create projects in an org the visitor belonged to.

import { createOrgProject as createOrgProjectRecord } from "@/services/OrgProjectService";
import { recordOrgActivity } from "@/services/OrgActivityService";
import { done, reject, type Action } from "../_types";
import { resolveOrgForAction } from "./_guard";

export const createProject: Action = async (ctx) => {
    const guard = await resolveOrgForAction(ctx, {
        permission: "workspaces.manage",
    });
    if (!guard.ok) return guard.result;
    const { org } = guard.target;

    if (!ctx.csrf.token) {
        return reject(403, "Invalid authenticated request.");
    }

    const back = `/organizations/${org.slug}/projects`;
    const name = typeof ctx.body.name === "string" ? ctx.body.name : "";
    if (!name.trim()) return done(back);

    try {
        const project = await createOrgProjectRecord({
            orgId: org.id,
            name,
            createdById: ctx.session.user.id,
        });
        const href = `/organizations/${encodeURIComponent(
            org.slug,
        )}/projects/${encodeURIComponent(project.id)}`;
        void recordOrgActivity({
            orgId: org.id,
            actorId: ctx.session.user.id,
            action: "project.created",
            category: "projects",
            targetId: project.id,
            targetLabel: project.name,
            targetHref: href,
        });
        // Land in the project rather than back on the list: the point of
        // creating one is to start putting work inside it.
        return done(href, { projectId: project.id });
    } catch {
        /* fall through to the list, as before */
    }
    return done(back);
};
