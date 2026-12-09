import type { ImprintViewData } from "@contracts/legal";
// View model for /legal/imprint — the trader identity.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// Three states, and which one the page is in is a read decision: the entity is
// published, it is present but incomplete, or it is not published at all. No
// placeholder name, number or address is ever rendered — a plausible-looking
// one would be worse than the gap it hides — so the loader reports which state
// applies and the page says so plainly.
//
// Whether paid plans are on sale matters here too: the page tells a reader that
// nothing is being sold while the identity is incomplete, which is only true
// when the offer is actually paused.

import {
    getLegalEntity,
    isLegalEntityPublished,
} from "@/services/LegalEntity";
import { getOfferAvailability } from "@/services/Payments/offerAvailability";
import type { ViewLoader, ViewResult } from "../_types";

export const IMPRINT_FALLBACK_CONTACT_EMAIL = "support@vindevs.xyz";

export type { ImprintState, ImprintViewData } from "@contracts/legal";

export const load: ViewLoader<ImprintViewData> = async (
    ctx,
): Promise<ViewResult<ImprintViewData>> => {
    const entity = getLegalEntity();
    const published = isLegalEntityPublished();

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Company Details",
                description:
                    "The legal entity behind VinDevs: registered name, jurisdiction, company and VAT numbers, registered address, and contact details for legal notices.",
                navActive: "/legal/imprint",
                sessionUser: ctx.surface === "api" ? ctx.sessionUser : undefined,
            },
            data: {
                siteUrl: ctx.origin,
                state: !entity
                    ? "unpublished"
                    : published
                      ? "published"
                      : "partial",
                entity,
                noticeEmail:
                    entity?.contactEmail ??
                    entity?.supportEmail ??
                    IMPRINT_FALLBACK_CONTACT_EMAIL,
                planSellable: getOfferAvailability("org_plan").sellable,
            },
        },
    };
};

export default load;
