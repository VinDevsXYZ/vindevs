// View model for /special-access/vindb — the VinDB control plane.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE SUPERUSER GATE IS THE WHOLE DISCLOSURE DECISION, and it is a read gate:
// nothing is loaded at all until canManageVinDevsStaff passes, so a refused
// account's result carries no storage paths, no checksums, no record counts
// and no documents. The old page already ordered it this way; stating it here
// is what keeps it true once the same model is served as JSON.
//
// The query values are handed to the service's own normalisers UNPARSED
// (ctx.query.scope, not queryString(ctx, "scope")). That is deliberate:
// `?scope=snapshot&scope=live` arrives as an array, which normalizeVindbScope
// resolves to "live", and taking the first member instead would flip the page
// to the snapshot mirror. Same reasoning for snapshot/collection/offset/limit.

import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    loadVindbDashboard,
    loadVindbRuntimeStatus,
    normalizeVindbScope,
    type VindbScope,
} from "@/services/VinDbService";
import { formatNumber } from "@/utils/html";
import type {
    VindbInitialState,
    VindbSelectOption,
    VindbViewData,
} from "@contracts/vindb";
import type { ViewContext, ViewResult } from "../../_types";

const readString = (value: unknown) =>
    typeof value === "string" && value.trim().length ? value.trim() : null;

const readNumber = (
    value: unknown,
    fallback: number,
    options?: { min?: number; max?: number },
) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    const min = options?.min ?? Number.MIN_SAFE_INTEGER;
    const max = options?.max ?? Number.MAX_SAFE_INTEGER;
    return Math.min(max, Math.max(min, Math.trunc(parsed)));
};

const buildDownloadHref = (params: {
    scope: VindbScope;
    snapshot?: string | null;
    kind: "collection" | "manifest" | "journal";
    collection?: string | null;
}) => {
    const search = new URLSearchParams();
    search.set("scope", params.scope);
    search.set("kind", params.kind);
    if (params.snapshot) search.set("snapshot", params.snapshot);
    if (params.collection) search.set("collection", params.collection);
    return `/api/special-access/vindb/file?${search.toString()}`;
};

const buildExportHref = (params: {
    scope: VindbScope;
    snapshot?: string | null;
    collection?: string | null;
    offset?: number;
    limit?: number;
}) => {
    const search = new URLSearchParams();
    search.set("scope", params.scope);
    if (params.snapshot) search.set("snapshot", params.snapshot);
    if (params.collection) search.set("collection", params.collection);
    if (typeof params.offset === "number" && params.offset > 0) {
        search.set("offset", String(params.offset));
    }
    if (typeof params.limit === "number") {
        search.set("limit", String(params.limit));
    }
    return `/api/special-access/vindb/export?${search.toString()}`;
};

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<VindbViewData>> => {
    // Both refusals are rendered in the shell with the page's own title, so
    // the <head> does not announce a control plane the visitor cannot see.
    if (!ctx.session)
        return {
            kind: "error",
            status: 401,
            code: "vindb_anonymous",
            message:
                "Sign in with the configured VinDevs superuser account to inspect VinDB mirrors and snapshots.",
            shell: {
                title: "VinDB Control Plane",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
        };

    if (!canManageVinDevsStaff(ctx.session.user.id))
        return {
            kind: "error",
            status: 403,
            code: "vindb_forbidden",
            message:
                "This control plane is locked to the configured VinDevs superuser accounts.",
            shell: {
                title: "VinDB Control Plane",
                sessionUser: ctx.sessionUser,
                // A signed-in account that reaches this page is staff enough
                // to keep the staff nav, which is what the old page did.
                showStaffNav: true,
            },
        };

    const scope = normalizeVindbScope(ctx.query.scope);
    const snapshotKey = readString(ctx.query.snapshot);
    const collection = readString(ctx.query.collection);
    const offset = readNumber(ctx.query.offset, 0, { min: 0 });
    const limit = readNumber(ctx.query.limit, 25, { min: 5, max: 100 });

    const [{ overview, preview, activeCollection }, runtimeStatus] =
        await Promise.all([
            loadVindbDashboard({
                scope,
                snapshotKey,
                collection,
                offset,
                limit,
            }),
            loadVindbRuntimeStatus(),
        ]);

    const selectedCollection =
        preview?.collection.name ?? activeCollection ?? "";
    const scopeLabel =
        overview.scope === "snapshot" ? "Snapshot" : "Live Mirror";
    const failoverActive = runtimeStatus.failoverActive;
    const manifestHref = buildDownloadHref({
        scope: overview.scope,
        snapshot: overview.snapshotKey,
        kind: "manifest",
    });
    const journalHref = buildDownloadHref({
        scope: overview.scope,
        snapshot: overview.snapshotKey,
        kind: "journal",
    });
    // With nothing selected both of these fall back to the manifest, so the
    // Save buttons always point somewhere real.
    const collectionHref = selectedCollection
        ? buildDownloadHref({
              scope: overview.scope,
              snapshot: overview.snapshotKey,
              kind: "collection",
              collection: selectedCollection,
          })
        : manifestHref;
    const exportHref = selectedCollection
        ? buildExportHref({
              scope: overview.scope,
              snapshot: overview.snapshotKey,
              collection: selectedCollection,
              offset: preview?.offset ?? 0,
              limit: preview?.limit ?? limit,
          })
        : manifestHref;

    const initialState: VindbInitialState = {
        overview,
        preview,
        activeCollection,
        runtimeStatus,
    };

    const snapshotOptions: VindbSelectOption[] =
        overview.scope === "snapshot" && overview.snapshots.length
            ? overview.snapshots.map((entry) => ({
                  value: entry.key,
                  label: `${entry.key} (${formatNumber(entry.collectionCount)} collections)`,
              }))
            : [{ value: "", label: "Latest available" }];

    const collectionOptions: VindbSelectOption[] = overview.collections.length
        ? overview.collections.map((entry) => ({
              value: entry.name,
              label: `${entry.name} (${formatNumber(entry.recordCount)})`,
          }))
        : [{ value: "", label: "No mirrored collections" }];

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "VinDB Control Plane",
                navActive: "/staff",
                sessionUser: ctx.sessionUser,
                showStaffNav: true,
                bodyClassName: "middleman-room-page",
                mainContainerClassName: "middleman-room-container",
            },
            data: {
                scope: overview.scope,
                scopeLabel,
                snapshotKey: overview.snapshotKey,
                selectedCollection,
                requestedLimit: limit,
                failoverActive,
                lastPrimarySuccessAt: runtimeStatus.lastPrimarySuccessAt,
                counts: {
                    collections: overview.collections.length,
                    visibleRecords: preview?.total ?? 0,
                    previewLimit: preview?.limit ?? limit,
                    models: runtimeStatus.models.length,
                    journalDepth: runtimeStatus.journalDepth,
                    directOperations: runtimeStatus.supportedOperations.length,
                },
                downloads: {
                    collection: collectionHref,
                    export: exportHref,
                    manifest: manifestHref,
                    journal: journalHref,
                },
                snapshotOptions,
                collectionOptions,
                initialState,
            },
        },
    };
};

export default load;
