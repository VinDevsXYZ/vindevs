import { Prisma as prisma } from "@/utils/prisma";
import {
    DocumentConfidentiality,
    DocumentStatus,
} from "@/../generated/prisma";
import type { Prisma as PrismaTypes } from "@/../generated/prisma";
import {
    hasDepartment,
    hasDepartmentRank,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { STAFF_DEPARTMENT_KEYS, type StaffDepartmentKey } from "@/services/StaffService/definitions";
import { sanitizeDocumentHtml, stripToPlainText } from "@/utils/htmlSanitizer";
import { DOC_TYPE_KEYS, ATMOSPHERE_KEYS } from "@/services/WorkspaceDocService";
import {
    isLivingEnvelopeEmpty,
    normalizeLivingPayload,
    parseLivingJson,
    type LivingActor,
} from "@/services/WorkspaceDocService/living";

type StaffSnapshot = Awaited<ReturnType<typeof resolveStaffAccessSnapshot>>;

export type DocumentContentFormat = "html" | "text";

export const normalizeContentFormat = (value?: string | null): DocumentContentFormat =>
    value === "text" ? "text" : "html";

// Document Worlds block payload (contract cap: total serialized <= 400k chars).
const BLOCKS_JSON_MAX_LENGTH = 400_000;

// Autosave PUTs land every ~900ms; coalesce consecutive same-user edits into
// one revision so history stays legible instead of a row per keystroke pause.
const REVISION_COALESCE_MS = 3 * 60_000;

// The block payload is opaque to this service except for its `html` fragments:
// those are re-rendered via innerHTML for every reader (including read-only
// viewers), so each must be sanitized here. Anything that is not a well-formed
// `{ blocks: [...] }` shape means "ignore the field", never a rejected save.
const normalizeBlocksJson = (value: unknown): string | undefined => {
    if (typeof value !== "string") return undefined;
    if (!value.trim() || value.length > BLOCKS_JSON_MAX_LENGTH) return undefined;
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch {
        return undefined;
    }
    if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        !Array.isArray((parsed as { blocks?: unknown }).blocks)
    ) {
        return undefined;
    }
    for (const block of (parsed as { blocks: unknown[] }).blocks) {
        if (
            block &&
            typeof block === "object" &&
            typeof (block as { html?: unknown }).html === "string"
        ) {
            (block as { html: string }).html = sanitizeDocumentHtml(
                (block as { html: string }).html
            );
        }
    }
    const serialized = JSON.stringify(parsed);
    if (serialized.length > BLOCKS_JSON_MAX_LENGTH) return undefined;
    return serialized;
};

const sanitizeContentForFormat = (content: string, format: DocumentContentFormat) =>
    format === "html" ? sanitizeDocumentHtml(content) : content;

// Document Worlds identity fields share the workspace allowlists so both
// products accept exactly the same type/atmosphere keys. Invalid → null.
const normalizeDocType = (value: unknown): string | null =>
    typeof value === "string" && DOC_TYPE_KEYS.includes(value) ? value : null;

const normalizeAtmosphere = (value: unknown): string | null =>
    typeof value === "string" && ATMOSPHERE_KEYS.includes(value) ? value : null;

export type DepartmentDocument = PrismaTypes.DocumentGetPayload<{
    include: {
        permissions: true;
        creator: true;
    };
}>;

export const DOCUMENT_PERMISSION_LEVELS = ["view", "comment", "edit", "manage"] as const;
export type DocumentPermissionLevel = (typeof DOCUMENT_PERMISSION_LEVELS)[number];

const PERMISSION_RANK: Record<DocumentPermissionLevel, number> = {
    view: 1,
    comment: 2,
    edit: 3,
    manage: 4,
};

const isAdminAccess = (access: StaffSnapshot) =>
    access.isSuperuser || hasDepartment(access, "administration");

const isDepartmentHead = (access: StaffSnapshot, department: StaffDepartmentKey) =>
    hasDepartmentRank(access, department, "department_leader");

