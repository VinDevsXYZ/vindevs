import type { Metadata } from "next";
import type { DealCaseViewData } from "@contracts/workspaces";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";
import { DealRoom } from "./deal-room";

type Props = { params: Promise<{ caseId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { caseId } = await params;
    const { data } = await getView<DealCaseViewData>(
        `/cases/${encodeURIComponent(caseId)}`,
    );
    return {
        title: data.title || "Protected Deal Room",
    };
}

export default async function DealCasePage({ params }: Props) {
    const { caseId } = await params;
    const path = `/cases/${encodeURIComponent(caseId)}`;
    const { data, shell } = await getView<DealCaseViewData>(path);

    return (
        <>
            <SiteHeader
                returnTo={path}
                signedIn={Boolean(shell.sessionUser)}
                userName={shell.sessionUser?.username}
                avatarUrl={shell.sessionUser?.avatarUrl}
            />
            <main className="vd-workbench">
                <DealRoom data={data} />
            </main>
        </>
    );
}
