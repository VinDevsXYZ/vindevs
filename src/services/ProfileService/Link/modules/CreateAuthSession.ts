/* Dependencies */
import { Prisma } from "@utils/prisma";

/* Roblox Auth Variables */
import {
    RobloxAuthScopes,
    getRobloxAuthObject,
    generateAuthState,
    generateAuthCodeVerifier,
    AuthState,
    normalizeRobloxAuthorizationUrl,
} from "../authClient";

type CreateAuthSessionOptions = {
    context?: "discord" | "web";
};

type LinkAuthSessionRecord = {
    stateId: string;
    stateStatus: string;
    discordId: string;
    robloxId: string | null;
    authCode: string;
    authLink: string;
};

type CreateAuthSessionResult = {
    authLink: string;
    databaseEntry: LinkAuthSessionRecord;
};

const isUsableAuthorizationUrl = (authLink: string) => {
    try {
        const url = new URL(authLink);
        return url.protocol === "https:" && Boolean(url.hostname);
    } catch {
        return false;
    }
};

/**
 * Will create a new authentication session to link a Discord account with a Roblox account.
 * @param {string} userid The Discord UserID to create the authentication session for.
 * @param {CreateAuthSessionOptions} options Optional context (web initiations need separate sessions).
 */
export const CreateAuthSession = async (
    userid: string,
    options?: CreateAuthSessionOptions,
): Promise<CreateAuthSessionResult | null> => {
    try {
        const context = options?.context ?? "discord";
        const statePrefix = context === "web" ? "web-" : "";
        const existingSession = await Prisma.linkingSession.findFirst({
            where: {
                discordId: userid,
                stateStatus: AuthState.Waiting,
                ...(context === "web"
                    ? {
                          stateId: {
                              startsWith: "web-",
                          },
                      }
                    : {
                          NOT: {
                              stateId: {
                                  startsWith: "web-",
                              },
                          },
                      }),
            },
            select: {
                stateId: true,
                authLink: true,
                discordId: true,
                robloxId: true,
                authCode: true,
                stateStatus: true,
            },
        });
        if (existingSession) {
            const normalizedAuthLink = normalizeRobloxAuthorizationUrl(
                existingSession.authLink,
            );
            if (!isUsableAuthorizationUrl(normalizedAuthLink)) {
                await Prisma.linkingSession
                    .delete({
                        where: {
                            stateId: existingSession.stateId,
                        },
                    })
                    .catch(() => null);
            } else if (normalizedAuthLink !== existingSession.authLink) {
                await Prisma.linkingSession
                    .update({
                        where: {
                            stateId: existingSession.stateId,
                        },
                        data: {
                            authLink: normalizedAuthLink,
                        },
                    })
                    .catch(() => null);
                return {
                    authLink: normalizedAuthLink,
                    databaseEntry: {
                        ...existingSession,
                        authLink: normalizedAuthLink,
                    },
                };
            } else {
                return {
                    authLink: normalizedAuthLink,
                    databaseEntry: existingSession,
                };
            }
        }

        // Generate Auth Tokens
        const authenticationState = `${statePrefix}${await generateAuthState()}`;
        const authenticationCode = await generateAuthCodeVerifier();

        // Variables
        // Create Auth Link
        const RobloxAuthObject = await getRobloxAuthObject();
        const authenticationLink = RobloxAuthObject.createAuthorizationURL(
            authenticationState,
            authenticationCode,
            RobloxAuthScopes,
        );
        const normalizedAuthenticationLink =
            normalizeRobloxAuthorizationUrl(authenticationLink);

        // Create Database Entry
        const databaseEntry = await Prisma.linkingSession.create({
            data: {
                stateId: authenticationState,
                stateStatus: AuthState.Waiting,

                discordId: userid,

                authCode: authenticationCode,
                authLink: normalizedAuthenticationLink,
            },
        });

        // Return Data
        return {
            authLink: databaseEntry.authLink,
            databaseEntry,
        };
    } catch (e) {
        console.error("Error creating auth session:", e);
        return null;
    }
};
