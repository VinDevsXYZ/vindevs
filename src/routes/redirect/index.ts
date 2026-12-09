import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadRedirectHub } from "@/views/redirect/index";
import {
    renderPage,
} from "@utils/render";
import Configuration from "@/Configuration";
import { RobloxAuthScopes } from "@/services/ProfileService/Link/authClient";
import { FetchAuthSession } from "@/services/ProfileService/Link/modules/FetchAuthSession";
import { VerifyAuthSession } from "@/services/ProfileService/Link/modules/VerifyAuthSession";
import { UpdateAuthStatus } from "@/services/ProfileService/Link/modules/UpdateAuthStatus";
import { UpdateRoles } from "@/services/ProfileService/Link/modules/UpdateRoles";
import { queueVerificationLogBroadcast } from "@/services/VerificationLogService";

export async function GET(req: Request, res: Response) {
    const { code: returnedCode, state: returnedState } = req.query;
    const baseUrl = Configuration.webApp.baseUrl.replace(/\/+$/, "");
    const redirectToVerify = (status: string) =>
        `${baseUrl}/verify/complete?status=${encodeURIComponent(status)}`;

    if (returnedCode && returnedState) {
        const stateId = String(returnedState);
        const looksLikeWebState = stateId.startsWith("web-");

        const authSession =
            (await FetchAuthSession(stateId, true)) ??
            (await FetchAuthSession(stateId));
        const isWebSession = authSession?.stateId
            ? authSession.stateId.startsWith("web-")
            : looksLikeWebState;

        if (!authSession) {
            if (isWebSession) {
                return res.redirect(redirectToVerify("invalid"));
            }
            return res.status(400).json({
                success: false,
                error: "Invalid auth session.",
            });
        }

        if (authSession.stateStatus === "Complete" && authSession.robloxId) {
            if (isWebSession) {
                return res.redirect(redirectToVerify("success"));
            }
            return res.redirect("https://www.vindevs.xyz/marketplace");
        }

        const authSessionDetails = await VerifyAuthSession(
            String(returnedCode),
            authSession.authCode,
        );
        const ipAddress = req.headers["cf-connecting-ip"];

        if (!authSessionDetails) {
            if (isWebSession) {
                return res.redirect(redirectToVerify("verify_failed"));
            }
            return res.status(500).json({
                success: false,
                error: "Session not found.",
            });
        }

        if (authSession.discordId === "roblox_staff") {
            return res.json({
                message:
                    "This is for debugging purposes only, for Roblox Moderators.",
                message2:
                    "We only store Roblox ID, and Discord ID information to link user's Discord accounts with their Roblox ones.",
                message3:
                    "As you can check, the scopes only allow access to read the Roblox user's profile information.",
                scopes: RobloxAuthScopes,
                discord_id: authSession.discordId,
                roblox_id: authSessionDetails.id,
                raw_roblox_data: authSessionDetails,
            });
        }

        const updatedProfile = await UpdateAuthStatus(
            authSession.discordId,
            authSessionDetails.id,
            String(ipAddress ?? ""),
            authSession.stateId,
        );

        if (!updatedProfile.updatedLink || !updatedProfile.updatedProfile) {
            if (isWebSession) {
                return res.redirect(redirectToVerify("profile_update_failed"));
            }
            return res.status(500).json({
                success: false,
                error: "Failed to update profile.",
            });
        }

        const dispatchVerificationLogs = (
            roleUpdates: Awaited<ReturnType<typeof UpdateRoles>>,
        ) =>
            queueVerificationLogBroadcast({
                discordId: authSession.discordId,
                robloxId: authSessionDetails.id,
                robloxUsername: authSessionDetails.username,
                robloxDisplayName: authSessionDetails.display_name,
                guildIds: roleUpdates?.map((entry) => entry.guildId) ?? [],
                roleSyncResults: roleUpdates,
                source: "Automatic",
            }).catch((error) => {
                console.error(
                    "Failed to send verification log entries:",
                    error,
                );
            });

        const roleSync = UpdateRoles(authSession.discordId, undefined, {
            allowDuringFailover: true,
        });

        if (isWebSession) {
            void roleSync.then(dispatchVerificationLogs).catch((error) => {
                console.error(
                    "Failed to sync roles after verification:",
                    error,
                );
            });
            return res.redirect(redirectToVerify("success"));
        }

        const roleUpdates = await roleSync;
        void dispatchVerificationLogs(roleUpdates);

        return res.redirect("https://www.vindevs.xyz/marketplace");
    }

    // Past the OAuth branch, this is the static hub; its model lives in
    // src/views/redirect/index.ts.
    const result = await loadRedirectHub(buildViewContext(req));
    if (result.kind !== "view") {
        return res.status(500).send("Redirect hub unavailable.");
    }
    const { shell } = result.envelope;
    const body = [
        `<section class="redirect-hub">`,
        `<div class="hero">`,
        `<p class="subtle">VinDevs Account Linking</p>`,
        `<h1>Choose a Redirect Destination</h1>`,
        `<p>Use this hub when a platform requests a generic redirect URL. Pick the provider below to continue linking your account.</p>`,
        `</div>`,
        `<div class="card-grid">`,
        `<article class="card">`,
        `<h2>Roblox OAuth</h2>`,
        `<p>Completes Roblox Open Cloud authorization so we can verify your Roblox account and sync Discord roles.</p>`,
        `<a class="ghost-button" href="/marketplace">Continue to marketplace</a>`,
        `</article>`,
        `<article class="card">`,
        `<h2>Need help?</h2>`,
        `<p>If you were directed here by mistake, return to Discord and run /link again or open a staff ticket.</p>`,
        `<a class="ghost-button" href="https://www.vindevs.xyz">Return to the VinDevs site</a>`,
        `</article>`,
        `</div>`,
        `</section>`,
    ].join("\n");

    return res.send(renderPage({ ...shell, body }));
}
