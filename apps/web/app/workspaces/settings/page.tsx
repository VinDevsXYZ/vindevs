import { getView } from "../../../lib/view-api";
import { WorkspaceFrame } from "../_components/frame";

const path = "/workspaces/settings";
const rows = [
    {
        title: "Appearance and AI",
        text: "Change the colors or pick which AI provider your workspace uses.",
        label: "Open workspace preferences",
        href: "/profile/settings",
    },
    {
        title: "Notifications",
        text: "Choose which messages and alerts you get about projects and payments.",
        label: "Manage notifications",
        href: "/profile/settings",
    },
    {
        title: "Account and profile",
        text: "View your public profile, verification, and Premium status.",
        label: "Open your profile",
        href: "/profile",
    },
    {
        title: "How long things are kept",
        text: "Marketplace posts expire after seven days. Workspaces are flagged after 14 days without activity.",
        label: "Read the policies",
        href: "/legal/terms",
    },
];

export const metadata = { title: "Workspace settings" };

export default async function SettingsPage() {
    await getView(path);
    return (
        <WorkspaceFrame
            title="Workspace settings"
            intro="Choose how your workspace looks and what updates you get."
        >
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                {rows.map(({ title, text, label, href }) => (
                    <li
                        key={title}
                        className="grid items-center gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto]"
                    >
                        <div className="grid gap-1">
                            <h2 className="!text-lg">{title}</h2>
                            <p className="text-sm text-ink-muted">{text}</p>
                        </div>
                        <a
                            href={href}
                            className="legal-link inline-flex min-h-(--vd-target) w-fit items-center border border-control-line px-3 text-sm"
                        >
                            {label}
                        </a>
                    </li>
                ))}
            </ul>
        </WorkspaceFrame>
    );
}
