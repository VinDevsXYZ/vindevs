import { listCasesForUser } from "@/services/CaseService";
import {
    buildKnowledgeGraph,
    type KgNode,
    type KgNodeType,
} from "@/services/KnowledgeGraphService";
import type { ViewLoader } from "../_types";
import {
    workspaceLogin,
    workspaceShell,
    workspaceSummary,
    type WorkspaceSummary,
} from "./_workspace";

const KG_TYPES: Array<{ key: KgNodeType; label: string }> = [
    { key: "organization", label: "Organizations" },
    { key: "workspace", label: "Workspaces" },
    { key: "document", label: "Documents" },
    { key: "task", label: "Tasks" },
    { key: "person", label: "Collaborators" },
    { key: "asset", label: "Assets" },
    { key: "payment", label: "Payments" },
];

type WorkspaceKnowledgeData = {
    graph: Awaited<ReturnType<typeof buildKnowledgeGraph>> | null;
    workspaces: WorkspaceSummary[];
    fallbackNodes: KgNode[];
    types: typeof KG_TYPES;
    stats: Partial<Record<KgNodeType, number>>;
    nodeCount: number;
    edgeCount: number;
};

export const load: ViewLoader<WorkspaceKnowledgeData> = async (ctx) => {
    if (!ctx.session) return workspaceLogin("/workspaces/knowledge");
    const [graph, workspaces] = await Promise.all([
        buildKnowledgeGraph(ctx.session.user.id, "You").catch((err) => {
            console.warn("[knowledge] graph build failed", err);
            return null;
        }),
        listCasesForUser(ctx.session.user.id).catch(() => []),
    ]);

    const stats = graph?.stats ?? {};
    const nodeCount = (graph?.nodes.length ?? 1) - 1; // exclude "you"
    const edgeCount = graph?.edges.length ?? 0;

    const fallbackNodes: KgNode[] = (graph?.nodes ?? [])
        .filter((n) => n.type !== "you")
        .sort(
            (a, b) =>
                b.size - a.size ||
                Date.parse(b.updatedAt ?? b.createdAt ?? "0") -
                    Date.parse(a.updatedAt ?? a.createdAt ?? "0"),
        )
        .slice(0, 12);
    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(
                ctx,
                "Knowledge - Workspaces",
                "Your VinDevs knowledge world, a 3D map of your organization's knowledge.",
            ),
            data: {
                graph,
                workspaces: workspaces.map(workspaceSummary),
                types: KG_TYPES,
                stats,
                nodeCount,
                edgeCount,
                fallbackNodes,
            },
        },
    };
};
