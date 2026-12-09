import type { GameProjectView } from "@contracts/game-projects";
import { AppLink } from "../../../components/app-link";
import { getView } from "../../../lib/view-api";
import { WorkspaceFrame } from "../_components/frame";
import { CreateProject, ProjectEditor } from "./project-editor";

export const metadata = { title: "Game projects" };

export default async function GameProjectsPage({
    searchParams,
}: {
    searchParams: Promise<{
        project?: string;
        credits?: string;
        session_id?: string;
    }>;
}) {
    const { project, credits, session_id } = await searchParams;
    const { data, shell } = await getView<GameProjectView>(
        "/workspaces/game-projects",
        typeof project === "string"
            ? `?project=${encodeURIComponent(project)}`
            : "",
    );
    return (
        <WorkspaceFrame
            immersive
            title="Game projects"
            intro="Charge live VinDevs Credits, appoint payouts to team members with e-contracts, and keep tasks, chat, and studio notes in one place."
        >
            {data.active ? (
                <ProjectEditor
                    key={data.active.id}
                    data={data}
                    project={data.active}
                    userName={shell.sessionUser?.username ?? "Client"}
                    creditReturnStatus={credits}
                    creditReturnSessionId={session_id}
                />
            ) : (
                <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(14rem,18rem)_minmax(0,1fr)]">
                    <aside className="grid min-w-0 gap-4">
                        <CreateProject token={data.csrfToken} />
                    </aside>
                    <p className="rounded-2xl border border-line-subtle bg-surface p-5 text-sm text-ink-muted">
                        {project ? (
                            <>
                                This game project is unavailable. Choose one
                                from your projects or create a new one, or{" "}
                                <AppLink
                                    href="/workspaces/game-projects"
                                    className="text-accent-text hover:underline"
                                >
                                    return to your workspace
                                </AppLink>
                                .
                            </>
                        ) : (
                            "Create your first game project to invite contributors, charge VinDevs Credits, and collaborate."
                        )}
                    </p>
                </div>
            )}
        </WorkspaceFrame>
    );
}
