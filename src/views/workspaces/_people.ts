import type { WorkspaceCase } from "./_workspace";

type WorkspacePerson = {
    username: string;
    avatarUrl: string | null;
    projects: number;
    role: "Developer" | "Client";
};

export const workspacePeople = (workspaces: WorkspaceCase[]) => {
    const people = new Map<string, WorkspacePerson>();
    for (const workspace of workspaces) {
        for (const [user, role] of [
            [workspace.developer, "Developer"],
            [workspace.client, "Client"],
        ] as const) {
            if (!user?.username) continue;
            const existing = people.get(user.username);
            if (existing) existing.projects += 1;
            else
                people.set(user.username, {
                    username: user.username,
                    avatarUrl: user.avatarUrl,
                    projects: 1,
                    role,
                });
        }
    }
    return [...people.values()].sort((a, b) => b.projects - a.projects);
};
