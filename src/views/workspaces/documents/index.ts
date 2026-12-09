import { createCsrfToken } from "@/services/AuthService/csrf";
import { listCasesForUser } from "@/services/CaseService";
import { getPremiumState } from "@/services/PremiumService";
import {
    listWorkspaceDocuments,
    type WorkspaceDocumentRecord,
} from "@/services/WorkspaceDocService";
import { listDocsSharedWithUser } from "@/services/WorkspaceDocService/living";
import type { ViewContext, ViewResult } from "../../_types";
import {
    workspaceLogin,
    workspaceShell,
    workspaceSummary,
} from "../_workspace";

export type WorkspaceDocumentCard = Pick<
    WorkspaceDocumentRecord,
    "id" | "title" | "icon" | "summary" | "workspaceId" | "updatedAt"
> & {
    docType?: string | null;
    atmosphere?: string | null;
    pinnedAt?: Date | string | null;
};

const readDocuments = async (user: { id: string; username: string }) => {
    const [workspaces, docsRaw, premium, sharedDocs] = await Promise.all([
        listCasesForUser(user.id),
        listWorkspaceDocuments(user.id).catch(() => []),
        getPremiumState(user.id).catch(() => ({ active: false })),
        listDocsSharedWithUser(user.id).catch(() => []),
    ]);
    const docs = (docsRaw as WorkspaceDocumentCard[]).map((doc) => ({
        id: doc.id,
        title: doc.title,
        icon: doc.icon,
        summary: doc.summary,
        docType: doc.docType,
        atmosphere: doc.atmosphere,
        pinnedAt: doc.pinnedAt,
        workspaceId: doc.workspaceId,
        updatedAt: doc.updatedAt,
    }));
    const groups = new Map<string, WorkspaceDocumentCard[]>();
    for (const doc of docs) {
        const key = doc.docType || "note";
        const group = groups.get(key) ?? [];
        group.push(doc);
        groups.set(key, group);
    }
    const unpinned = docs.filter((doc) => !doc.pinnedAt);

    return {
        workspaces: workspaces.map(workspaceSummary),
        documentCount: docs.length,
        groups: [...groups].map(([key, list]) => ({ key, list })),
        pinned: docs.filter((doc) => doc.pinnedAt),
        drafts: unpinned.filter((doc) => !doc.summary),
        recent: unpinned.slice(0, 8),
        sharedDocs: sharedDocs.map(
            ({ id, title, icon, workspaceId, workspaceTitle, status, updatedAt }) => ({
                id,
                title,
                icon,
                workspaceId,
                workspaceTitle,
                status,
                updatedAt,
            }),
        ),
        homeConfig: {
            premium: Boolean(premium.active),
            viewer: { id: user.id, name: user.username },
            docs: docs.slice(0, 200).map((doc) => ({
                id: doc.id,
                title: doc.title,
                icon: doc.icon ?? null,
                summary: doc.summary ?? null,
                docType: doc.docType ?? null,
                atmosphere: doc.atmosphere ?? null,
                pinned: Boolean(doc.pinnedAt),
                workspaceId: doc.workspaceId ?? null,
                updatedAt: new Date(doc.updatedAt).toISOString(),
            })),
        },
    };
};

export const load = async (
    ctx: ViewContext,
): Promise<
    ViewResult<
        Awaited<ReturnType<typeof readDocuments>> & { csrfToken: string }
    >
> => {
    if (!ctx.session) return workspaceLogin("/workspaces/documents");
    return {
        kind: "view",
        envelope: {
            shell: workspaceShell(
                ctx,
                "Documents - Workspaces",
                "Document Worlds. Brainstorms, plans, wikis, and whiteboards that live next to your projects.",
            ),
            data: {
                ...(await readDocuments(ctx.session.user)),
                csrfToken: createCsrfToken(ctx.session.id),
            },
        },
    };
};
