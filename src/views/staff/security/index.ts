import { createCsrfToken } from "@/services/AuthService/csrf";
import type { ViewLoader } from "../../_types";
import { resolveStaffView, staffShell } from "../_staff";

export const load: ViewLoader<{ csrfToken: string }> = async (ctx) => {
    const guard = await resolveStaffView(ctx, {
        departments: ["moderation", "administration"],
        next: "/staff/security",
    });
    if (!guard.ok) return guard.result;

    return {
        kind: "view",
        envelope: {
            shell: {
                ...staffShell(ctx, guard.context, "Security center", {
                    navActive: "/staff/security",
                    description:
                        "VinDevs compromise detection, emergency controls, token recovery, deployment health, and security evidence.",
                }),
                bodyClassName: "security-center-page",
                mainContainerClassName: "security-center-container",
            },
            data: { csrfToken: createCsrfToken(guard.context.session.id) },
        },
    };
};
