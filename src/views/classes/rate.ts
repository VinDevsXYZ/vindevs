import { getClass } from "@/services/ClassScheduleService";
import type { ViewLoader } from "../_types";

export const load: ViewLoader<{
    classRecord: { id: string; title: string; isOpen: boolean } | null;
}> = async (ctx) => {
    const id = typeof ctx.query.id === "string" ? ctx.query.id : "";
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: `/login/start?next=/classes/rate?id=${encodeURIComponent(id)}`,
        };
    }
    const record = id ? await getClass(id) : null;
    return {
        kind: "view",
        status: record ? undefined : 404,
        envelope: {
            shell: {
                title: "Class rating",
                navActive: "/classes",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                classRecord: record && {
                    id: record.id,
                    title: record.title,
                    isOpen: record.status === "COMPLETED",
                },
            },
        },
    };
};
