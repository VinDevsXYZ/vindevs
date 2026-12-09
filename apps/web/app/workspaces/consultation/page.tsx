import type { Metadata } from "next";
import type { GameProjectView } from "@contracts/game-projects";
import { getView } from "../../../lib/view-api";
import { WorkspaceFrame } from "../_components/frame";
import { ConsultationForm } from "./consultation-form";

export const metadata: Metadata = {
    title: "Book VinDevs Consultation",
    description:
        "Book directly with VinDevs for LiveOps, SecOps, monetization, or studio architecture advisory.",
};

export default async function WorkspaceConsultationPage() {
    const { data } = await getView<GameProjectView>("/workspaces/game-projects");

    return (
        <WorkspaceFrame
            title="Book VinDevs Consultation"
            intro="Book directly with the VinDevs team. Choose your focus area, explain what you need, and we will join your game project automatically."
        >
            <ConsultationForm
                projects={data.projects}
                csrfToken={data.csrfToken}
            />
        </WorkspaceFrame>
    );
}
