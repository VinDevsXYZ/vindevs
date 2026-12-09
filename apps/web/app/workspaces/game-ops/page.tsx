import type { GameOperationsView } from "@contracts/game-projects";
import { getView } from "../../../lib/view-api";
import { WorkspaceFrame } from "../_components/frame";
import { GameOperations } from "./game-operations";

export const metadata = { title: "Game operations" };

export default async function GameOperationsPage({
    searchParams,
}: {
    searchParams: Promise<{ project?: string; snapshot?: string }>;
}) {
    const { project, snapshot } = await searchParams;
    const query = new URLSearchParams();
    if (typeof project === "string") query.set("project", project);
    if (typeof snapshot === "string") query.set("snapshot", snapshot);
    const { data } = await getView<GameOperationsView>("/workspaces/game-ops", query.size ? `?${query}` : "");
    return (
        <WorkspaceFrame
            title="Game operations"
            intro="Track live telemetry, organize plans and MCP knowledge sources for Steam, Epic Games, and Roblox titles, or book a paid VinDevs performance consultation."
        >
            <GameOperations key={data.initialSnapshot?.id ?? data.selectedId} {...data} />
        </WorkspaceFrame>
    );
}
