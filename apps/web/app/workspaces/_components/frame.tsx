import type { ReactNode } from "react";
import { FilterForm, FilterSubmit } from "../../../components/filter-form";
import { SelectField } from "../../../components/select-field";
import { PageHeading } from "../../../components/page-structure";
import type { WorkspaceSummary } from "@contracts/workspaces";

export const casePath = (id: string) => `/cases/${encodeURIComponent(id)}`;
export const projectQuery = (id?: string) =>
    id ? `?w=${encodeURIComponent(id)}` : "";
export const workspaceDate = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
});

export function WorkspaceFrame({
    title,
    intro,
    action,
    immersive = false,
    children,
}: {
    title: string;
    intro: string;
    action?: ReactNode;
    immersive?: boolean;
    children: ReactNode;
}) {
    return (
        <main
            className={immersive ? "vd-workbench" : "vd-shell-width vd-page"}
            aria-label={title}
        >
            {!immersive && (
                <PageHeading
                    title={title}
                    description={intro}
                    actions={action}
                />
            )}
            {children}
        </main>
    );
}

export function WorkspacePicker({
    path,
    projects,
    selected,
    view,
    allLabel = "All projects",
}: {
    path: string;
    projects: WorkspaceSummary[];
    selected?: string;
    view?: string;
    allLabel?: string;
}) {
    if (!projects.length) return null;
    return (
        <FilterForm
            action={path}
            className="grid w-full max-w-lg grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"
        >
            {view && <input type="hidden" name="view" value={view} />}
            <SelectField
                name="w"
                label="Project"
                value={selected}
                options={[
                    { value: "", label: allLabel },
                    ...projects.map(({ id, title }) => ({
                        value: id,
                        label: title,
                    })),
                ]}
            />
            <FilterSubmit
                pendingLabel="Loading project…"
                className="legal-link min-h-(--vd-target) border border-control-line px-3 text-sm font-semibold"
            >
                Show project
            </FilterSubmit>
        </FilterForm>
    );
}
