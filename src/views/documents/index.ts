// View model for /documents — the staff docs library.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// ACCESS IS RESOLVED PER DOCUMENT, not per account. `listAccessibleDocuments`
// decides what this account may READ, and `resolveDocumentCapabilities` then
// decides, document by document, whether it may pin or delete. A staffer can
// legitimately read another department's document without being able to touch
// it, so `canManage` travels on the card rather than being inferred from the
// reader's departments on the far side.
//
// The admission test deliberately includes `documents.length > 0`: an account
// with no department but an explicit share on a document still belongs in the
// library. Reducing this to "is staff" would lock those people out.

import {
    listAccessibleDocuments,
    listDeletedDocumentsForUser,
    resolveDocumentCapabilities,
    type DepartmentDocument,
} from "@/services/DocumentService";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    type StaffDepartmentKey,
} from "@/services/StaffService/definitions";
import type { StaffDepartmentSummary } from "@/services/StaffService/permissions";
import type { DocumentCard, DocumentsViewData } from "@contracts/documents";
import type { ViewContext, ViewResult } from "../_types";

// Same formatting the page has always used. It lives here rather than being
// imported from the route's _shared.ts, because a view must not depend on the
// surface it feeds.
const formatDocDate = (value?: Date | string | null) => {
    if (!value) return "Unknown";
    const date = typeof value === "string" ? new Date(value) : value;
    return Number.isNaN(date.getTime())
        ? "Unknown"
        : date.toLocaleString("en-US", { hour12: true });
};

const departmentLabels = new Map<string, string>(
    STAFF_DEPARTMENT_DEFINITIONS.map((entry) => [entry.key, entry.label]),
);

const departmentLabelOf = (doc: DepartmentDocument) =>
    doc.departmentLabel?.trim()
        ? doc.departmentLabel
        : (departmentLabels.get(doc.department) ?? doc.department);

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<DocumentsViewData>> => {
    if (!ctx.session)
        return { kind: "redirect", location: "/login/start?next=/documents" };

    const userId = ctx.session.user.id;
    const { documents, access } = await listAccessibleDocuments(userId);

    const admitted =
        access.isSuperuser ||
        access.departments.length > 0 ||
        documents.length > 0;
    if (!admitted)
        return {
            kind: "error",
            status: 403,
            code: "documents_forbidden",
            message: "Only staffed accounts can access the docs workspace.",
            shell: {
                title: "VinDevs Docs",
                navActive: "/documents",
                sessionUser: ctx.sessionUser,
                showStaffNav: false,
            },
        };

    const { documents: deletedDocuments } =
        await listDeletedDocumentsForUser(userId);
    const canCreate = access.isSuperuser || access.departments.length > 0;

    const cards: DocumentCard[] = documents.map((doc) => ({
        id: doc.id,
        title: doc.title,
        summary: doc.summary?.trim() || "",
        tags: doc.tags ?? [],
        audience: doc.audience ?? "",
        status: String(doc.status ?? "Active"),
        confidentiality: String(doc.confidentiality ?? "Internal"),
        department: doc.department,
        departmentLabel: departmentLabelOf(doc),
        pinned: Boolean(doc.pinned),
        icon: doc.icon?.trim() ? doc.icon.slice(0, 4) : "",
        creatorLabel: doc.creator?.discordId ?? doc.createdById ?? "Unknown",
        updatedAtLabel: formatDocDate(doc.updatedAt),
        canManage:
            resolveDocumentCapabilities(doc, access, userId).canManage ?? false,
    }));

    const counts = { total: cards.length, draft: 0, active: 0, archived: 0, pinned: 0 };
    const departmentTotals = new Map<string, number>();
    for (const card of cards) {
        const key = card.status.toLowerCase();
        if (key === "draft") counts.draft += 1;
        else if (key === "active") counts.active += 1;
        else if (key === "archived") counts.archived += 1;
        if (card.pinned) counts.pinned += 1;
        departmentTotals.set(
            card.department,
            (departmentTotals.get(card.department) ?? 0) + 1,
        );
    }

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "VinDevs Docs",
                navActive: "/documents",
                sessionUser: ctx.sessionUser,
                showStaffNav: true,
                staffAccess: access,
                chrome: "immersive",
            },
            data: {
                canCreate,
                documents: cards,
                deleted: deletedDocuments.map((doc) => ({
                    id: doc.id,
                    title: doc.title,
                    departmentLabel: departmentLabelOf(doc),
                    deletedAtLabel: formatDocDate(doc.deletedAt),
                })),
                counts,
                departmentCounts: [...departmentTotals.entries()]
                    .sort((a, b) => b[1] - a[1])
                    .map(([key, count]) => ({
                        key,
                        label:
                            departmentLabels.get(key as StaffDepartmentKey) ??
                            key,
                        count,
                    })),
                availableDepartments: (access.isSuperuser
                    ? [...STAFF_DEPARTMENT_DEFINITIONS]
                    : STAFF_DEPARTMENT_DEFINITIONS.filter((dept) =>
                          access.departments.some(
                              (entry: StaffDepartmentSummary) =>
                                  entry.key === dept.key,
                          ),
                      )
                ).map((dept) => ({ key: dept.key, label: dept.label })),
            },
        },
    };
};

export default load;
