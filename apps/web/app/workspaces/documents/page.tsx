import { FilterForm, FilterSubmit } from "../../../components/filter-form";
import type {
    WorkspaceDocuments,
    WorkspaceDocumentSummary,
} from "@contracts/workspaces";
import { getView } from "../../../lib/view-api";
import { single, type PageQuery } from "../../../lib/query";
import {
    projectQuery,
    workspaceDate,
    WorkspaceFrame,
    WorkspacePicker,
} from "../_components/frame";

const path = "/workspaces/documents";
export const metadata = { title: "Workspace documents" };

function DocumentList({
    documents,
}: {
    documents: (WorkspaceDocumentSummary & {
        workspaceTitle?: string | null;
    })[];
}) {
    return (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            {documents.map((doc) => (
                <li
                    key={doc.id}
                    className="grid items-center gap-2 p-4 sm:grid-cols-[minmax(0,1fr)_auto]"
                >
                    <div className="min-w-0">
                        <h3 className="!text-base">
                            <a
                                className="inline-flex min-h-(--vd-target) items-center gap-2 break-anywhere underline-offset-4 hover:underline"
                                href={`${path}/${encodeURIComponent(doc.id)}`}
                            >
                                {doc.icon && (
                                    <span aria-hidden="true">{doc.icon}</span>
                                )}
                                {doc.title || "Untitled document"}
                            </a>
                        </h3>
                        {(doc.summary || doc.workspaceTitle) && (
                            <p className="line-clamp-2 break-anywhere text-sm text-ink-muted">
                                {doc.summary || doc.workspaceTitle}
                            </p>
                        )}
                    </div>
                    <time
                        dateTime={doc.updatedAt}
                        className="text-sm text-ink-muted"
                    >
                        {workspaceDate.format(new Date(doc.updatedAt))}
                    </time>
                </li>
            ))}
        </ul>
    );
}

export default async function DocumentsPage({
    searchParams,
}: {
    searchParams: Promise<PageQuery>;
}) {
    const query = await searchParams;
    const { data } = await getView<WorkspaceDocuments>(path);
    const project = data.workspaces.find(({ id }) => id === single(query.w));
    const search = single(query.search).trim().slice(0, 120);
    const needle = search.toLowerCase();
    const matches = (doc: WorkspaceDocumentSummary) =>
        (!project || doc.workspaceId === project.id) &&
        (!needle ||
            `${doc.title} ${doc.summary ?? ""}`.toLowerCase().includes(needle));
    const owned = data.groups.flatMap(({ list }) => list).filter(matches);
    const pinnedIds = new Set(data.pinned.map(({ id }) => id));
    const pinned = owned.filter(({ id }) => pinnedIds.has(id));
    const other = owned.filter(({ id }) => !pinnedIds.has(id));
    const shared = data.sharedDocs.filter(
        (doc) =>
            (!project || doc.workspaceId === project.id) &&
            doc.title.toLowerCase().includes(needle),
    );

    return (
        <WorkspaceFrame
            title="Documents"
            intro="Find your notes, plans, and files shared with you."
            action={
                <a
                    href={`${path}/new${projectQuery(project?.id)}`}
                    className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 text-sm font-semibold"
                >
                    New document
                </a>
            }
        >
            <div className="grid gap-4 md:grid-cols-2">
                <WorkspacePicker
                    path={path}
                    projects={data.workspaces}
                    selected={project?.id}
                />
                <FilterForm
                    action={path}
                    aria-label="Find documents"
                    className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"
                >
                    {project && (
                        <input type="hidden" name="w" value={project.id} />
                    )}
                    <label className="grid gap-2 text-sm font-medium">
                        Search documents
                        <input
                            className="auth-field min-h-(--vd-target) w-full border border-control-line bg-canvas px-3 text-base"
                            type="search"
                            name="search"
                            defaultValue={search}
                            maxLength={120}
                        />
                    </label>
                    <FilterSubmit className="legal-link min-h-(--vd-target) border border-control-line px-3 text-sm font-semibold">
                        Search
                    </FilterSubmit>
                </FilterForm>
            </div>
            {search && (
                <a
                    href={`${path}${projectQuery(project?.id)}`}
                    className="legal-link inline-flex min-h-(--vd-target) w-fit items-center px-2 text-sm"
                >
                    Clear search
                </a>
            )}
            {pinned.length > 0 && (
                <section className="grid gap-3">
                    <h2>Pinned</h2>
                    <DocumentList documents={pinned} />
                </section>
            )}
            <section className="grid gap-3">
                <h2>Your documents</h2>
                {other.length > 0 ? (
                    <DocumentList documents={other} />
                ) : (
                    pinned.length === 0 && (
                        <p className="rounded-lg border border-line bg-surface p-4">
                            {search
                                ? "No documents match this search."
                                : project
                                  ? "This project doesn’t have a document yet. Make one to get started."
                                  : "Create a document to keep notes or make a plan."}
                        </p>
                    )
                )}
                {other.length === 0 && pinned.length > 0 && (
                    <p className="text-sm text-ink-muted">
                        All of your matching documents are pinned above.
                    </p>
                )}
            </section>
            {shared.length > 0 && (
                <section className="grid gap-3">
                    <h2>Shared with you</h2>
                    <DocumentList documents={shared} />
                </section>
            )}
        </WorkspaceFrame>
    );
}
