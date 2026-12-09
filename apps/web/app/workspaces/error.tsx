"use client";

import { PageError } from "../../components/page-error";

export default function WorkspacesError({ reset }: { reset: () => void }) {
    return <PageError title="Workspace unavailable" reset={reset} />;
}