const resolveAccess = async (userId: string) => {
    return resolveStaffAccessSnapshot(userId);
};

const ensureDepartmentValid = (department: string): department is StaffDepartmentKey =>
    STAFF_DEPARTMENT_KEYS.includes(department as StaffDepartmentKey);

const normalizeDepartmentList = (departments: string[]) =>
    departments
        .map((dept) => dept.trim())
        .filter((dept) => STAFF_DEPARTMENT_KEYS.includes(dept as StaffDepartmentKey));

const normalizePermissionLevel = (
    value?: string | null,
    canEdit?: boolean | null
): DocumentPermissionLevel => {
    const normalized = String(value ?? "").trim().toLowerCase();
    if (DOCUMENT_PERMISSION_LEVELS.includes(normalized as DocumentPermissionLevel)) {
        return normalized as DocumentPermissionLevel;
    }
    return canEdit ? "edit" : "view";
};

export const getDocumentPermissionLevel = (
    permission: Pick<DepartmentDocument["permissions"][number], "accessLevel" | "canEdit">
) => normalizePermissionLevel(permission.accessLevel, permission.canEdit);

const isPermissionExpired = (
    permission: Pick<DepartmentDocument["permissions"][number], "expiresAt">
) => Boolean(permission.expiresAt && permission.expiresAt.getTime() <= Date.now());

const pickHigherPermissionLevel = (
    current: DocumentPermissionLevel | null,
    candidate: DocumentPermissionLevel | null
) => {
    if (!candidate) return current;
    if (!current) return candidate;
    return PERMISSION_RANK[candidate] > PERMISSION_RANK[current] ? candidate : current;
};

export const resolveDocumentCapabilities = (
    document: DepartmentDocument,
    access: StaffSnapshot,
    userId: string
) => {
    const documentDepartment = ensureDepartmentValid(document.department)
        ? document.department
        : null;
    const departmentKeys = access.departments.map((dept) => dept.key);
    const isStaff = access.isSuperuser || access.departments.length > 0;
    const isHead = documentDepartment
        ? isDepartmentHead(access, documentDepartment)
        : false;
    const isCreator = document.createdById === userId;
    const permission = document.permissions.find(
        (entry) => entry.userId === userId && !isPermissionExpired(entry)
    );
    const explicitLevel = permission ? getDocumentPermissionLevel(permission) : null;

    let level: DocumentPermissionLevel | null = null;
    if (access.isSuperuser || isAdminAccess(access) || isHead || isCreator) {
        level = "manage";
    }
    level = pickHigherPermissionLevel(level, explicitLevel);

    if (
        !level &&
        isStaff &&
        document.confidentiality === DocumentConfidentiality.Public
    ) {
        level = "view";
    }
    if (
        !level &&
        documentDepartment &&
        departmentKeys.includes(documentDepartment) &&
        document.confidentiality !== DocumentConfidentiality.Restricted
    ) {
        level = "view";
    }

    const rank = level ? PERMISSION_RANK[level] : 0;
    return {
        level,
        permission,
        canRead: rank >= PERMISSION_RANK.view,
        canComment: rank >= PERMISSION_RANK.comment,
        canEdit: rank >= PERMISSION_RANK.edit,
        canManage: rank >= PERMISSION_RANK.manage,
    };
};

