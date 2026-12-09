import type {
    WorkspaceCard,
    WorkspaceOverview,
} from "@contracts/workspaces";
import { getView } from "../../lib/view-api";
import { single, type PageQuery } from "../../lib/query";
import { EmptyState } from "../../components/page-structure";
import {
    casePath,
    projectQuery,
    WorkspaceFrame,
    WorkspacePicker,
} from "./_components/frame";

const path = "/workspaces";
export const metadata = { title: "Workspace overview" };

function ProjectRow({
    project,
    showAction = false,
}: {
    project: WorkspaceCard;
    showAction?: boolean;
}) {
    return (
        <li className="grid items-center gap-2 p-4 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0">
                <a
                    href={casePath(project.id)}
                    className="inline-flex min-h-(--vd-target) items-center break-anywhere font-semibold underline-offset-4 hover:underline"
                >
                    {project.title}
                </a>
                <p className="break-anywhere text-sm text-ink-muted">
                    {showAction ? project.nextAction : project.caseStatus}
                    {project.unreadMessages > 0
                        ? ` - ${project.unreadMessages} unread`
                        : ""}
                </p>
            </div>
            <span className="text-sm text-ink-muted">{project.dealValue}</span>
        </li>
    );
}

export default async function WorkspacePage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const selected = single((await searchParams).w);
    const { data } = await getView<WorkspaceOverview>(
        path,
        projectQuery(selected),
    );
    const { activeWorkspace: project, dashboard, workspaces } = data;
    return (
        <WorkspaceFrame
            title={project?.title ?? "Your workspace"}
            intro={
                project
                    ? "See what’s next and open the tools for this project."
                    : "See your projects and what needs your attention."
            }
            action={
                <a
                    className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                    href={project ? casePath(project.id) : "/workspaces/game-projects"}
                >
                    {project ? "Open the deal" : "Start a deal"}
                </a>
            }
        >
            <WorkspacePicker
                path={path}
                projects={workspaces}
                selected={project?.id}
            />
            {project ? (
                <section className="grid justify-items-start gap-3 rounded-lg border border-line bg-surface p-4 sm:p-6">
                    <h2>What’s next</h2>
                    <p>{project.nextAction || project.caseStatus}</p>
                    <p className="text-sm text-ink-muted">
                        {project.caseStatus} - {project.dealValue}
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <a
                            className="legal-link inline-flex min-h-(--vd-target) items-center border border-control-line px-3 text-sm"
                            href={`/workspaces/tasks${projectQuery(project.id)}`}
                        >
                            See tasks
                        </a>
                        <a
                            className="legal-link inline-flex min-h-(--vd-target) items-center border border-control-line px-3 text-sm"
                            href={`/workspaces/messages${projectQuery(project.id)}`}
                        >
                            Read messages
                        </a>
                        <a
                            className="legal-link inline-flex min-h-(--vd-target) items-center border border-control-line px-3 text-sm"
                            href={`/workspaces/documents${projectQuery(project.id)}`}
                        >
                            Open documents
                        </a>
                    </div>
                </section>
            ) : (
                <>
                    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
                        {[
                            ["Active deals", dashboard.activeCount],
                            ["Need your attention", dashboard.priorityCount],
                            ["Finished deals", dashboard.completedCount],
                            ["Documents", dashboard.docCount],
                        ].map(([label, count]) => (
                            <div className="grid gap-1 bg-surface p-4" key={label}>
                                <dt className="text-sm text-ink-muted">
                                    {label}
                                </dt>
                                <dd className="text-2xl font-semibold tabular-nums">
                                    {count}
                                </dd>
                            </div>
                        ))}
                    </dl>
                    {dashboard.priorities.length > 0 && (
                        <section className="grid gap-3">
                            <h2>Needs your attention</h2>
                            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                                {dashboard.priorities.map((entry) => (
                                    <ProjectRow
                                        key={entry.id}
                                        project={entry}
                                        showAction
                                    />
                                ))}
                            </ul>
                        </section>
                    )}
                    <section className="grid gap-3">
                        <h2>Recent deals</h2>
                        {dashboard.recent.length ? (
                            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                                {dashboard.recent.map((entry) => (
                                    <ProjectRow
                                        key={entry.id}
                                        project={entry}
                                    />
                                ))}
                            </ul>
                        ) : (
                            <EmptyState title="No active deals yet">When you start or join a deal, its status and next steps will appear here.</EmptyState>
                        )}
                    </section>
                </>
            )}
        </WorkspaceFrame>
    );
}
