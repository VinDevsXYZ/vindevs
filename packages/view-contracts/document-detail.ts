/**
 * /documents/:documentId — the staff Document Worlds editor, and the engine's
 * own create flow at /documents/new.
 *
 * ONE PAGE, TWO MODELS. `mode: "new"` boots the engine empty and the first
 * autosave creates the record; `mode: "doc"` carries a stored document. They
 * are a discriminated union rather than one shape with nullable halves,
 * because the create flow has no document to disclose and no permission list
 * to redact.
 *
 * THE DISCLOSURES THE LOADER MAKES, which a template declining to print would
 * still have shipped in the JSON:
 *   - `permissions` is present ONLY for a manage-level viewer. It is the list
 *     of every Discord id that has been granted access to this document, so
 *     an edit-level viewer must not receive it at all.
 *   - `canSuggest`/`canApprove` inside `config.capabilities` ride the comment
 *     and manage tiers; the engine reads them to decide whether to draw the
 *     Living Documents controls.
 *
 * There is deliberately NO separate "settings" sub-model for the staff
 * metadata editor. Every field that form edits — summary, confidentiality,
 * status, audience, tags, cover, template, last reviewed — is already shown to
 * any reader by the About card, the cover or the document body, so carrying
 * them twice would only create two copies that can disagree. `canEdit` and
 * `canManage` decide whether the form is offered.
 *
 * `renderedBody` is ALREADY SANITIZED (html documents through the document
 * sanitizer, plain text escaped with newlines turned into breaks). It is
 * produced once in the loader because the engine's legacy fallback and the SSR
 * article print the same string, and two surfaces sanitizing separately is how
 * they end up disagreeing about what is safe.
 */

export type DocumentPermissionLevel = "view" | "comment" | "edit" | "manage";

export type DocWorldViewer = { id: string; name: string };

export type DocWorldIndexEntry = {
    id: string;
    title: string;
    icon: string | null;
    docType: string | null;
};

export type DocWorldStaffDefaults = {
    department: string;
    departmentLabel: string | null;
    status: string;
    confidentiality: string;
};

export type DocLivingRole = { key: string; label: string; note?: string };
export type DocLivingDecision = {
    id: string;
    title: string;
    detail?: string;
    decidedAt: string;
    decidedBy: { id: string; name: string };
};
export type DocLivingReference = {
    id: string;
    kind: string;
    label: string;
    href?: string;
    targetId?: string;
};
export type DocLivingDependency = {
    id: string;
    rel: string;
    kind: string;
    label: string;
    href?: string;
    targetId?: string;
};
export type DocLivingEnvelope = {
    v: 1;
    status: string | null;
    roles: DocLivingRole[];
    decisions: DocLivingDecision[];
    references: DocLivingReference[];
    dependencies: DocLivingDependency[];
    links: { taskIds: string[] };
    permissions?: { workspace: Record<string, boolean> };
};

/**
 * The payload seeded into `<script data-dw-config>` for /ux/doc-world.js.
 *
 * The two branches deliberately carry DIFFERENT capability keys: the create
 * flow has never sent `canSuggest`/`canApprove`, so the engine reads them as
 * undefined there and draws no Living Documents controls on a document that
 * does not exist yet.
 */
export type DocWorldNewConfig = {
    mode: "staff";
    docId: string;
    isNew: true;
    seedType: string | null;
    endpoint: string;
    createEndpoint: string;
    listEndpoint: string;
    aiEndpoint: string;
    mcpEndpoint: string;
    livingEndpoint: string;
    premium: boolean;
    viewer: DocWorldViewer;
    capabilities: {
        level: "manage";
        canRead: boolean;
        canComment: boolean;
        canEdit: boolean;
        canManage: boolean;
    };
    doc: null;
    staffDefaults: DocWorldStaffDefaults;
    docsIndex: DocWorldIndexEntry[];
};

export type DocWorldDocConfig = {
    mode: "staff";
    docId: string;
    isNew: false;
    endpoint: string;
    createEndpoint: string;
    listEndpoint: string;
    aiEndpoint: string;
    mcpEndpoint: string;
    livingEndpoint: string;
    premium: boolean;
    viewer: DocWorldViewer;
    capabilities: {
        level: DocumentPermissionLevel | null;
        canRead: boolean;
        canComment: boolean;
        canEdit: boolean;
        canManage: boolean;
        canSuggest: boolean;
        canApprove: boolean;
    };
    doc: {
        id: string;
        title: string;
        icon: string | null;
        coverUrl: string | null;
        docType: string | null;
        atmosphere: string | null;
        pinned: boolean;
        /** ISO string. */
        updatedAt: string;
        /** A well-formed v2 block payload, or null for legacy content. */
        world: Record<string, unknown> | null;
        /** Sanitized HTML; null when `world` booted the engine instead. */
        legacyHtml: string | null;
        living: DocLivingEnvelope | null;
    };
    staffDefaults: DocWorldStaffDefaults;
    docsIndex: DocWorldIndexEntry[];
};

/** One granted-access row. MANAGE-ONLY — see the header. */
export type DocumentPermissionRow = {
    userId: string;
    level: DocumentPermissionLevel;
    /** ISO string, or null for no expiry. */
    expiresAt: string | null;
};

export type DocumentNewViewData = {
    mode: "new";
    config: DocWorldNewConfig;
    csrfToken: string;
};

export type DocumentDetailViewData = {
    mode: "doc";
    config: DocWorldDocConfig;
    csrfToken: string;
    documentId: string;
    title: string;
    /** Up to four characters, already trimmed; "" when there is no icon. */
    icon: string;
    summary: string | null;
    coverUrl: string | null;
    atmosphere: string | null;
    /** Already sanitized — see the header. */
    renderedBody: string;
    isDeleted: boolean;
    canEdit: boolean;
    canManage: boolean;
    canComment: boolean;
    pinned: boolean;
    status: string;
    confidentiality: string;
    departmentLabel: string;
    /** The creator's Discord id, falling back to the stored author id. */
    creatorLabel: string;
    /** The viewer's own level; null means no access path matched. */
    accessLevel: DocumentPermissionLevel | null;
    /** ISO strings. */
    updatedAt: string;
    createdAt: string;
    lastReviewedAt: string | null;
    audience: string | null;
    template: string | null;
    tags: string[];
    /** Omitted entirely unless the viewer may manage. */
    permissions?: DocumentPermissionRow[];
};

export type DocumentPageViewData = DocumentNewViewData | DocumentDetailViewData;
