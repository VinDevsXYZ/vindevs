import { AppLink } from "../../../components/app-link";
import type {
    WorkspaceTasks,
    WorkspaceTask,
} from "@contracts/workspaces";
import { queryString, type PageQuery } from "../../../lib/query";
import { getView } from "../../../lib/view-api";
import {
    casePath,
    projectQuery,
    workspaceDate,
    WorkspaceFrame,
    WorkspacePicker,
} from "../_components/frame";
import { TaskControls } from "./task-controls";

const path = "/workspaces/tasks";
export const metadata = { title: "Workspace tasks" };
const buckets: { key: WorkspaceTask["status"]; name: string }[] = [
    { key: "todo", name: "To do" },
    { key: "doing", name: "In progress" },
    { key: "done", name: "Done" },
];

export default async function TasksPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const params = queryString(await searchParams, ["w", "view"]);
    const { data } = await getView<WorkspaceTasks>(
        path,
        params.size ? `?${params}` : "",
    );
    const project = data.activeWorkspace;
    const members = new Map(
        data.memberList.map((member) => [member.id, member.name]),
    );
    const board = data.view !== "list";
    const sections = board ? buckets : [{ key: "all", name: "All tasks" }];
    const viewHref = `${path}?${new URLSearchParams({ ...(project ? { w: project.id } : {}), view: board ? "list" : "board" })}`;

    return (
        <WorkspaceFrame
            title="Tasks"
            intro={
                project
                    ? `Plan the work for ${project.title}.`
                    : "See all your tasks. Pick a project to add or change one."
            }
        >
            <div className="flex flex-wrap items-end justify-between gap-3">
                <WorkspacePicker
                    path={path}
                    projects={data.workspaces}
                    selected={project?.id}
                    view={data.view}
                />
                <AppLink
                    href={viewHref}
                    className="legal-link inline-flex min-h-(--vd-target) items-center border border-control-line px-3 text-sm"
                >
                    {board ? "Switch to list" : "Switch to board"}
                </AppLink>
            </div>
            {project && data.canWrite && (
                <details className="rounded-lg border border-line bg-surface p-4">
                    <summary className="legal-contents-summary flex min-h-(--vd-target) cursor-pointer items-center justify-between font-semibold">
                        Add a task
                    </summary>
                    <TaskControls
                        key={project.id}
                        caseId={project.id}
                        csrfToken={data.csrfToken}
                        members={data.memberList}
                    />
                </details>
            )}
            {project && !data.canWrite && (
                <p className="text-sm text-ink-muted">
                    {data.writeBlockReason ||
                        "You can read this project’s tasks."}
                </p>
            )}
            {data.tasks.length === 0 && (
                <p className="rounded-lg border border-line bg-surface p-4">
                    {project
                        ? "This project has no tasks yet."
                        : "Your tasks will appear here when a project adds them."}
                </p>
            )}
            {data.tasks.length > 0 && (
                <div
                    className={
                        board
                            ? "grid items-start gap-4 lg:grid-cols-3"
                            : "grid gap-3"
                    }
                >
                    {sections.map(({ key, name }) => {
                        const items = data.tasks.filter(
                            (task) => key === "all" || task.status === key,
                        );
                        return (
                            <section key={key} className="grid min-w-0 gap-3">
                                <h2 className="!text-lg">
                                    {name}{" "}
                                    <span className="text-sm text-ink-muted">
                                        {items.length}
                                    </span>
                                </h2>
                                {items.length ? (
                                    <ul className="grid gap-3">
                                        {items.map((task) => (
                                            <li
                                                key={task.id}
                                                className="grid min-w-0 gap-3 rounded-lg border border-line bg-surface p-4"
                                            >
                                                <h3 className="break-anywhere !text-base">
                                                    {task.title}
                                                </h3>
                                                {task._ws && (
                                                    <a
                                                        className="inline-flex min-h-(--vd-target) w-fit items-center break-anywhere text-sm underline underline-offset-4"
                                                        href={`${path}${projectQuery(task.caseId)}`}
                                                    >
                                                        {task._ws}
                                                    </a>
                                                )}
                                                {task.description && (
                                                    <p className="break-anywhere whitespace-pre-wrap text-sm">
                                                        {task.description}
                                                    </p>
                                                )}
                                                <p className="break-anywhere text-sm text-ink-muted">
                                                    {[
                                                        !board
                                                            ? buckets.find(
                                                                  (item) =>
                                                                      item.key ===
                                                                      task.status,
                                                              )?.name
                                                            : null,
                                                        task.dueAt
                                                            ? `Due ${workspaceDate.format(new Date(task.dueAt))}`
                                                            : null,
                                                        task.priority === "high"
                                                            ? "High priority"
                                                            : null,
                                                        ...task.assignedToIds.map(
                                                            (id) =>
                                                                members.get(id),
                                                        ),
                                                    ]
                                                        .filter(Boolean)
                                                        .join(" - ")}
                                                </p>
                                                {task.checklist.length > 0 && (
                                                    <ul className="grid gap-1 text-sm text-ink-muted">
                                                        {task.checklist.map(
                                                            (item, index) => (
                                                                <li key={index}>
                                                                    {item.done
                                                                        ? "Done"
                                                                        : "To do"}{" "}
                                                                    -{" "}
                                                                    {item.text}
                                                                </li>
                                                            ),
                                                        )}
                                                    </ul>
                                                )}
                                                {task.labels.length > 0 && (
                                                    <p className="break-anywhere text-sm text-ink-muted">
                                                        {task.labels.join(
                                                            " - ",
                                                        )}
                                                    </p>
                                                )}
                                                {project && data.canWrite && (
                                                    <details>
                                                        <summary className="legal-contents-summary flex min-h-(--vd-target) cursor-pointer items-center justify-between gap-2 text-sm font-semibold">
                                                            Change status
                                                        </summary>
                                                        <TaskControls
                                                            key={task.status}
                                                            caseId={task.caseId}
                                                            csrfToken={
                                                                data.csrfToken
                                                            }
                                                            task={task}
                                                            members={
                                                                data.memberList
                                                            }
                                                        />
                                                    </details>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p className="rounded-lg border border-line p-4 text-sm text-ink-muted">
                                        No tasks here.
                                    </p>
                                )}
                            </section>
                        );
                    })}
                </div>
            )}
            {project && (
                <a
                    className="inline-flex min-h-(--vd-target) w-fit items-center text-sm underline underline-offset-4"
                    href={casePath(project.id)}
                >
                    Open the full project
                </a>
            )}
        </WorkspaceFrame>
    );
}
