// View model for /organizations/:slug/knowledge — the org knowledge graph.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Three states, and the page says something different for each: the plan does
// not hold the feature, the graph could not be built, or here it is. They are
// separated here rather than collapsed into "no graph", because "we switched
// it off because you are archived" and "the build failed" need different copy
// and only one of them is the viewer's to act on.

import { buildOrgKnowledgeGraph } from "@/services/KnowledgeGraphService";
import { logWarn } from "@/utils/logger";
import type { ViewLoader, ViewResult } from "../../_types";
import { orgShell, resolveOrgView, type OrgChrome } from "../_org";

export type OrgKnowledgeState = "locked" | "failed" | "ready";

export type OrgKnowledgeData = {
    org: OrgChrome;
    state: OrgKnowledgeState;
    graph: Awaited<ReturnType<typeof buildOrgKnowledgeGraph>> | null;
    /** Whether this viewer can act on a plan boundary themselves. */
    canSeePlans: boolean;
};

export const load: ViewLoader<OrgKnowledgeData> = async (
    ctx,
): Promise<ViewResult<OrgKnowledgeData>> => {
    const resolved = await resolveOrgView(ctx);
    if (!resolved.ok) return resolved.result;
    const { org, features, permissions, isArchived } = resolved.chrome;
    const canSeePlans = !isArchived && permissions.includes("org.billing");

    // The rail links this section for everyone, so a 404 here would read as a
    // broken page rather than a plan boundary.
    if (!features.includes("knowledge.graph")) {
        return {
            kind: "view",
            envelope: {
                shell: orgShell(ctx, resolved.context, `Knowledge - ${org.name}`),
                data: {
                    org: resolved.chrome,
                    state: "locked",
                    graph: null,
                    canSeePlans,
                },
            },
        };
    }

    const graph = await buildOrgKnowledgeGraph(org.id, org.name).catch(
        (error: unknown) => {
            logWarn("[org-knowledge] build failed", {
                message:
                    error instanceof Error ? error.message : String(error),
            });
            return null;
        },
    );

    return {
        kind: "view",
        envelope: {
            shell: orgShell(ctx, resolved.context, `Knowledge - ${org.name}`),
            data: {
                org: resolved.chrome,
                state: graph ? "ready" : "failed",
                graph,
                canSeePlans,
            },
        },
    };
};

export default load;
