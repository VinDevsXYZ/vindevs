import { Prisma } from "@/utils/prisma";

/**
 * Focus workspace documents: shared notes, plans, and design briefs that live
 * inside a middleman deal room (MiddlemanWorkspaceDoc model).
 */

export const WORKSPACE_DOC_KINDS = ["note", "plan", "design", "spec"] as const;
export type WorkspaceDocKind = (typeof WORKSPACE_DOC_KINDS)[number];

export const WORKSPACE_DOC_KIND_LABELS: Record<WorkspaceDocKind, string> = {
    note: "Note",
    plan: "Plan",
    design: "Design",
    spec: "Spec",
};

export const normalizeWorkspaceDocKind = (value: unknown): WorkspaceDocKind => {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    return WORKSPACE_DOC_KINDS.includes(normalized as WorkspaceDocKind)
        ? (normalized as WorkspaceDocKind)
        : "note";
};

export type WorkspaceDocRecord = NonNullable<
    Awaited<ReturnType<typeof Prisma.middlemanWorkspaceDoc.findFirst>>
>;

export const serializeWorkspaceDoc = (doc: WorkspaceDocRecord) => ({
    id: doc.id,
    caseId: doc.caseId,
    title: doc.title,
    body: doc.body ?? "",
    kind: normalizeWorkspaceDocKind(doc.kind),
    updatedBy: doc.updatedBy,
    createdAt: new Date(doc.createdAt).toISOString(),
    updatedAt: new Date(doc.updatedAt).toISOString(),
});

export type SerializedWorkspaceDoc = ReturnType<typeof serializeWorkspaceDoc>;

export const listWorkspaceDocs = async (caseId: string) => {
    const docs = await Prisma.middlemanWorkspaceDoc.findMany({ where: { caseId } });
    return docs.sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
};
