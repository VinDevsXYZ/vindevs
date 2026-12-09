import { Suspense, type ReactNode } from "react";
import { WorkspaceNavigation, WorkspaceNavigationBar } from "./_components/navigation";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
    return (
        <>
            <Suspense fallback={<WorkspaceNavigationBar path="" />}>
                <WorkspaceNavigation />
            </Suspense>
            {children}
        </>
    );
}
