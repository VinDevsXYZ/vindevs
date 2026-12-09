import type { Metadata } from "next";
import type { SkillsDirectoryData } from "@contracts/skills";
import type { SkillsGuildViewData } from "@contracts/skills-guild";
import { AppLink } from "../../components/app-link";
import { PageHeading } from "../../components/page-structure";
import { SiteHeader } from "../../components/site-header";
import { getView } from "../../lib/view-api";
import { SkillsHub } from "./_components/skills-hub";

export const dynamic = "force-dynamic";

const path = "/skills";

export const metadata: Metadata = {
    title: "Verified Skill Roles",
    description:
        "Show verified game development specialties across every VinDevs community.",
};

export default async function SkillsDirectoryPage() {
    const { data: directory, shell } = await getView<SkillsDirectoryData>(path);
    const { servers } = directory;
    const defaultServer =
        servers.find((server) => server.isMainServer) ?? servers[0] ?? null;

    let guildData: SkillsGuildViewData | null = null;
    if (defaultServer?.href) {
        try {
            const guildView = await getView<SkillsGuildViewData>(defaultServer.href);
            guildData = guildView.data;
        } catch {
            guildData = null;
        }
    }

    return (
        <>
            <SiteHeader
                returnTo={path}
                signedIn={Boolean(shell.sessionUser)}
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page grid gap-8">
                <PageHeading
                    title="Verified Skill Roles"
                    description="Get reviewed once by a participating community. Your verified craft badge carries everywhere you work across Steam, Epic Games, Roblox, and indie engines."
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

                {guildData ? (
                    <SkillsHub
                        data={guildData}
                        servers={servers}
                        currentPath={path}
                        activeServerName={defaultServer?.name}
                    />
                ) : (
                    <div className="vd-card grid gap-2 rounded-2xl p-6">
                        <h2 className="text-base font-semibold text-ink">
                            No servers are accepting skill applications right now
                        </h2>
                        <p className="text-sm text-ink-muted">
                            Check back soon or explore{" "}
                            <AppLink
                                href="/portfolios"
                                className="text-accent-text hover:underline"
                            >
                                creator portfolios
                            </AppLink>{" "}
                            in the meantime.
                        </p>
                    </div>
                )}
            </main>
        </>
    );
}
