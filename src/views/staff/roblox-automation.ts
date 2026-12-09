import { createCsrfToken } from "@/services/AuthService/csrf";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    formatMissingRobloxAutomationPermissions,
    getRobloxAutomationStatus,
} from "@/services/Payments/robloxAutomation";
import type { ViewLoader } from "../_types";

const asRecord = (entry: unknown) =>
    entry && typeof entry === "object"
        ? (entry as Record<string, unknown>)
        : {};

const readCredentialSummary = async () => {
    const status = await getRobloxAutomationStatus();
    const snapshot = status.permissionSnapshot;
    const required = Array.isArray(snapshot?.required) ? snapshot.required : [];
    const scopes = snapshot?.scopes ?? status.scopes;

    return {
        enabled: status.enabled,
        configured: status.configured,
        automationReady: status.automationReady,
        liveAutomationEnabled: status.liveAutomationEnabled,
        rotationState: status.rotationState,
        daysUntilRotation: status.daysUntilRotation,
        accountLabel: status.accountLabel,
        keyFingerprint: status.keyFingerprint,
        updatedAt: status.updatedAt,
        validatedAt: status.validatedAt,
        rotationDueAt: status.rotationDueAt,
        authorizedUserId: status.authorizedUserId,
        dedicatedEncryption: status.encryption.dedicated,
        missingPermissionText: snapshot
            ? formatMissingRobloxAutomationPermissions(snapshot)
            : "",
        required: required.map((entry) => {
            const item = asRecord(entry);
            return {
                label: String(item.label ?? item.scopeName ?? "Permission"),
                present: Boolean(item.present),
                scopeName: String(item.scopeName ?? ""),
                operation: String(item.operation ?? ""),
                universeId: item.universeId ? String(item.universeId) : null,
            };
        }),
        scopes: Array.isArray(scopes)
            ? scopes.slice(0, 8).map((scope) => {
                  const item = asRecord(scope);
                  return {
                      name: typeof item.name === "string" ? item.name : "Scope",
                      operations: Array.isArray(item.operations)
                          ? item.operations.join(", ")
                          : null,
                      resources:
                          typeof item.resources === "string"
                              ? item.resources
                              : Object.entries(item)
                                    .filter(
                                        ([key]) =>
                                            key !== "name" &&
                                            key !== "operations" &&
                                            key !== "raw",
                                    )
                                    .map(
                                        ([key, value]) =>
                                            `${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`,
                                    )
                                    .join(" - "),
                  };
              })
            : [],
        previousKeys: [...status.previousKeys]
            .reverse()
            .slice(0, 6)
            .map((entry) => {
                const item = asRecord(entry);
                return {
                    keyFingerprint: String(item.keyFingerprint ?? "unknown"),
                    replacedAt: item.replacedAt,
                };
            }),
    };
};

type StaffRobloxAutomationData =
    | { state: "forbidden" }
    | {
          state: "ready";
          csrfToken: string;
          status: Awaited<ReturnType<typeof readCredentialSummary>>;
      };

export const load: ViewLoader<StaffRobloxAutomationData> = async (ctx) => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: `/login/start?redirect=${encodeURIComponent("/staff/roblox-automation")}`,
        };
    }
    if (!canManageVinDevsStaff(ctx.session.user.id)) {
        return {
            kind: "view",
            status: 403,
            envelope: {
                shell: {
                    title: "Roblox automation",
                    navActive: "/staff",
                    sessionUser: ctx.sessionUser,
                },
                data: { state: "forbidden" },
            },
        };
    }

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Roblox automation setup",
                description:
                    "Secure Open Cloud key setup and rotation for Roblox gamepass automation.",
                navActive: "/staff/roblox-automation",
                bodyClassName: "staff-roblox-automation-page",
                sessionUser: ctx.sessionUser,
            },
            data: {
                state: "ready",
                csrfToken: createCsrfToken(ctx.session.id),
                status: await readCredentialSummary(),
            },
        },
    };
};
