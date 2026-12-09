import { AppLink } from "../../../components/app-link";
import { PageHeading } from "../../../components/page-structure";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";
import type { ProfileViewData } from "@contracts/profile";
import { PortfolioBuilder } from "./builder";

export const metadata = {
    title: "Build your portfolio",
    description:
        "Configure your game developer portfolio visually with crafts, engines, 3D models, and showcase videos.",
};

export default async function CreatePortfolioPage() {
    const { shell, data } = await getView<ProfileViewData>("/profile");

    return (
        <>
            <SiteHeader
                signedIn
                returnTo="/portfolios/create"
                userName={data.identity.displayName}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <PageHeading
                    title="Build your portfolio"
                    description="Pick your crafts, drop in a YouTube or X showcase video, and preview your card live."
                    illustration="portfolios"
                    actions={
                        <AppLink href="/portfolios" className="vd-quiet-button">
                            Back to portfolios
                        </AppLink>
                    }
                />
                <PortfolioBuilder
                    defaultTitle={
                        data.identity.displayName
                            ? `${data.identity.displayName}`
                            : "My Portfolio"
                    }
                />
            </main>
        </>
    );
}
