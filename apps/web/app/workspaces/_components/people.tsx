import type { WorkspacePeople } from "@contracts/workspaces";
import { mediaUrl } from "../../../lib/media-url";
import { getView } from "../../../lib/view-api";
import { WorkspaceFrame } from "./frame";

export function Avatar({ source }: { source: string | null }) {
    const url = mediaUrl(source);
    if (!url) return null;
    return (
        <img
            src={url}
            width={40}
            height={40}
            alt=""
            loading="lazy"
            className="size-10 shrink-0 rounded-md object-cover"
        />
    );
}

export async function People({
    developersOnly = false,
}: {
    developersOnly?: boolean;
}) {
    const path = developersOnly
        ? "/workspaces/developers"
        : "/workspaces/teams";
    const { data } = await getView<WorkspacePeople>(path);
    const roster = developersOnly
        ? data.roster.filter(({ role }) => role === "Developer")
        : data.roster;
    return (
        <WorkspaceFrame
            title={developersOnly ? "Developers" : "People you work with"}
            intro={
                developersOnly
                    ? "See the developers on your projects."
                    : "See the clients and developers on your projects."
            }
        >
            {roster.length ? (
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {roster.map((person) => (
                        <li
                            key={person.username}
                            className="flex min-w-0 items-center gap-3 rounded-lg border border-line bg-surface p-4"
                        >
                            <Avatar source={person.avatarUrl} />
                            <div className="grid min-w-0 gap-1">
                                <strong className="break-anywhere">
                                    {person.username}
                                </strong>
                                <p className="text-sm text-ink-muted">
                                    {person.role} - {person.projects}{" "}
                                    {person.projects === 1
                                        ? "project"
                                        : "projects"}
                                </p>
                            </div>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="rounded-lg border border-line bg-surface p-4">
                    {developersOnly
                        ? "Developers will appear here when they join a project."
                        : "The people on your projects will appear here."}
                </p>
            )}
        </WorkspaceFrame>
    );
}
