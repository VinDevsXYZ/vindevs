import type { Metadata } from "next";
import type { SkillsDirectoryData } from "@contracts/skills";
import type { SkillsGuildViewData } from "@contracts/skills-guild";
import { AppLink } from "../../../components/app-link";
import { PageHeading } from "../../../components/page-structure";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";
import { SkillsHub } from "../_components/skills-hub";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
    title: "Verified Skill Roles",
    description:
        "Show verified game development specialties across every VinDevs community.",
};

export default async function SkillsGuildPage({
    params,
}: {
    params: Promise<{ guildId: string }>;
}) {
    const { guildId } = await params;
    const currentPath = `/skills/${encodeURIComponent(guildId)}`;
    const [directoryView, guildView] = await Promise.all([
        getView<SkillsDirectoryData>("/skills"),
        getView<SkillsGuildViewData>(currentPath, "", true),
    ]);

    const activeServer = directoryView.data.servers.find(
        (server) =>
            server.href.toLowerCase() === currentPath.toLowerCase() ||
            server.href.toLowerCase().endsWith(`/${guildView.data.guildId.toLowerCase()}`),
    );

    return (
        <>
            <SiteHeader
                returnTo={currentPath}
                signedIn={Boolean(guildView.shell.sessionUser)}
                userName={guildView.shell.sessionUser?.username}
                avatarUrl={guildView.shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page grid gap-8">
                <PageHeading
                    title="Verified Skill Roles"
                    description={
                        activeServer
                            ? `Apply for verified crafts through ${activeServer.name}. Approved skill roles sync across the entire VinDevs network.`
                            : "Apply for verified game development crafts. Approved skill roles sync across the entire VinDevs network."
                    }
                    actions={
                        <AppLink
                            href="/portfolios"
                            className="vd-quiet-button rounded-full"
                        >
                            Browse portfolios
                        </AppLink>
                    }
                    illustration="portfolios"
                />

                <SkillsHub
                    data={guildView.data}
                    servers={directoryView.data.servers}
                    currentPath={currentPath}
                    activeServerName={activeServer?.name}
                />
            </main>
        </>
    );
}