export const listAccessibleDocuments = async (userId: string) => {
    const access = await resolveAccess(userId);
    const departmentKeys = access.departments.map((dept) => dept.key);
    const leaderDepartmentKeys = access.departments
        .filter((dept) => dept.rank === "department_leader")
        .map((dept) => dept.key);
    const isStaff = access.isSuperuser || departmentKeys.length > 0;
    const permissionEntries = await prisma.documentPermission.findMany({
        where: { userId },
    });
    const permittedDocumentIds = permissionEntries
        .filter((entry) => !isPermissionExpired(entry))
        .map((entry: { documentId: string }) => entry.documentId);
    const conditions = [
        isStaff ? { confidentiality: DocumentConfidentiality.Public } : undefined,
        departmentKeys.length
            ? {
                  department: { in: departmentKeys },
                  confidentiality: {
                      in: [
                          DocumentConfidentiality.Internal,
                          DocumentConfidentiality.Public,
                      ],
                  },
              }
            : undefined,
        leaderDepartmentKeys.length
            ? { department: { in: leaderDepartmentKeys } }
            : undefined,
        permittedDocumentIds.length ? { id: { in: permittedDocumentIds } } : undefined,
        { createdById: userId },
    ].filter(Boolean) as PrismaTypes.DocumentWhereInput[];
    const where: PrismaTypes.DocumentWhereInput = isAdminAccess(access)
        ? { deletedAt: null }
        : conditions.length
        ? { deletedAt: null, OR: conditions }
        : { id: { in: [] } };
    const docs = await prisma.document.findMany({
        where,
        include: { permissions: true, creator: true },
        orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
    });
    return { documents: docs, access };
};

// Soft-deleted documents are only reachable for manage-level restore flows.
export const listDeletedDocumentsForUser = async (userId: string) => {
    const access = await resolveAccess(userId);
    const docs = await prisma.document.findMany({
        where: { deletedAt: { not: null } },
        include: { permissions: true, creator: true },
        orderBy: { updatedAt: "desc" },
    });
    const documents = docs.filter(
        (doc) => resolveDocumentCapabilities(doc, access, userId).canManage
    );
    return { documents, access };
};

const ensureDocumentAccess = async (
    documentId: string,
    userId: string,
    options?: { allowDeleted?: boolean }
) => {
    const document = await prisma.document.findUnique({
        where: { id: documentId },
        include: { permissions: true, creator: true },
    });
    if (!document) return null;
    if (document.deletedAt && !options?.allowDeleted) return null;
    const access = await resolveAccess(userId);
    const capabilities = resolveDocumentCapabilities(document, access, userId);
    return { document, access, ...capabilities };
};

// Revisions do NOT snapshot blocksJson: the block payload is a live editor
// artifact whose linear projection is already captured in `content`.
const createRevision = async (
    document: PrismaTypes.DocumentGetPayload<{}>,
    updatedById: string,
    changeSummary?: string | null
) => {
    const revisionCount = await prisma.documentRevision.count({
        where: { documentId: document.id },
    });
    return prisma.documentRevision.create({
        data: {
            documentId: document.id,
            version: revisionCount + 1,
            title: document.title,
            summary: document.summary ?? null,
            content: document.content,
            status: document.status,
            confidentiality: document.confidentiality,
            audience: document.audience ?? null,
            tags: document.tags ?? [],
            coverUrl: document.coverUrl ?? null,
            template: document.template ?? null,
            changeSummary: changeSummary ?? null,
            updatedById,
        },
    });
};

export const createDocument = async (options: {
    department: StaffDepartmentKey;
    departmentLabel?: string | null;
    title: string;
    summary?: string | null;
    content: string;
    contentFormat?: string | null;
    blocksJson?: string | null;
    docType?: string | null;
    atmosphere?: string | null;
    icon?: string | null;
    status?: DocumentStatus;
    confidentiality?: DocumentConfidentiality;
    audience?: string | null;
    tags?: string[];
    coverUrl?: string | null;
    template?: string | null;
    lastReviewedAt?: Date | null;
    changeSummary?: string | null;
    createdById: string;
}) => {
    const access = await resolveAccess(options.createdById);
    if (!isAdminAccess(access) && !hasDepartment(access, options.department)) {
        throw new Error("Department staff or administration access required.");
    }
    const contentFormat = normalizeContentFormat(options.contentFormat);
    const document = await prisma.document.create({
        data: {
            title: options.title,
            summary: options.summary ?? null,
            content: sanitizeContentForFormat(options.content, contentFormat),
            contentFormat,
            blocksJson: normalizeBlocksJson(options.blocksJson) ?? null,
            docType: normalizeDocType(options.docType),
            atmosphere: normalizeAtmosphere(options.atmosphere),
            icon: options.icon ?? null,
            department: options.department,
            departmentLabel: options.departmentLabel ?? null,
            status: options.status ?? DocumentStatus.Active,
            confidentiality:
                options.confidentiality ?? DocumentConfidentiality.Internal,
            audience: options.audience ?? null,
            tags: options.tags ?? [],
            coverUrl: options.coverUrl ?? null,
            template: options.template ?? null,
            lastReviewedAt: options.lastReviewedAt ?? null,
            createdById: options.createdById,
        },
        include: { permissions: true, creator: true },
    });
    await createRevision(document, options.createdById, options.changeSummary ?? "Initial version");
    return document;
};

