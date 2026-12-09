// The /organizations/:slug/projects/:projectId form: rename a project, change
// its status, archive or restore it, and move deals and documents in and out.
//
// Ported from the POST half of
// src/routes/organizations/[slug]/projects/[projectId].ts in Phase 2 of
// docs/frontend-rebuild-plan.md.

import {
    getOrgProject,
    setCaseProject,
    setDocumentProject,
    updateOrgProject as updateOrgProjectRecord,
} from "@/services/OrgProjectService";
import {
    OrgPermissionError,
    requireOrgPermission,
} from "@/services/OrganizationService";
import { recordOrgActivity } from "@/services/OrgActivityService";
import { done, invalid, reject, type Action } from "../_types";
import { orgPermissionStatus, resolveOrgForAction } from "./_guard";

export const updateProject: Action = async (ctx) => {
    const guard = await resolveOrgForAction(ctx);
    if (!guard.ok) return guard.result;
    const { org } = guard.target;
    const projectId = String(ctx.params.projectId ?? "");

    // Archiving takes a project out of everyone's way, so the token is checked
    // before a single field is read off the body.
    if (!ctx.csrf.token) {
        return reject(403, "Invalid authenticated request.");
    }

    // Checked after the token and against the org already resolved, so this
    // path costs the same two reads it did before the port.
    try {
        await requireOrgPermission(ctx.session, org.id, "workspaces.manage");
    } catch (error) {
        if (error instanceof OrgPermissionError) {
            return reject(orgPermissionStatus(error.reason), error.message);
        }
        throw error;
    }

    const detailUrl = `/organizations/${encodeURIComponent(
        org.slug,
    )}/projects/${encodeURIComponent(projectId)}`;
    const projectsUrl = `/organizations/${encodeURIComponent(
        org.slug,
    )}/projects`;
    const fail = (message: string) => invalid(detailUrl, message);

    const action =
        typeof ctx.body.action === "string" ? ctx.body.action : "save";

    // Grouping work under the project. The row's own org is the authority, so
    // the service re-reads it; a case or document id that is not this org's is
    // refused rather than written. Ids may contain spaces, never trimmed.
    if (action.startsWith("attach-") || action.startsWith("detach-")) {
        const isDeal = action.endsWith("-deal");
        const targetId = String(
            (isDeal ? ctx.body.caseId : ctx.body.docId) ?? "",
        );
        if (!targetId) return fail("Pick something to move first.");
        const project = await getOrgProject(org.id, projectId);
        if (!project) return done(projectsUrl);
        const destination = action.startsWith("attach-") ? project.id : null;
        let moved = false;
        try {
            moved = isDeal
                ? await setCaseProject(org.id, targetId, destination)
                : await setDocumentProject(org.id, targetId, destination);
        } catch {
            return fail(
                "That change could not be saved. Try again in a moment.",
            );
        }
        if (!moved) {
            return fail("That work does not belong to this organization.");
        }
        void recordOrgActivity({
            orgId: org.id,
            actorId: ctx.session.user.id,
            action: "project.updated",
            category: "projects",
            targetId: project.id,
            targetLabel: project.name,
            targetHref: detailUrl,
        });
        return done(`${detailUrl}?moved=1`, { moved: targetId });
    }

    const patch: Parameters<typeof updateOrgProjectRecord>[2] =
        action === "archive"
            ? { status: "archived" }
            : action === "restore"
              ? { status: "active" }
              : {
                    name:
                        typeof ctx.body.name === "string"
                            ? ctx.body.name
                            : undefined,
                    description:
                        typeof ctx.body.description === "string"
                            ? ctx.body.description
                            : undefined,
                    status:
                        typeof ctx.body.status === "string"
                            ? ctx.body.status
                            : undefined,
                };

    if (
        action === "save" &&
        typeof patch.name === "string" &&
        !patch.name.trim()
    ) {
        return fail("Give the project a name.");
    }

    let project: Awaited<ReturnType<typeof updateOrgProjectRecord>>;
    try {
        project = await updateOrgProjectRecord(org.id, projectId, patch);
    } catch {
        return fail("That change could not be saved. Try again in a moment.");
    }
    if (!project) return done(projectsUrl);

    void recordOrgActivity({
        orgId: org.id,
        actorId: ctx.session.user.id,
        action: "project.updated",
        category: "projects",
        targetId: project.id,
        targetLabel: project.name,
        targetHref: detailUrl,
    });

    const marker =
        action === "archive"
            ? "archived=1"
            : action === "restore"
              ? "restored=1"
              : "saved=1";
    return done(`${detailUrl}?${marker}`, { projectId: project.id });
};
