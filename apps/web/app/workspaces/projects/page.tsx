import type { WorkspaceProject } from "@contracts/workspaces";
import { getView } from "../../../lib/view-api";
import { casePath, workspaceDate, WorkspaceFrame } from "../_components/frame";

const path = "/workspaces/projects";
export const metadata = { title: "Your projects" };

export default async function ProjectsPage() {
    const { data } = await getView<{ workspaces: WorkspaceProject[] }>(path);
    return (
        <WorkspaceFrame
            title="Your deals"
            intro="Open a deal to see the work, payment, and people involved."
            action={
                <a
                    href="/workspaces/game-projects"
                    className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                >
                    Start a deal
                </a>
            }
        >
            {data.workspaces.length ? (
                <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                    {data.workspaces.map((project) => (
                        <li
                            key={project.id}
                            className="grid items-start gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto]"
                        >
                            <div className="min-w-0">
                                <h2 className="!text-lg">
                                    <a
                                        href={casePath(project.id)}
                                        className="inline-flex min-h-(--vd-target) items-center break-anywhere underline-offset-4 hover:underline"
                                    >
                                        {project.title}
                                    </a>
                                </h2>
                                <p className="break-anywhere text-sm text-ink-muted">
                                    {[project.clientName, project.developerName]
                                        .filter(Boolean)
                                        .join(" - ")}
                                </p>
                            </div>
                            <div className="grid gap-1 text-sm sm:text-right">
                                <p className="font-semibold">
                                    {project.caseStatus}
                                    {project.dealValue
                                        ? ` - ${project.dealValue}`
                                        : ""}
                                </p>
                                <time
                                    className="text-ink-muted"
                                    dateTime={project.lastActivityAt}
                                >
                                    {workspaceDate.format(
                                        new Date(project.lastActivityAt),
                                    )}
                                </time>
                                {project.unreadMessages > 0 && (
                                    <a
                                        href={`/workspaces/messages?w=${encodeURIComponent(project.id)}`}
                                        className="inline-flex min-h-(--vd-target) items-center underline underline-offset-4"
                                    >
                                        {project.unreadMessages} unread{" "}
                                        {project.unreadMessages === 1
                                            ? "message"
                                            : "messages"}
                                    </a>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="rounded-lg border border-line bg-surface p-4">
                    You haven’t joined a project yet. Start one or ask a
                    teammate for an invite.
                </p>
            )}
        </WorkspaceFrame>
    );
}
