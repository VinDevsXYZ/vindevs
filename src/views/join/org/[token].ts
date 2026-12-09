import { createCsrfToken } from "@/services/AuthService/csrf";
import { findInviteByRawToken } from "@/services/OrganizationService";
import { vinAuthShell } from "../../vinauth/_shell";
import type { ViewLoader } from "../../_types";

type InviteStatus = "invalid" | "used" | "expired";
export type JoinOrgData =
    | { state: InviteStatus }
    | { state: "sign_in"; orgName: string; redirect: string }
    | {
          state: "accept";
          orgName: string;
          role: string;
          action: string;
          csrfToken: string;
      };

export const load: ViewLoader<JoinOrgData> = async (ctx) => {
    const token = ctx.params.token ?? "";
    const invite = await findInviteByRawToken(token);
    const shell = vinAuthShell(ctx, "Invite");
    const cacheControl = "no-store, private";
    const invalidState = !invite
        ? "invalid"
        : invite.acceptedAt
          ? "used"
          : new Date(invite.expiresAt).getTime() < Date.now()
            ? "expired"
            : null;
    if (invalidState || !invite) {
        return {
            kind: "view",
            status: 400,
            cacheControl,
            envelope: { shell, data: { state: invalidState ?? "invalid" } },
        };
    }

    const orgName = invite.organization?.name ?? "an organization";
    const route = `/join/org/${encodeURIComponent(token)}`;
    const data: JoinOrgData = ctx.session
        ? {
              state: "accept",
              orgName,
              role: invite.role,
              action: route,
              csrfToken: createCsrfToken(ctx.session.id),
          }
        : { state: "sign_in", orgName, redirect: route };
    return { kind: "view", cacheControl, envelope: { shell, data } };
};
