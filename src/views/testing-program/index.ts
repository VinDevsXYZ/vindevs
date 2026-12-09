// View model for /testing-program.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// The whole page is conditional on the deployment being a tester build: off a
// testing machine the route answers 404, which is a read decision and belongs
// here rather than in the template. The agreement record is per-machine, not
// per-account — it is stored locally on the testing machine and used only to
// connect reports with the right tester contact.

import {
    findTesterAgreement,
    isTesterProgramMode,
    TESTER_PROGRAM_AGREEMENT_COOKIE,
} from "@/services/TesterProgramService";
import type { ViewLoader, ViewResult } from "../_types";

export type TesterProgramData = {
    agreement: {
        name: string;
        acceptedAt: string;
    } | null;
};

export const load: ViewLoader<TesterProgramData> = async (
    ctx,
): Promise<ViewResult<TesterProgramData>> => {
    if (!isTesterProgramMode()) {
        return {
            kind: "error",
            status: 404,
            code: "not_tester_build",
            message: "Not found",
        };
    }

    // Keyed off the machine's tester cookie, which the context carries parsed.
    const agreement = await findTesterAgreement(
        ctx.cookies[TESTER_PROGRAM_AGREEMENT_COOKIE],
    );

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Tester Program",
                description:
                    "VinDevs sandbox tester agreement, scenarios, and report desk.",
                chrome: "immersive",
                bodyClassName: "tester-program-page",
                mainContainerClassName: "tester-program-container",
                navActive: "/testing-program",
                seo: { url: "/testing-program", robots: "noindex, nofollow" },
            },
            data: {
                agreement: agreement
                    ? {
                          name: agreement.name,
                          acceptedAt: new Date(
                              agreement.acceptedAt,
                          ).toISOString(),
                      }
                    : null,
            },
        },
    };
};

export default load;
