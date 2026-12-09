// View model for /documents/:documentId — the staff Document Worlds editor.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE DISCLOSURE DECISION THAT MATTERS IS `permissions`. The old page built
// the granted-access rows inside a `canManage ? ... : ""` ternary, so an
// edit-level viewer never saw them — but the rows were still computed and
// would have travelled in the JSON. They are omitted from the model entirely
// here instead.
//
// `renderedBody` is sanitized HERE rather than on each surface. The same
// string is both the engine's legacy fallback (config.doc.legacyHtml) and the
// SSR article, and letting two surfaces sanitize the stored content separately
// is how they end up disagreeing about what is safe to print.
//
// /documents/new is the engine-native create flow, not a separate route: it
// boots Document Worlds empty and the first autosave POSTs /api/documents. It
// is a second shape in the model, not a nullable half of the first, because
// there is no document to disclose yet. Note that its `capabilities` carries
// no canSuggest/canApprove — that is the old behaviour, kept, so the engine
// draws no Living Documents controls on a document that does not exist.

import { createCsrfToken } from "@/services/AuthService/csrf";
import {
    getDocumentForUser,
    getDocumentPermissionLevel,
    listAccessibleDocuments,
    normalizeContentFormat,
} from "@/services/DocumentService";
import type { DepartmentDocument } from "@/services/DocumentService";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_DEPARTMENT_KEYS,
} from "@/services/StaffService/definitions";
import { parseLivingJson } from "@/services/WorkspaceDocService/living";
// The doc-type table the workspace product owns. Imported rather than
// re-listed: an invented copy would silently accept or reject seed types.
import { DOC_WORLD_TYPE_MAP } from "@/routes/workspaces/documents/_types";
import { escapeHtml } from "@/utils/html";
import { sanitizeDocumentHtml } from "@/utils/htmlSanitizer";
import type {
    DocumentPageViewData,
    DocumentPermissionRow,
    DocWorldDocConfig,
    DocWorldNewConfig,
} from "@contracts/document-detail";
import type { ViewContext, ViewResult, ViewShell } from "../_types";

const departmentLabelMap = new Map<string, string>(
    STAFF_DEPARTMENT_DEFINITIONS.map((dept) => [dept.key, dept.label]),
);

// blocksJson is opaque in the DB; only a well-formed v2 payload boots the
// engine in world mode, anything else falls back to legacy content.
const parseWorldPayload = (
    raw?: string | null,
): Record<string, unknown> | null => {
    if (!raw || typeof raw !== "string") return null;
    try {
        const parsed = JSON.parse(raw);
        if (
            parsed &&
            typeof parsed === "object" &&
            !Array.isArray(parsed) &&
            (parsed as { v?: unknown }).v === 2 &&
            Array.isArray((parsed as { blocks?: unknown }).blocks)
        ) {
            return parsed as Record<string, unknown>;
        }
    } catch {
        /* legacy content fallback */
    }
    return null;
};

