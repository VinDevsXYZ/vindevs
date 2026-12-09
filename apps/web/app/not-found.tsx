import { AppLink } from "../components/app-link";
import { PageHeading } from "../components/page-structure";
import { SiteHeader } from "../components/site-header";

export default function NotFound() {
    return (
        <>
            <SiteHeader returnTo="/" signedIn={false} />
            <main className="vd-shell-width vd-page">
                <PageHeading
                    title="Page not found"
                    description="This address does not match an active page on VinDevs. Your account and saved work are unaffected."
                    actions={
                        <>
                            <AppLink
                                href="/"
                                className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                            >
                                Go to developer feed
                            </AppLink>
                            <AppLink href="/workspaces" className="vd-quiet-button">
                                Open workspace
                            </AppLink>
                        </>
                    }
                />
            </main>
        </>
    );
}