// Per-document page loader: returns the doc plus the caller's capabilities.
// Deleted documents only surface for manage-level users (restore flow).
export const getDocumentForUser = async (documentId: string, userId: string) => {
    const result = await ensureDocumentAccess(documentId, userId, { allowDeleted: true });
    if (!result) return null;
    if (result.document.deletedAt) {
        if (!result.canManage) return null;
    } else if (!result.canRead) {
        return null;
    }
    const { document, access, ...capabilities } = result;
    return { document, access, capabilities };
};

/** Living Documents envelope for the staff product. Same normalize/stamp
 *  rules as workspace docs; the workspace-sharing permissions subtree is
 *  meaningless here (staff docs use the dept/permission ladder) and is
 *  always stripped. canEdit gates writes; a structurally invalid envelope
 *  is a reject, never a destructive clear. */
export const updateDocumentLiving = async (options: {
    documentId: string;
    userId: string;
    actor: LivingActor;
    living: unknown;
}) => {
    const result = await ensureDocumentAccess(options.documentId, options.userId);
    if (!result) throw new Error("Document not found.");
    if (!result.canEdit) throw new Error("Write access required.");

    const record = result.document as typeof result.document & {
        livingJson?: string | null;
    };
    if (options.living === null) {
        await prisma.document.update({
            where: { id: result.document.id },
            data: { livingJson: null },
        });
        return null;
    }
    const previous = parseLivingJson(record.livingJson ?? null);
    const normalized = normalizeLivingPayload(options.living, {
        mode: "write",
        previous,
        actor: options.actor,
    });
    if (!normalized) throw new Error("Invalid document structure.");
    delete normalized.permissions;
    const store = isLivingEnvelopeEmpty(normalized) ? null : normalized;
    await prisma.document.update({
        where: { id: result.document.id },
        data: { livingJson: store ? JSON.stringify(store) : null },
    });
    return store;
};

export const softDeleteDocument = async (documentId: string, userId: string) => {
    const result = await ensureDocumentAccess(documentId, userId);
    if (!result) {
        throw new Error("Document not found.");
    }
    if (!result.canManage) {
        throw new Error("Manage access required.");
    }
    return prisma.document.update({
        where: { id: documentId },
        data: { deletedAt: new Date() },
        include: { permissions: true, creator: true },
    });
};

export const restoreDeletedDocument = async (documentId: string, userId: string) => {
    const result = await ensureDocumentAccess(documentId, userId, { allowDeleted: true });
    if (!result || !result.document.deletedAt) {
        throw new Error("Deleted document not found.");
    }
    if (!result.canManage) {
        throw new Error("Manage access required.");
    }
    return prisma.document.update({
        where: { id: documentId },
        data: { deletedAt: null },
        include: { permissions: true, creator: true },
    });
};

export const getDocument = async (documentId: string, userId: string) => {
    const result = await ensureDocumentAccess(documentId, userId);
    if (!result || !result.canRead) return null;
    return { document: result.document, permission: result.permission, access: result.access };
};

