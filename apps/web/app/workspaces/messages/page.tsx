import type { WorkspaceMessages } from "@contracts/workspaces";
import { queryString, type PageQuery } from "../../../lib/query";
import { getView } from "../../../lib/view-api";
import { WorkspaceFrame } from "../_components/frame";
import { Conversations } from "./conversations";

const path = "/workspaces/messages";
export const metadata = { title: "Workspace messages" };

export default async function MessagesPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const params = queryString(await searchParams, ["w"]);
    const { data } = await getView<WorkspaceMessages>(
        path,
        params.size ? `?${params}` : "",
    );
    return (
        <WorkspaceFrame
            immersive
            title="Messages"
            intro="Talk to the people you work with. Each project has its own chat."
        >
            <Conversations initial={data} initialProject={params.get("w")} />
        </WorkspaceFrame>
    );
}
