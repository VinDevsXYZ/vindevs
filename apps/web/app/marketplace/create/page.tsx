import type { Metadata } from "next";
import { PageHeading } from "../../../components/page-structure";
import { SiteHeader } from "../../../components/site-header";
import { single, type PageQuery } from "../../../lib/query";
import { getView } from "../../../lib/view-api";
import {
    MarketplaceCreateStudio,
    type MarketplaceCreateData,
} from "./create-studio";

export const metadata: Metadata = {
    title: "Post a listing",
    description:
        "Hire game developers across Steam, Epic Games, Roblox, and indie platforms or offer your services on VinDevs.",
};

export default async function MarketplaceCreatePage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const query = await searchParams;
    const intent = single(query.intent).trim();
    const qs = intent ? `?intent=${encodeURIComponent(intent)}` : "";
    const { data, shell } = await getView<MarketplaceCreateData>(
        "/marketplace/create",
        qs,
    );

    return (
        <>
            <SiteHeader
                returnTo="/marketplace/create"
                signedIn={Boolean(shell.sessionUser)}
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-shell-width vd-page grid gap-6">
                <PageHeading
                    title="Post a listing"
                    description="Reach vetted game developers, studios, and creators across the VinDevs network."
                    illustration="assets"
                />
                <MarketplaceCreateStudio data={data} />
            </main>
        </>
    );
}
