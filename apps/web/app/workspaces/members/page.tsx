import type { WorkspaceMembers } from "@contracts/workspaces";
import { getView } from "../../../lib/view-api";
import { queryString, type PageQuery } from "../../../lib/query";
import {
    casePath,
    WorkspaceFrame,
    WorkspacePicker,
} from "../_components/frame";
import { Avatar } from "../_components/people";

const path = "/workspaces/members";
export const metadata = { title: "Project members" };

export default async function MembersPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const params = queryString(await searchParams, ["w"]);
    const { data } = await getView<WorkspaceMembers>(
        path,
        params.size ? `?${params}` : "",
    );
    return (
        <WorkspaceFrame
            title="Project members"
            intro="See who is on a project and what each person can do."
        >
            <WorkspacePicker
                path={path}
                projects={data.workspaces}
                selected={data.active?.id}
                allLabel="Most recent project"
            />
            {data.active ? (
                <section
                    className="grid gap-3"
                    aria-labelledby="project-roster"
                >
                    <h2 id="project-roster" className="break-anywhere">
                        {data.active.title}
                    </h2>
                    {data.members.length > 0 ? (
                        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {data.members.map((member) => (
                                <li
                                    key={member.role}
                                    className="flex min-w-0 items-center gap-3 rounded-lg border border-line bg-surface p-4"
                                >
                                    <Avatar source={member.avatarUrl} />
                                    <div className="grid min-w-0 gap-1">
                                        <strong className="break-anywhere">
                                            {member.name}
                                            {member.isViewer && " (you)"}
                                        </strong>
                                        <p className="text-sm text-ink-muted">
                                            {member.roleLabel}
                                        </p>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p>No members to show for this project.</p>
                    )}
                    <a
                        className="legal-link inline-flex min-h-(--vd-target) w-fit items-center border border-control-line px-3 text-sm"
                        href={casePath(data.active.id)}
                    >
                        Open project and access settings
                    </a>
                    <details className="rounded-lg border border-line bg-surface p-4">
                        <summary className="legal-contents-summary flex min-h-(--vd-target) cursor-pointer items-center justify-between font-semibold">
                            What each role can do
                        </summary>
                        <div className="grid gap-3 sm:grid-cols-3">
                            {(
                                [
                                    ["client", "Client"],
                                    ["developer", "Developer"],
                                    ["dispute", "Dispute staff"],
                                ] as const
                            ).map(([role, name]) => (
                                <section
                                    key={role}
                                    className="grid content-start gap-2"
                                >
                                    <h3 className="!text-base">{name}</h3>
                                    <ul className="list-disc space-y-1 pl-4 text-sm text-ink-muted">
                                        {data.capabilities
                                            .filter((item) => item[role])
                                            .map(({ label }) => (
                                                <li key={label}>{label}</li>
                                            ))}
                                    </ul>
                                </section>
                            ))}
                        </div>
                    </details>
                </section>
            ) : (
                <p className="rounded-lg border border-line bg-surface p-4">
                    {data.workspaces.length
                        ? "Pick a project to see its members."
                        : "Members will appear here when you have a project."}
                </p>
            )}
        </WorkspaceFrame>
    );
}
