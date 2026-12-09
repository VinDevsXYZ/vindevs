import { AppLink } from "../../../components/app-link";
import { PageHeading } from "../../../components/page-structure";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";

type ApplicationsView = {
    applications: {
        id: string;
        guildId: string;
        status: string;
        role?: string | null;
        updatedAt: string;
    }[];
    guildNames: Record<string, string>;
    activeCount: number;
    decidedCount: number;
};

export const metadata = { title: "Applications" };

export default async function ProfileApplicationsPage() {
    const { shell, data } = await getView<ApplicationsView>(
        "/profile/applications",
    );

    return (
        <>
            <SiteHeader
                signedIn
                returnTo="/profile/applications"
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <PageHeading
                    title="Applications"
                    description="Track your submitted staff and community applications."
                    actions={
                        <AppLink href="/profile" className="vd-quiet-button">
                            Back to profile
                        </AppLink>
                    }
                />

                <dl className="grid grid-cols-2 gap-3 sm:max-w-md">
                    <div className="vd-card grid gap-1 p-4">
                        <dt className="text-xs text-ink-muted">In review</dt>
                        <dd className="text-xl font-semibold tabular-nums">
                            {data.activeCount}
                        </dd>
                    </div>
                    <div className="vd-card grid gap-1 p-4">
                        <dt className="text-xs text-ink-muted">Decided</dt>
                        <dd className="text-xl font-semibold tabular-nums">
                            {data.decidedCount}
                        </dd>
                    </div>
                </dl>

                {data.applications.length ? (
                    <ul className="vd-card divide-y divide-line-subtle px-4">
                        {data.applications.map((app) => (
                            <li
                                key={app.id}
                                className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                            >
                                <div className="grid gap-0.5">
                                    <strong className="break-anywhere">
                                        {data.guildNames[app.guildId] ??
                                            app.guildId}
                                    </strong>
                                    {app.role && (
                                        <span className="text-xs text-ink-muted">
                                            {app.role}
                                        </span>
                                    )}
                                </div>
                                <span className="rounded-sm border border-line-subtle bg-canvas-subtle px-2.5 py-1 text-xs font-medium">
                                    {app.status}
                                </span>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <div className="vd-card p-4 text-sm text-ink-muted">
                        No applications submitted yet.
                    </div>
                )}
            </main>
        </>
    );
}
