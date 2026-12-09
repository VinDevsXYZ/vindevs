import type { WorkspaceKnowledge } from "@contracts/workspaces";
import { mediaUrl } from "../../../lib/media-url";
import { getView } from "../../../lib/view-api";
import { WorkspaceFrame } from "../_components/frame";
import { KnowledgeMap } from "./knowledge-map";

const path = "/workspaces/knowledge";
const additional = [
    { key: "project", label: "Projects" },
    { key: "listing", label: "Marketplace listings" },
    { key: "skill", label: "Skills" },
];
const labels: Record<string, string> = {
    workspace: "Project workspaces",
    person: "People you work with",
};
export const metadata = { title: "Workspace knowledge map" };

export default async function KnowledgePage() {
    const { data } = await getView<WorkspaceKnowledge>(path);
    const nodes = data.graph?.nodes ?? [];
    const groups = [...data.types, ...additional]
        .map(({ key, label }) => ({
            key,
            label: labels[key] ?? label,
            items: nodes.filter((node) => node.type === key),
        }))
        .filter(({ items }) => items.length > 0);

    return (
        <WorkspaceFrame
            title="Knowledge map"
            intro="Explore how your documents, tasks, people, and projects connect across your workspace."
        >
            {nodes.length > 0 && <KnowledgeMap nodes={nodes} />}
            {groups.length ? (
                <div className="grid items-start gap-3 sm:grid-cols-2">
                    {groups.map(({ key, label, items }) => (
                        <details
                            key={key}
                            className="vd-card min-w-0 p-4"
                        >
                            <summary className="legal-contents-summary flex min-h-(--vd-target) cursor-pointer items-center justify-between font-semibold">
                                <span>
                                    {label}{" "}
                                    <span className="text-sm text-ink-muted">
                                        ({items.length})
                                    </span>
                                </span>
                            </summary>
                            <ul className="divide-y divide-line-subtle">
                                {items.map((item) => {
                                    const href = mediaUrl(item.href);
                                    return (
                                        <li
                                            key={item.id}
                                            className="break-anywhere text-sm"
                                        >
                                            {href ? (
                                                <a
                                                    href={href}
                                                    className="inline-flex min-h-(--vd-target) items-center underline underline-offset-4"
                                                >
                                                    {item.label}
                                                </a>
                                            ) : (
                                                <p className="py-2">
                                                    {item.label}
                                                </p>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </details>
                    ))}
                </div>
            ) : (
                <div className="vd-card p-4">
                    <p className="text-sm text-ink-muted">
                        {data.graph
                            ? "Related items will appear here as you create projects, documents, and tasks."
                            : "Could not load related items. Refresh the page to try again."}
                    </p>
                </div>
            )}
        </WorkspaceFrame>
    );
}
