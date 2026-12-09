/**
 * /documents — the staff docs library.
 *
 * The list is already access-filtered: `listAccessibleDocuments` decides what
 * this account may see, and `canManage` is resolved per document rather than
 * per account, because a staffer can read a document from another department
 * without being able to pin or delete it.
 *
 * `creatorLabel` is a raw account id, not a display name. That is what the
 * page has always shown and this surface is staff-only, but it is an id —
 * do not carry it onto any surface that is not.
 */

export type DocumentCard = {
    id: string;
    title: string;
    summary: string;
    tags: string[];
    audience: string;
    status: string;
    confidentiality: string;
    department: string;
    departmentLabel: string;
    pinned: boolean;
    /** Up to four characters of emoji or glyph, or "" when unset. */
    icon: string;
    creatorLabel: string;
    updatedAtLabel: string;
    canManage: boolean;
};

export type DeletedDocumentRow = {
    id: string;
    title: string;
    departmentLabel: string;
    deletedAtLabel: string;
};

export type DocumentDepartmentOption = { key: string; label: string };

export type DocumentsViewData = {
    canCreate: boolean;
    documents: DocumentCard[];
    deleted: DeletedDocumentRow[];
    counts: {
        total: number;
        draft: number;
        active: number;
        archived: number;
        pinned: number;
    };
    /** Departments that actually have documents, most first. */
    departmentCounts: { key: string; label: string; count: number }[];
    /** Departments this account may file a new document under. */
    availableDepartments: DocumentDepartmentOption[];
};
