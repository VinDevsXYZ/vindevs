// View model for /staff/dreamers-companion — the companion bot's setup page.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// THE RUNTIME GATE IS REPORTED IN PIECES, NOT AS ONE BOOLEAN. "The bot is off"
// is useless to whoever has to turn it on: it could be the environment flag,
// the client mode, the instance lock or a bot that simply has not finished
// connecting. Each is a different fix, so each is its own field and the page
// names the one that is actually blocking.
//
// `initializeDreamersCompanionDedicatedClient` runs here rather than on the
// route because the gate below is only meaningful once it has. It is
// idempotent — it returns the existing client when one is ready and awaits the
// in-flight login otherwise — so calling it on every read costs nothing.
//
// Secret-guild membership is read from DISCORD, through the viewer's own OAuth
// token, not from anything we store: the question is whether Discord itself
// would let this person manage channels there. A failed lookup resolves to
// "no" and is logged, never silently treated as a pass.

import { fetchDiscordGuilds } from "@/services/AuthService/discord";
import {
    DREAMERS_SECRET_GUILD_ID,
    getDreamersCompanionRuntimeGate,
    initializeDreamersCompanionDedicatedClient,
    isDreamersCompanionDedicatedClientMode,
} from "@/services/DreamersCompanionService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { hasManageChannels } from "../_discord";
import type { ViewLoader, ViewResult } from "../_types";

export type DreamersCompanionViewData = {
    /** Administration department — the right to change any of this. */
    canConfigure: boolean;
    secretGuildId: string;
    /** Discord says this person may manage channels in the secret guild. */
    hasSecretGuildManageChannels: boolean;
    /** The runtime gate, in pieces, so the page can name the blocker. */
    runtimeEnabled: boolean;
    envGateEnabled: boolean;
    clientGate: ReturnType<typeof getDreamersCompanionRuntimeGate>["clientGate"];
    instanceGate: ReturnType<
        typeof getDreamersCompanionRuntimeGate
    >["instanceGate"];
    botReady: boolean;
    usingDedicatedClient: boolean;
};

export const load: ViewLoader<DreamersCompanionViewData> = async (
    ctx,
): Promise<ViewResult<DreamersCompanionViewData>> => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: "/login/start?next=/staff/dreamers-companion",
        };
    }
    const session = ctx.session;

    const access = await resolveStaffAccessSnapshot(session.user.id);

    let secretGuildMembership: Awaited<
        ReturnType<typeof fetchDiscordGuilds>
    >[number] | null = null;
    try {
        const oauthGuilds = await fetchDiscordGuilds(session.accessToken);
        secretGuildMembership =
            oauthGuilds.find(
                (guild) => guild.id === DREAMERS_SECRET_GUILD_ID,
            ) ?? null;
    } catch (error) {
        console.warn(
            "Failed to verify secret guild membership for Dreamer setup:",
            error,
        );
    }

    await initializeDreamersCompanionDedicatedClient();
    const runtimeGate = getDreamersCompanionRuntimeGate();

    return {
        kind: "view",
        envelope: {
            shell: {
                title: "A Dreamer's Companion",
                navActive: "/staff/apps",
                sessionUser: ctx.sessionUser,
                showStaffNav: true,
                staffAccess: access,
            },
            data: {
                canConfigure: hasDepartment(access, "administration"),
                secretGuildId: DREAMERS_SECRET_GUILD_ID,
                hasSecretGuildManageChannels: Boolean(
                    secretGuildMembership &&
                        hasManageChannels(secretGuildMembership.permissions),
                ),
                runtimeEnabled: runtimeGate.runtimeEnabled,
                envGateEnabled: runtimeGate.envEnabled,
                clientGate: runtimeGate.clientGate,
                instanceGate: runtimeGate.instanceGate,
                botReady: runtimeGate.botReady,
                usingDedicatedClient: isDreamersCompanionDedicatedClientMode(),
            },
        },
    };
};

export default load;