export const updateDocument = async (
    documentId: string,
    userId: string,
    updates: {
        title?: string;
        summary?: string;
        content?: string;
        contentFormat?: string | null;
        blocksJson?: string | null;
        docType?: string | null;
        atmosphere?: string | null;
        status?: DocumentStatus;
        confidentiality?: DocumentConfidentiality;
        audience?: string | null;
        tags?: string[];
        coverUrl?: string | null;
        template?: string | null;
        icon?: string | null;
        pinned?: boolean;
        lastReviewedAt?: Date | null;
        changeSummary?: string | null;
    }
) => {
    const documentAccess = await ensureDocumentAccess(documentId, userId);
    if (!documentAccess) {
        throw new Error("Document not found.");
    }
    if (!documentAccess.canEdit) {
        throw new Error("Write access required.");
    }
    if (updates.pinned !== undefined && !documentAccess.canManage) {
        throw new Error("Manage access required to pin documents.");
    }
    const existing = documentAccess.document;
    const contentFormat =
        updates.contentFormat !== undefined
            ? normalizeContentFormat(updates.contentFormat)
            : normalizeContentFormat(existing.contentFormat);
    const content =
        updates.content !== undefined
            ? sanitizeContentForFormat(updates.content, contentFormat)
            : existing.content;
    // Distinguish "field absent" from "field present but invalid": when the
    // request carries a blocksJson string that fails validation we clear the
    // stored payload (null) so the freshly-saved `content` stays authoritative
    // instead of a stale world resurrecting on the next open. Absent → untouched.
    const blocksJsonProvided = typeof updates.blocksJson === "string";
    const blocksJsonUpdate = blocksJsonProvided
        ? { blocksJson: normalizeBlocksJson(updates.blocksJson) ?? null }
        : {};
    const latestRevision = await prisma.documentRevision.findFirst({
        where: { documentId },
        orderBy: { version: "desc" },
    });
    // Coalescing only exists to absorb the engine's ~900ms autosave PUTs
    // (which carry no changeSummary). An explicit note, settings drawer,
    // archive/unarchive, must always land in history, never be swallowed
    // by a recent autosave revision.
    const explicitNote =
        typeof updates.changeSummary === "string" &&
        updates.changeSummary.trim().length > 0;
    const coalesceRevision =
        !explicitNote &&
        latestRevision !== null &&
        latestRevision.updatedById === userId &&
        Date.now() - new Date(latestRevision.createdAt).getTime() < REVISION_COALESCE_MS;
    if (!coalesceRevision) {
        await createRevision(existing, userId, updates.changeSummary ?? "Updated");
    }
    return prisma.document.update({
        where: { id: documentId },
        data: {
            title: updates.title ?? existing.title,
            summary: updates.summary ?? existing.summary,
            content,
            contentFormat,
            ...blocksJsonUpdate,
            // Present → validated-or-cleared; absent → untouched, mirroring
            // the blocksJson semantics above.
            ...(updates.docType !== undefined
                ? { docType: normalizeDocType(updates.docType) }
                : {}),
            ...(updates.atmosphere !== undefined
                ? { atmosphere: normalizeAtmosphere(updates.atmosphere) }
                : {}),
            status: updates.status ?? existing.status,
            confidentiality: updates.confidentiality ?? existing.confidentiality,
            audience: updates.audience ?? existing.audience,
            tags: updates.tags ?? existing.tags,
            coverUrl: updates.coverUrl ?? existing.coverUrl,
            template: updates.template ?? existing.template,
            icon: updates.icon !== undefined ? updates.icon : existing.icon,
            pinned: updates.pinned !== undefined ? updates.pinned : existing.pinned,
            lastReviewedAt: updates.lastReviewedAt ?? existing.lastReviewedAt,
        },
        include: { permissions: true, creator: true },
    });
};

