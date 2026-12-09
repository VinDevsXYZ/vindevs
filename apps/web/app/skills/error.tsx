"use client";

import { PageError } from "../../components/page-error";

export default function SkillsError({ reset }: { reset: () => void }) {
    return <PageError title="Skill roles unavailable" reset={reset} />;
}
