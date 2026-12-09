// Create an org-owned workspace document.
//
// Ported from the POST half of src/routes/organizations/[slug]/documents.ts in
// Phase 2 of docs/frontend-rebuild-plan.md.

import { createWorkspaceDocument } from "@/services/WorkspaceDocService";
import { recordOrgActivity } from "@/services/OrgActivityService";
import { done, type Action } from "../_types";
import { resolveOrgForAction } from "./_guard";

export const createOrgDocument: Action = async (ctx) => {
    const guard = await resolveOrgForAction(ctx, {
        permission: "workspaces.manage",
    });
    if (!guard.ok) return guard.result;
    const { org } = guard.target;

    try {
        const doc = await createWorkspaceDocument({
            ownerId: ctx.session.user.id,
            ownerOrgId: org.id,
            title: "Untitled document",
        });
        void recordOrgActivity({
            orgId: org.id,
            actorId: ctx.session.user.id,
            action: "document.created",
            category: "docs",
            targetId: doc.id,
            targetLabel: doc.title,
            targetHref: `/workspaces/documents/${encodeURIComponent(doc.id)}`,
        });
        return done(`/workspaces/documents/${encodeURIComponent(doc.id)}`, {
            documentId: doc.id,
        });
    } catch {
        // Swallowed before the port too: the document list is the safe landing
        // place and it will show that nothing was created.
        return done(`/organizations/${org.slug}/documents`);
    }
};
