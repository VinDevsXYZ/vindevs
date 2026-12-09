import { createCsrfToken } from "@/services/AuthService/csrf";
import { getPremiumState } from "@/services/PremiumService";
import {
    DOC_TYPE_KEYS,
    listWorkspaceDocuments,
    type WorkspaceDocumentRecord,
} from "@/services/WorkspaceDocService";
import { resolveWorkspaceDocAccess } from "@/services/WorkspaceDocService/living";
import type { ViewContext, ViewResult } from "../../_types";

type DocRecord = WorkspaceDocumentRecord & {
    docType?: string | null;
    atmosphere?: string | null;
    blocksJson?: string | null;
    pinnedAt?: Date | string | null;
};

const parseWorld = (raw: string | null | undefined) => {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
        return null;
    }
};

const readDocument = async (ctx: ViewContext) => {
    const session = ctx.session;
    const docId = ctx.params.docId ?? "";
    if (!session) {
        return {
            kind: "redirect",
            location: `/login/start?redirect=${encodeURIComponent(`/workspaces/documents/${docId}`)}`,
        } as const;
    }
    const isNew = docId === "new";
    const access = isNew
        ? null
        : await resolveWorkspaceDocAccess(docId, session.user.id);
    if (!isNew && (!access || !access.caps.canRead)) {
        return { kind: "redirect", location: "/workspaces/documents" } as const;
    }
    const doc = access ? (access.doc as DocRecord) : null;
    const caps = access
        ? access.caps
        : {
              // New docs belong to the creator.
              isOwner: true,
              canRead: true,
              canComment: true,
              canSuggest: true,
              canEdit: true,
              canApprove: true,
              canArchive: true,
          };

    const [allDocs, premium] = await Promise.all([
        listWorkspaceDocuments(session.user.id).catch(() => []),
        getPremiumState(session.user.id).catch(() => ({ active: false })),
    ]);

    const typeParam = typeof ctx.query.type === "string" ? ctx.query.type : "";
    const seedType = DOC_TYPE_KEYS.includes(typeParam) ? typeParam : null;
    const workspaceParam =
        typeof ctx.query.w === "string" && ctx.query.w ? ctx.query.w : null;
    const seedText =
        typeof ctx.query.qn === "string" ? ctx.query.qn.slice(0, 240) : null;

    const world = doc ? parseWorld(doc.blocksJson) : null;
    const config = {
        mode: "workspace" as const,
        docId: doc ? doc.id : "",
        isNew,
        seedType,
        seedText,
        workspaceId: doc ? (doc.workspaceId ?? null) : workspaceParam,
        endpoint: "/api/workspaces/documents",
        aiEndpoint: "/api/workspaces/documents/ai",
        mcpEndpoint: "/api/workspaces/documents/mcp",
        listEndpoint: "/api/workspaces/documents",
        // Living Documents surfaces. suggestEndpoint doubles as the feature
        // flag: absent -> the engine renders no suggestion UI at all.
        livingEndpoint: "/api/workspaces/documents/living",
        suggestEndpoint: "/api/workspaces/documents/suggestions",
        caseTasksEndpoint: "/api/workspaces/tasks",
        capabilities: {
            canRead: caps.canRead,
            canComment: caps.canComment,
            canSuggest: caps.canSuggest,
            canEdit: caps.canEdit,
            canApprove: caps.canApprove,
            canManage: caps.isOwner,
        },
        premium: Boolean(premium.active),
        viewer: { id: session.user.id, name: session.user.username },
        doc: doc
            ? {
                  id: doc.id,
                  title: doc.title,
                  icon: doc.icon ?? null,
                  coverUrl: doc.coverUrl ?? null,
                  docType: doc.docType ?? null,
                  atmosphere: doc.atmosphere ?? null,
                  pinned: Boolean(doc.pinnedAt),
                  updatedAt: new Date(doc.updatedAt).toISOString(),
                  world,
                  legacyHtml: world ? null : doc.content || null,
                  living: access?.living ?? null,
              }
            : null,
        docsIndex: (allDocs as DocRecord[])
            .filter((d) => !doc || d.id !== doc.id)
            .slice(0, 200)
            .map((d) => ({
                id: d.id,
                title: d.title,
                icon: d.icon ?? null,
                docType: d.docType ?? null,
            })),
    };

    return {
        kind: "view",
        envelope: {
            shell: {
                title: doc
                    ? `${doc.title} - Documents`
                    : "New document - Documents",
                description: "Write, plan, and think inside a document world.",
                navActive: "/profile",
                bodyClassName: "workspaces-page dw-page",
                chrome: "immersive",
                sessionUser: ctx.sessionUser,
            },
            data: {
                config,
                content: doc?.content,
                csrfToken: createCsrfToken(session.id),
            },
        },
    } as const;
};

type EditorViewData = Extract<
    Awaited<ReturnType<typeof readDocument>>,
    { kind: "view" }
>["envelope"]["data"];
export const load = (ctx: ViewContext): Promise<ViewResult<EditorViewData>> =>
    readDocument(ctx);