const notFound = (
    ctx: ViewContext,
): Extract<ViewResult<never>, { kind: "error" }> => ({
    kind: "error",
    status: 404,
    code: "document_not_found",
    message:
        "It may have been deleted, or you may not have access to it. Ask the owning department for an invite.",
    // The refusal page carries no staff nav and no staff snapshot, which is
    // what the old page did: it is reachable with any session.
    shell: {
        title: "Document not found - VinDevs Docs",
        navActive: "/documents",
        chrome: "immersive",
        sessionUser: ctx.sessionUser,
    },
});

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<DocumentPageViewData>> => {
    const session = ctx.session;
    if (!session)
        return {
            kind: "redirect",
            location: `/login/start?next=${encodeURIComponent(String(ctx.originalUrl || "/documents"))}`,
        };

    const documentId = String(ctx.params.documentId ?? "").trim();
    if (!documentId) return notFound(ctx);

    if (documentId === "new") {
        const { documents: accessibleDocs, access } =
            await listAccessibleDocuments(session.user.id);
        const canCreate = access.isSuperuser || access.departments.length > 0;
        if (!canCreate) return { kind: "redirect", location: "/documents" };

        const deptParam =
            typeof ctx.query.department === "string" ? ctx.query.department : "";
        const memberDepartments = access.isSuperuser
            ? [...STAFF_DEPARTMENT_KEYS]
            : access.departments.map((entry) => entry.key);
        const department = memberDepartments.includes(
            deptParam as (typeof STAFF_DEPARTMENT_KEYS)[number],
        )
            ? deptParam
            : memberDepartments[0];
        const typeParam =
            typeof ctx.query.type === "string" ? ctx.query.type : "";
        const seedType = DOC_WORLD_TYPE_MAP.has(typeParam) ? typeParam : null;

        const config: DocWorldNewConfig = {
            mode: "staff",
            docId: "",
            isNew: true,
            seedType,
            endpoint: "",
            createEndpoint: "/api/documents",
            listEndpoint: "/api/documents",
            aiEndpoint: "/api/documents/ai",
            mcpEndpoint: "/api/documents/mcp",
            livingEndpoint: "/api/documents/living",
            premium: true,
            viewer: {
                id: session.user.id,
                name: session.user.globalName || session.user.username,
            },
            capabilities: {
                level: "manage",
                canRead: true,
                canComment: true,
                canEdit: true,
                canManage: true,
            },
            doc: null,
            staffDefaults: {
                department,
                departmentLabel: departmentLabelMap.get(department) ?? null,
                status: "Active",
                confidentiality: "Internal",
            },
            docsIndex: accessibleDocs.slice(0, 200).map((doc) => ({
                id: doc.id,
                title: doc.title,
                icon: doc.icon ?? null,
                docType: (doc as { docType?: string | null }).docType ?? null,
            })),
        };

        const shell: ViewShell = {
            title: "New document - VinDevs Docs",
            navActive: "/documents",
            sessionUser: ctx.sessionUser,
            showStaffNav: true,
            staffAccess: access,
            chrome: "immersive",
        };
        return {
            kind: "view",
            envelope: {
                shell,
                data: {
                    mode: "new",
                    config,
                    csrfToken: createCsrfToken(session.id),
                },
            },
        };
    }

    const result = await getDocumentForUser(documentId, session.user.id);
    if (!result) return notFound(ctx);
    const { document, capabilities, access } = result;
    const isDeleted = Boolean(document.deletedAt);
    const canEdit = capabilities.canEdit && !isDeleted;
    const canManage = capabilities.canManage;
    const canComment = capabilities.canComment && !isDeleted;

    const contentFormat = normalizeContentFormat(document.contentFormat);
    const renderedBody =
        contentFormat === "html"
            ? sanitizeDocumentHtml(document.content || "")
            : escapeHtml(document.content || "").split("\n").join("<br>");

    const departmentLabel = document.departmentLabel?.trim()
        ? document.departmentLabel
        : departmentLabelMap.get(document.department) ?? document.department;
    const status = String(document.status ?? "Active");
    const confidentiality = String(document.confidentiality ?? "Internal");
    const creatorLabel =
        document.creator?.discordId ?? document.createdById ?? "Unknown";
    const icon = document.icon?.trim() ? document.icon.slice(0, 4) : "";

    const world = parseWorldPayload(document.blocksJson ?? null);
    // Sibling docs feed the engine's @-mention menu + palette doc jumps.
    const docsIndex = await listAccessibleDocuments(session.user.id)
        .then(({ documents: docs }) =>
            docs
                .filter((doc) => doc.id !== document.id)
                .slice(0, 200)
                .map((doc) => ({
                    id: doc.id,
                    title: doc.title,
                    icon: doc.icon ?? null,
                    docType:
                        (doc as { docType?: string | null }).docType ?? null,
                })),
        )
        .catch(() => []);

    const config: DocWorldDocConfig = {
        mode: "staff",
        docId: document.id,
        isNew: false,
        endpoint: `/api/documents/${encodeURIComponent(document.id)}`,
        createEndpoint: "/api/documents",
        listEndpoint: "/api/documents",
        aiEndpoint: "/api/documents/ai",
        mcpEndpoint: "/api/documents/mcp",
        livingEndpoint: "/api/documents/living",
        premium: true,
        viewer: {
            id: session.user.id,
            name: session.user.globalName || session.user.username,
        },
        capabilities: {
            level: capabilities.level,
            canRead: capabilities.canRead,
            canComment,
            canEdit,
            canManage,
            // Living Documents verbs on the staff ladder: suggest rides the
            // comment tier, approve rides manage.
            canSuggest: canComment,
            canApprove: canManage && !isDeleted,
        },
        doc: {
            id: document.id,
            title: document.title,
            icon: document.icon ?? null,
            coverUrl: document.coverUrl ?? null,
            docType: document.docType ?? null,
            atmosphere: document.atmosphere ?? null,
            pinned: Boolean(document.pinned),
            updatedAt: new Date(document.updatedAt).toISOString(),
            world,
            legacyHtml: world ? null : renderedBody,
            living: parseLivingJson(
                (document as { livingJson?: string | null }).livingJson ?? null,
            ),
        },
        staffDefaults: {
            department: document.department,
            departmentLabel: document.departmentLabel ?? null,
            status,
            confidentiality,
        },
        docsIndex,
    };

    const permissions: DocumentPermissionRow[] = (
        document as DepartmentDocument
    ).permissions.map((entry) => ({
        userId: entry.userId,
        level: getDocumentPermissionLevel(entry),
        expiresAt: entry.expiresAt
            ? new Date(entry.expiresAt).toISOString()
            : null,
    }));

    const shell: ViewShell = {
        title: `${document.title} - VinDevs Docs`,
        navActive: "/documents",
        sessionUser: ctx.sessionUser,
        showStaffNav: true,
        staffAccess: access,
        chrome: "immersive",
    };

    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                mode: "doc",
                config,
                csrfToken: createCsrfToken(session.id),
                documentId: document.id,
                title: document.title,
                icon,
                summary: document.summary ?? null,
                coverUrl: document.coverUrl ?? null,
                atmosphere: document.atmosphere ?? null,
                renderedBody,
                isDeleted,
                canEdit,
                canManage,
                canComment,
                pinned: Boolean(document.pinned),
                status,
                confidentiality,
                departmentLabel,
                creatorLabel,
                accessLevel: capabilities.level,
                updatedAt: new Date(document.updatedAt).toISOString(),
                createdAt: new Date(document.createdAt).toISOString(),
                lastReviewedAt: document.lastReviewedAt
                    ? new Date(document.lastReviewedAt).toISOString()
                    : null,
                audience: document.audience ?? null,
                template: document.template ?? null,
                tags: [...(document.tags ?? [])],
                // Manage-only: this is the list of every account granted
                // access, and an edit-level viewer must not receive it.
                ...(canManage ? { permissions } : {}),
            },
        },
    };
};

export default load;