export const listDocumentSections = async (documentId: string, userId: string) => {
    const access = await ensureDocumentAccess(documentId, userId);
    if (!access || !access.canRead) {
        throw new Error("Access denied.");
    }
    const sections = await prisma.documentSection.findMany({
        where: { documentId },
        orderBy: { order: "asc" },
    });
    const departmentKeys = access.access.departments.map((dept) => dept.key);
    const visibleSections = sections.filter((section) => {
        if (access.canEdit) return true;
        if (section.visibility === "All") return true;
        if (access.access.isSuperuser) return true;
        if (section.allowedUserIds?.includes(userId)) return true;
        if (
            section.allowedDepartments?.some((dept) =>
                departmentKeys.includes(dept as StaffDepartmentKey)
            )
        ) {
            return true;
        }
        return false;
    });
    return { sections: visibleSections, access };
};

export const createDocumentSection = async (options: {
    documentId: string;
    userId: string;
    title: string;
    content: string;
    visibility: "All" | "Restricted";
    allowedUserIds: string[];
    allowedDepartments: string[];
}) => {
    const access = await ensureDocumentAccess(options.documentId, options.userId);
    if (!access || !access.canEdit) {
        throw new Error("Write access required.");
    }
    const order =
        (await prisma.documentSection.count({
            where: { documentId: options.documentId },
        })) + 1;
    return prisma.documentSection.create({
        data: {
            documentId: options.documentId,
            title: stripToPlainText(options.title),
            content: stripToPlainText(options.content),
            order,
            visibility: options.visibility,
            allowedUserIds: options.allowedUserIds,
            allowedDepartments: normalizeDepartmentList(options.allowedDepartments),
        },
    });
};

export const updateDocumentSection = async (options: {
    documentId: string;
    sectionId: string;
    userId: string;
    title?: string;
    content?: string;
    visibility?: "All" | "Restricted";
    allowedUserIds?: string[];
    allowedDepartments?: string[];
}) => {
    const access = await ensureDocumentAccess(options.documentId, options.userId);
    if (!access || !access.canEdit) {
        throw new Error("Write access required.");
    }
    const section = await prisma.documentSection.findUnique({
        where: { id: options.sectionId },
    });
    if (!section || section.documentId !== options.documentId) {
        throw new Error("Section not found.");
    }
    return prisma.documentSection.update({
        where: { id: options.sectionId },
        data: {
            title: options.title !== undefined ? stripToPlainText(options.title) : section.title,
            content:
                options.content !== undefined ? stripToPlainText(options.content) : section.content,
            visibility: options.visibility ?? section.visibility,
            allowedUserIds: options.allowedUserIds ?? section.allowedUserIds,
            allowedDepartments: options.allowedDepartments
                ? normalizeDepartmentList(options.allowedDepartments)
                : section.allowedDepartments,
        },
    });
};

export const deleteDocumentSection = async (options: {
    documentId: string;
    sectionId: string;
    userId: string;
}) => {
    const access = await ensureDocumentAccess(options.documentId, options.userId);
    if (!access || !access.canEdit) {
        throw new Error("Write access required.");
    }
    const section = await prisma.documentSection.findUnique({
        where: { id: options.sectionId },
    });
    if (!section || section.documentId !== options.documentId) {
        throw new Error("Section not found.");
    }
    await prisma.documentSection.delete({ where: { id: options.sectionId } });
    return { success: true };
};

export const getDocumentExportData = async (documentId: string, userId: string) => {
    const documentAccess = await ensureDocumentAccess(documentId, userId);
    if (!documentAccess || !documentAccess.canRead) {
        throw new Error("Access denied.");
    }
    const { sections } = await listDocumentSections(documentId, userId);
    return { document: documentAccess.document, sections };
};

export const listDocumentComments = async (documentId: string, userId: string) => {
    const access = await ensureDocumentAccess(documentId, userId);
    if (!access || !access.canRead) {
        throw new Error("Access denied.");
    }
    const comments = await prisma.documentComment.findMany({
        where: { documentId },
        orderBy: { createdAt: "asc" },
    });
    return { comments, access };
};

