import { AppLink } from "../../../components/app-link";
import { PageHeading } from "../../../components/page-structure";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";

type SettingsView = {
    superuser: boolean;
    experimentalEnabled: boolean;
    onboardingIntent: string | null;
    familyEnabled: boolean;
    inventoryPurchases: {
        id: string;
        createdAt: string;
        listing?: { id: string; title?: string | null } | null;
    }[];
};

export const metadata = { title: "Account settings" };

export default async function ProfileSettingsPage() {
    const { shell, data } = await getView<SettingsView>("/profile/settings");

    return (
        <>
            <SiteHeader
                signedIn
                returnTo="/profile/settings"
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <PageHeading
                    title="Account settings"
                    description="Manage feature preferences and inspect licensed asset downloads."
                    actions={
                        <AppLink href="/profile" className="vd-quiet-button">
                            Back to profile
                        </AppLink>
                    }
                />

                <section className="vd-card grid gap-3 p-4">
                    <h2 className="!text-lg">Preferences</h2>
                    <dl className="grid gap-3 text-sm sm:grid-cols-2">
                        <div>
                            <dt className="text-ink-muted">
                                Experimental features
                            </dt>
                            <dd className="font-medium">
                                {data.experimentalEnabled
                                    ? "Enabled"
                                    : "Disabled"}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-ink-muted">Onboarding focus</dt>
                            <dd className="font-medium">
                                {data.onboardingIntent || "Not set"}
                            </dd>
                        </div>
                    </dl>
                </section>

                <section className="grid gap-3">
                    <h2>Owned asset licenses</h2>
                    {data.inventoryPurchases.length ? (
                        <ul className="vd-card divide-y divide-line-subtle px-4">
                            {data.inventoryPurchases.map((item) => (
                                <li
                                    key={item.id}
                                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                                >
                                    <span className="break-anywhere font-medium">
                                        {item.listing?.title || "Asset license"}
                                    </span>
                                    {item.listing?.id && (
                                        <AppLink
                                            href={`/marketplace/assets/${encodeURIComponent(item.listing.id)}`}
                                            className="vd-quiet-button"
                                        >
                                            Open asset
                                        </AppLink>
                                    )}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="vd-card p-4 text-sm text-ink-muted">
                            Licensed marketplace assets you acquire appear here.
                        </p>
                    )}
                </section>
            </main>
        </>
    );
}
