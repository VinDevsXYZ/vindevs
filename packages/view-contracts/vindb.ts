/**
 * /special-access/vindb — the VinDB control plane.
 *
 * THE WHOLE PAGE IS THE DISCLOSURE DECISION. There is no partial view: an
 * account that is not a configured VinDevs superuser gets an error result and
 * no model at all, because every field below describes the production
 * database — storage paths, checksums, record counts and raw documents. A
 * template that refused to draw them would still have shipped them in the
 * JSON.
 *
 * `initialState` carries server filesystem paths (`rootDir`, `liveDir`,
 * `filePath`) and raw records. That is not an oversight: the client bundle at
 * /ux/vindb/runtime.js reads them to label the current file and to page
 * through documents, and the page already seeds the same object today. They
 * are safe here only because of the gate above.
 *
 * These types are structural duplicates of the service's own (VinDbService,
 * packages/vindb) rather than imports of them, because `apps/web` may not
 * import `@/services` and every other contract in this folder is likewise
 * self-contained.
 */

export type VindbScope = "live" | "snapshot";
export type VindbFileFormat = "vindb" | "legacy-json";

export type VindbCollectionSummary = {
    name: string;
    fileName: string;
    filePath: string;
    recordCount: number;
    updatedAt: string | null;
    checksum: string | null;
    sizeBytes: number;
    format: VindbFileFormat;
};

export type VindbManifestSummary = {
    payload: {
        updatedAt: string;
        lastPrimarySuccessAt: string | null;
        failoverActive: boolean;
        lastSnapshotKey: string;
        journalDepth: number;
        collections: Array<{
            name: string;
            recordCount: number;
            fileName: string;
        }>;
    };
    fileName: string;
    filePath: string;
    updatedAt: string;
    checksum: string | null;
    format: VindbFileFormat;
} | null;

export type VindbJournalSummary = {
    entryCount: number;
    fileName: string;
    filePath: string;
    updatedAt: string | null;
    checksum: string | null;
    format: VindbFileFormat;
} | null;

export type VindbSnapshotSummary = {
    key: string;
    directoryPath: string;
    collectionCount: number;
};

export type VindbSchemaGroup = {
    key: string;
    label: string;
    description: string;
    color: string;
};

export type VindbFieldPresentation = {
    key: string;
    label: string;
    type: string;
    category: string;
    color: string;
    groupKey: string;
    groupLabel: string;
    groupDescription?: string;
    isList: boolean;
    isRequired: boolean;
    isUnique: boolean;
    isId: boolean;
    relationModel?: string | null;
};

export type VindbCollectionSchema = {
    model: string;
    entityLabel: string;
    description: string;
    titleField: string | null;
    subtitleFields: string[];
    identityFields: string[];
    relationModels: string[];
    groups: VindbSchemaGroup[];
    fields: VindbFieldPresentation[];
};

export type VindbCollectionPreview = {
    collection: VindbCollectionSummary;
    schema: VindbCollectionSchema | null;
    scope: VindbScope;
    snapshotKey: string | null;
    offset: number;
    limit: number;
    total: number;
    hasPrevious: boolean;
    hasNext: boolean;
    records: unknown[];
};

export type VindbOverview = {
    scope: VindbScope;
    snapshotKey: string | null;
    rootDir: string;
    liveDir: string;
    snapshotDir: string;
    extension: string;
    mime: string;
    manifest: VindbManifestSummary;
    journal: VindbJournalSummary;
    collections: VindbCollectionSummary[];
    snapshots: VindbSnapshotSummary[];
};

export type VindbRuntimeStatus = {
    failoverActive: boolean;
    /** ISO string, or null when the primary has never answered. */
    lastPrimarySuccessAt: string | null;
    lastSnapshotKey: string;
    journalDepth: number;
    storageRoot: string;
    liveDir: string;
    snapshotDir: string;
    backupDir: string;
    models: Array<{ name: string; recordCount: number }>;
    extension: string;
    mime: string;
    supportedOperations: string[];
    liveCollections: VindbCollectionSummary[];
    manifest: VindbManifestSummary;
    journal: VindbJournalSummary;
};

/** The object seeded into #vindb-initial-state for the client bundle. */
export type VindbInitialState = {
    overview: VindbOverview;
    preview: VindbCollectionPreview | null;
    activeCollection: string | null;
    runtimeStatus: VindbRuntimeStatus;
};

export type VindbSelectOption = { value: string; label: string };

export type VindbViewData = {
    /** After the service's own normalisation, not the raw query value. */
    scope: VindbScope;
    /** "Snapshot" or "Live Mirror". */
    scopeLabel: string;
    snapshotKey: string | null;
    /** "" when nothing is mirrored; drives both the title and the form. */
    selectedCollection: string;
    /**
     * `?limit=`, clamped to 5..100. The row input falls back to it when there
     * is no preview to take a limit from.
     */
    requestedLimit: number;
    failoverActive: boolean;
    lastPrimarySuccessAt: string | null;
    counts: {
        collections: number;
        /** The preview's total, or 0 when no collection is selected. */
        visibleRecords: number;
        /** preview.limit, falling back to requestedLimit. */
        previewLimit: number;
        models: number;
        journalDepth: number;
        directOperations: number;
    };
    /**
     * Four hrefs into /api/special-access/vindb. `collection` and `export`
     * fall back to the manifest href when no collection is selected, which is
     * what keeps the four Save buttons from pointing at nothing.
     */
    downloads: {
        collection: string;
        export: string;
        manifest: string;
        journal: string;
    };
    snapshotOptions: VindbSelectOption[];
    collectionOptions: VindbSelectOption[];
    initialState: VindbInitialState;
};
