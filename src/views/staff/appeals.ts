import {
    canReviewAppeals,
    listAppeals,
    normalizeAppealActionType,
    normalizeAppealStatus,
} from "@/services/AppealService";
import type { ViewLoader } from "../_types";

type Appeal = Awaited<ReturnType<typeof listAppeals>>[number];

export type StaffAppealsData =
    | { state: "forbidden" }
    | {
          state: "ready";
          status: NonNullable<ReturnType<typeof normalizeAppealStatus>>;
          actionType: ReturnType<typeof normalizeAppealActionType>;
          appeals: Array<
              Pick<
                  Appeal,
                  | "id"
                  | "actionType"
                  | "actionSubtype"
                  | "referenceId"
                  | "targetId"
                  | "contact"
                  | "submittedById"
                  | "status"
                  | "createdAt"
              > & { summary: string }
          >;
      };

export const load: ViewLoader<StaffAppealsData> = async (ctx) => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: `/login/start?next=${encodeURIComponent("/staff/appeals")}`,
        };
    }

    const shell = {
        title: "Appeal queue",
        navActive: "/staff/appeals",
        sessionUser: ctx.sessionUser,
        showStaffNav: true,
    };
    if (!(await canReviewAppeals(ctx.session.user.id))) {
        return {
            kind: "view",
            status: 403,
            envelope: { shell, data: { state: "forbidden" } },
        };
    }

    const status = normalizeAppealStatus(ctx.query.status) ?? "PENDING";
    const actionType = normalizeAppealActionType(ctx.query.actionType);
    const appeals = await listAppeals({ status, actionType, limit: 150 });

    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                state: "ready",
                status,
                actionType,
                appeals: appeals.map((appeal) => ({
                    id: appeal.id,
                    actionType: appeal.actionType,
                    actionSubtype: appeal.actionSubtype,
                    referenceId: appeal.referenceId,
                    targetId: appeal.targetId,
                    contact: appeal.contact,
                    submittedById: appeal.submittedById,
                    status: appeal.status,
                    createdAt: appeal.createdAt,
                    summary:
                        appeal.message.length > 180
                            ? `${appeal.message.slice(0, 179)}...`
                            : appeal.message,
                })),
            },
        },
    };
};
