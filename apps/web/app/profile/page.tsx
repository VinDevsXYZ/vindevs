import type { ProfileViewData } from "@contracts/profile";
import { FeedAvatar } from "../../components/feed-avatar";
import { SiteHeader } from "../../components/site-header";
import { single, type PageQuery } from "../../lib/query";
import { getView } from "../../lib/view-api";
import { ProfileHub } from "./profile-hub";

export const metadata = { title: "Your profile" };

export default async function ProfilePage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const query = await searchParams;
    const params = new URLSearchParams();
    const google = single(query.google);
    const github = single(query.github);
    if (google) params.set("google", google);
    if (github) params.set("github", github);
    const qs = params.size ? `?${params}` : "";

    const { shell, data } = await getView<ProfileViewData>("/profile", qs);

    return (
        <>
            <SiteHeader
                signedIn
                returnTo="/profile"
                userName={data.identity.displayName}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page">
                <header className="vd-card flex flex-wrap items-center gap-4 p-6">
                    <FeedAvatar
                        name={data.identity.displayName}
                        src={shell.sessionUser?.avatarUrl}
                        size={64}
                    />
                    <div className="grid min-w-0 flex-1 gap-1">
                        <h1 className="break-anywhere">
                            {data.identity.displayName}
                        </h1>
                        <p className="break-anywhere text-sm text-ink-muted">
                            {data.identity.alias}
                            {data.identity.headlineInput
                                ? ` · ${data.identity.headlineInput}`
                                : ""}
                        </p>
                        {data.identity.tags.length > 0 && (
                            <p className="text-xs text-ink-muted">
                                {data.identity.tags.join(" · ")}
                            </p>
                        )}
                    </div>
                </header>

                <ProfileHub data={data} />
            </main>
        </>
    );
}