export const addDocumentComment = async (options: {
    documentId: string;
    userId: string;
    body: string;
    mentions?: string[];
}) => {
    const access = await ensureDocumentAccess(options.documentId, options.userId);
    if (!access || !access.canComment) {
        throw new Error("Comment access required.");
    }
    return prisma.documentComment.create({
        data: {
            documentId: options.documentId,
            authorId: options.userId,
            body: options.body,
            mentions: options.mentions ?? [],
        },
    });
};

export const listDocumentRevisions = async (documentId: string, userId: string) => {
    const access = await ensureDocumentAccess(documentId, userId);
    if (!access || !access.canRead) {
        throw new Error("Access denied.");
    }
    const revisions = await prisma.documentRevision.findMany({
        where: { documentId },
        orderBy: { version: "desc" },
        take: 25,
    });
    return { revisions, access };
};

export const restoreDocumentRevision = async (options: {
    documentId: string;
    revisionId: string;
    userId: string;
}) => {
    const access = await ensureDocumentAccess(options.documentId, options.userId);
    if (!access || !access.canEdit) {
        throw new Error("Write access required.");
    }
    const revision = await prisma.documentRevision.findUnique({
        where: { id: options.revisionId },
    });
    if (!revision || revision.documentId !== options.documentId) {
        throw new Error("Revision not found.");
    }
    await createRevision(access.document, options.userId, "Restored version");
    // Legacy revisions may predate sanitization; re-sanitize on the way back in.
    const restoredFormat = normalizeContentFormat(access.document.contentFormat);
    // Revisions never snapshot blocksJson, so a restored doc clears it: the
    // doc-world engine falls back to the restored content instead of loading
    // a block payload newer than the revision.
    return prisma.document.update({
        where: { id: options.documentId },
        data: {
            title: revision.title,
            summary: revision.summary ?? null,
            content: sanitizeContentForFormat(revision.content, restoredFormat),
            blocksJson: null,
            status: revision.status,
            confidentiality: revision.confidentiality,
            audience: revision.audience ?? null,
            tags: revision.tags ?? [],
            coverUrl: revision.coverUrl ?? null,
            template: revision.template ?? null,
        },
        include: { permissions: true, creator: true },
    });
};

export const grantDocumentPermission = async (options: {
    documentId: string;
    granterId: string;
    targetId: string;
    accessLevel?: DocumentPermissionLevel | string | null;
    canEdit?: boolean;
    expiresAt?: Date | null;
}) => {
    const documentAccess = await ensureDocumentAccess(
        options.documentId,
        options.granterId
    );
    if (!documentAccess) {
        throw new Error("Document not found.");
    }
    if (!documentAccess.canManage) {
        throw new Error("Manage access required.");
    }
    const accessLevel = normalizePermissionLevel(
        options.accessLevel,
        options.canEdit ?? false
    );
    const canEdit = PERMISSION_RANK[accessLevel] >= PERMISSION_RANK.edit;
    return prisma.documentPermission.upsert({
        where: {
            documentId_userId: {
                documentId: options.documentId,
                userId: options.targetId,
            },
        },
        create: {
            documentId: options.documentId,
            userId: options.targetId,
            grantedById: options.granterId,
            accessLevel,
            canEdit,
            expiresAt: options.expiresAt ?? null,
        },
        update: {
            accessLevel,
            canEdit,
            expiresAt: options.expiresAt ?? null,
            grantedById: options.granterId,
            grantedAt: new Date(),
        },
    });
};

export const revokeDocumentPermission = async (options: {
    documentId: string;
    granterId: string;
    targetId: string;
}) => {
    const documentAccess = await ensureDocumentAccess(
        options.documentId,
        options.granterId
    );
    if (!documentAccess) {
        throw new Error("Document not found.");
    }
    if (!documentAccess.canManage) {
        throw new Error("Manage access required.");
    }
    await prisma.documentPermission.deleteMany({
        where: {
            documentId: options.documentId,
            userId: options.targetId,
        },
    });
    return { success: true };
};
