import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import { fetchUserProfile } from "@/services/secondProfileService";
import { fetchRobloxUser } from "@/services/ProfileService/Profiles/Manager";
import { normalizeRobloxAuthorizationUrl } from "@/services/ProfileService/Link/authClient";

const preferWebSession = (
    sessions: Array<{ stateId: string; authLink: string }>
) => {
    if (!sessions.length) return null;
    const webSession = sessions.find((record) =>
        record.stateId.startsWith("web-")
    );
    return webSession ?? sessions[0];
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    try {
        const [profile, pendingSessions] = await Promise.all([
            fetchUserProfile(session.user.id),
            Prisma.linkingSession.findMany({
                where: {
                    discordId: session.user.id,
                    stateStatus: "Waiting",
                },
                select: {
                    stateId: true,
                    authLink: true,
                },
            }),
        ]);

        const activeSession = preferWebSession(pendingSessions);

        let robloxSummary: {
            id: string;
            username?: string | null;
            displayName?: string | null;
        } | null = null;

        if (profile.robloxId) {
            const robloxProfile = await fetchRobloxUser(profile.robloxId);
            const safeProfile = robloxProfile as any;
            robloxSummary = {
                id: profile.robloxId,
                username: safeProfile?.username ?? safeProfile?.name ?? null,
                displayName:
                    safeProfile?.displayName ??
                    safeProfile?.username ??
                    safeProfile?.name ??
                    null,
            };
        }

        const linked = Boolean(profile.robloxId);

        return res.json({
            success: true,
            status: linked ? "linked" : activeSession ? "pending" : "unlinked",
            linked,
            profile: robloxSummary,
            session: activeSession
                ? {
                      stateId: activeSession.stateId,
                      authLink: normalizeRobloxAuthorizationUrl(
                          activeSession.authLink
                      ),
                  }
                : null,
        });
    } catch (error) {
        console.error("Failed to resolve link status:", error);
        return res.status(500).json({
            success: false,
            error: "Failed to load verification status.",
        });
    }
}
