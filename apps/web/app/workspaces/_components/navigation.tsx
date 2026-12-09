"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { AppLink } from "../../../components/app-link";
import { SiteHeader } from "../../../components/site-header";
import { SectionTabs } from "../../../components/page-structure";

const links = [
    { href: "/workspaces", label: "Overview" },
    { href: "/workspaces/game-projects", label: "Game projects" },
    { href: "/workspaces/game-ops", label: "Game Ops" },
    { href: "/workspaces/projects", label: "Deals" },
    { href: "/workspaces/tasks", label: "Tasks" },
    { href: "/workspaces/documents", label: "Documents" },
    { href: "/workspaces/messages", label: "Messages" },
];
const moreLinks = [
    { href: "/workspaces/members", label: "Project members" },
    { href: "/workspaces/developers", label: "Developers" },
    { href: "/workspaces/teams", label: "Teams" },
    { href: "/workspaces/knowledge", label: "Knowledge map" },
    { href: "/workspaces/settings", label: "Settings" },
];

export function WorkspaceNavigation() {
    const path = usePathname();
    const project = useSearchParams().get("w");
    return <WorkspaceNavigationBar path={path} project={project} />;
}

export function WorkspaceNavigationBar({
    path,
    project,
}: {
    path: string;
    project?: string | null;
}) {
    const query = project ? `?w=${encodeURIComponent(project)}` : "";
    return (
        <>
            <SiteHeader returnTo={path || "/workspaces"} signedIn />
            <div
                data-workspace-navigation
                className="vd-shell-width grid gap-1 pt-3"
            >
                <SectionTabs
                    label="Workspace sections"
                    current={path}
                    links={links.map(({ href, label }) => ({
                        href:
                            href +
                            ([
                                "/workspaces/projects",
                                "/workspaces/game-ops",
                                "/workspaces/game-projects",
                            ].includes(href)
                                ? ""
                                : query),
                        value: href,
                        label,
                    }))}
                />
                <details
                    open={moreLinks.some(({ href }) => href === path)}
                    className="w-fit"
                >
                    <summary className="legal-contents-summary flex min-h-(--vd-target) w-fit cursor-pointer items-center gap-3 px-3 text-sm text-ink-muted">
                        More workspace tools
                    </summary>
                    <nav
                        aria-label="More workspace tools"
                        className="flex flex-wrap gap-1"
                    >
                        {moreLinks.map(({ href, label }) => (
                            <AppLink
                                key={href}
                                href={
                                    href +
                                    (href === "/workspaces/members"
                                        ? query
                                        : "")
                                }
                                aria-current={
                                    href === path ? "page" : undefined
                                }
                                className="legal-link inline-flex min-h-(--vd-target) items-center px-3 text-sm"
                            >
                                {label}
                            </AppLink>
                        ))}
                    </nav>
                </details>
            </div>
        </>
    );
}
