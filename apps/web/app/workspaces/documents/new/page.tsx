import { getView } from "../../../../lib/view-api";
import { single, type PageQuery } from "../../../../lib/query";
import { DocStudio } from "../_components/doc-studio";

export const metadata = { title: "New document" };

type DocEditorView = {
    csrfToken: string;
    config: {
        workspaceId?: string | null;
        capabilities: { canEdit: boolean };
        viewer: { id: string; name: string };
    };
};

export default async function NewWorkspaceDocumentPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const query = await searchParams;
    const workspaceId = single(query.w).trim();
    const qs = workspaceId ? `?w=${encodeURIComponent(workspaceId)}` : "";
    const { data } = await getView<DocEditorView>("/workspaces/documents/new", qs);

    return (
        <main className="mx-auto grid w-full max-w-[92rem] min-w-0 gap-4 px-4 py-4 sm:px-6">
            <DocStudio
                csrfToken={data.csrfToken}
                initial={{
                    id: "",
                    title: "",
                    workspaceId: data.config.workspaceId ?? (workspaceId || null),
                    viewerName: data.config.viewer?.name || "Member",
                    canEdit: true,
                    view: "canvas",
                    camera: { x: 0, y: 0, z: 1 },
                    blocks: [],
                    edges: [],
                }}
            />
        </main>
    );
}
