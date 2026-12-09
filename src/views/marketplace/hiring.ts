import { createCsrfToken } from "@/services/AuthService/csrf";
import { resolveMarketplaceViewer } from "@/services/AuthService/marketplaceAccess";
import { emitPublicBrowse } from "@/services/FunnelService";
import { absoluteUrl } from "../_context";
import type { ViewLoader } from "../_types";
import { limitPublicMarketplaceReads } from "./_publicRead";

const path = "/marketplace/hiring";
const checkPublicLimit = limitPublicMarketplaceReads(180);

type HiringViewData = {
    canInteract: boolean;
    signInRedirect: string;
    listingId: string;
    action: "protected_hire" | "protected_request" | "direct_hire";
    csrfToken?: string;
};

export const load: ViewLoader<HiringViewData> = async (ctx) => {
    const { session, query } = ctx;
    const viewer = await resolveMarketplaceViewer(session);
    const signInRedirect = ctx.originalUrl || path;
    if (viewer.isPublic) {
        const rateLimit = checkPublicLimit(ctx);
        if (rateLimit) return rateLimit;
        emitPublicBrowse({
            ...ctx.growth,
            userId: viewer.userId,
            path: signInRedirect,
            gate: "hiring_offer",
        });
    }
    const listingId =
        typeof query.listing === "string"
            ? query.listing.trim().slice(0, 80)
            : "";
    const requestedAction =
        typeof query.action === "string"
            ? query.action.trim().toLowerCase()
            : "";
    const action = listingId
        ? "protected_hire"
        : requestedAction === "apply"
          ? "protected_request"
          : "direct_hire";

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Protected Hiring",
                description:
                    "VinDevs protected hiring workspace for contracts, milestones, delivery, refunds, and disputes.",
                navActive: "/marketplace",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
                bodyClassName: "marketplace-hiring-page",
                seo: { url: absoluteUrl(ctx, path) },
            },
            data: {
                canInteract: viewer.canInteract,
                signInRedirect,
                listingId,
                action,
                csrfToken: session ? createCsrfToken(session.id) : undefined,
            },
        },
    };
};
