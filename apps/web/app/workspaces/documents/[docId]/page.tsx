import { getView } from "../../../../lib/view-api";
import {
    DocStudio,
    type StudioDocBlock,
    type StudioDocEdge,
} from "../_components/doc-studio";

function toPlainText(html: string): string {
    return html
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(?:p|div|li|h[1-4]|blockquote)>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

export const metadata = { title: "Document" };

type DocEditorView = {
    csrfToken: string;
    config: {
        workspaceId?: string | null;
        capabilities: { canEdit: boolean };
        viewer: { id: string; name: string };
        doc: {
            id: string;
            title: string;
            legacyHtml?: string | null;
            world?: {
                view?: string;
                camera?: { x?: number; y?: number; z?: number };
                blocks?: Array<{
                    id: string;
                    type: string;
                    html?: string;
                    meta?: Record<string, unknown>;
                    order?: number;
                    x?: number;
                    y?: number;
                    w?: number;
                }>;
                edges?: Array<{
                    from?: string;
                    to?: string;
                    label?: string;
                }>;
            } | null;
        } | null;
    };
};

const VALID_TYPES = new Set<StudioDocBlock["type"]>([
    "text",
    "heading",
    "sticky",
    "todo",
    "image",
    "embed",
    "model3d",
]);

function mapBlocks(
    doc: NonNullable<DocEditorView["config"]["doc"]>,
): StudioDocBlock[] {
    const rawBlocks = doc.world?.blocks ?? [];
    if (rawBlocks.length) {
        return [...rawBlocks]
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            .map((block, index) => {
                const type: StudioDocBlock["type"] = VALID_TYPES.has(
                    block.type as StudioDocBlock["type"],
                )
                    ? (block.type as StudioDocBlock["type"])
                    : "text";
                return {
                    id: block.id,
                    type,
                    text: toPlainText(block.html ?? ""),
                    meta: (block.meta ?? {}) as StudioDocBlock["meta"],
                    order: block.order ?? index,
                    x: typeof block.x === "number" ? block.x : 80 + (index % 3) * 320,
                    y:
                        typeof block.y === "number"
                            ? block.y
                            : 70 + Math.floor(index / 3) * 240,
                    w: typeof block.w === "number" ? block.w : 320,
                };
            });
    }
    if (doc.legacyHtml) {
        return [
            {
                id: "b_legacy1",
                type: "text",
                text: toPlainText(doc.legacyHtml),
                meta: {},
                order: 0,
                x: 100,
                y: 80,
                w: 440,
            },
        ];
    }
    return [];
}

function mapEdges(doc: NonNullable<DocEditorView["config"]["doc"]>): StudioDocEdge[] {
    return (doc.world?.edges ?? [])
        .filter((e) => typeof e.from === "string" && typeof e.to === "string")
        .map((e) => ({
            from: e.from as string,
            to: e.to as string,
            label: typeof e.label === "string" ? e.label : "",
        }));
}

export default async function WorkspaceDocumentPage({
    params,
}: {
    params: Promise<{ docId: string }>;
}) {
    const { docId } = await params;
    const { data } = await getView<DocEditorView>(
        `/workspaces/documents/${encodeURIComponent(docId)}`,
    );
    const doc = data.config.doc;
    const cam = doc?.world?.camera;

    return (
        <main className="mx-auto grid w-full max-w-[92rem] min-w-0 gap-4 px-4 py-4 sm:px-6">
            <DocStudio
                csrfToken={data.csrfToken}
                initial={{
                    id: doc?.id ?? docId,
                    title: doc?.title ?? "Untitled document",
                    workspaceId: data.config.workspaceId ?? null,
                    viewerName: data.config.viewer?.name || "Member",
                    canEdit: data.config.capabilities?.canEdit ?? true,
                    view: doc?.world?.view === "doc" ? "doc" : "canvas",
                    camera: {
                        x: typeof cam?.x === "number" ? cam.x : 0,
                        y: typeof cam?.y === "number" ? cam.y : 0,
                        z: typeof cam?.z === "number" ? cam.z : 1,
                    },
                    blocks: doc ? mapBlocks(doc) : [],
                    edges: doc ? mapEdges(doc) : [],
                }}
            />
        </main>
    );
}
