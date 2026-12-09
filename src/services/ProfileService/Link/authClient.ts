import Configuration from "@/Configuration";

export const RobloxAuthScopes = ["openid", "profile"];
// ROBLOX_OAUTH_REDIRECT_BASE lets local dev point the callback at a real domain
// (e.g. https://www.vindevs.xyz) so Roblox accepts the redirect_uri while the rest
// of the server runs on 127.x.x.x.
const configuredWebApiBaseUrl = (
    process.env.ROBLOX_OAUTH_REDIRECT_BASE || Configuration.webApp.api.baseUrl
).replace(/\/+$/, "");
const normalizeRobloxRedirectBase = (baseUrl: string) => {
    if (/^https?:\/\/(?:127\.|localhost(?::|\/|$))/i.test(baseUrl)) {
        return "https://www.vindevs.xyz";
    }
    if (/^https:\/\/vindevs\.xyz$/i.test(baseUrl)) {
        return "https://www.vindevs.xyz";
    }
    return baseUrl;
};
const webApiBaseUrl = normalizeRobloxRedirectBase(configuredWebApiBaseUrl);
export const RobloxAuthRedirect = `${webApiBaseUrl}/redirect`;

export const normalizeRobloxAuthorizationUrl = (authLink: string | URL) => {
    try {
        const url = new URL(String(authLink));
        const isRobloxAuthorizeUrl =
            url.hostname === "authorize.roblox.com" ||
            (url.hostname === "apis.roblox.com" &&
                url.pathname === "/oauth/v1/authorize");
        if (isRobloxAuthorizeUrl) {
            url.protocol = "https:";
            url.hostname = "apis.roblox.com";
            url.pathname = "/oauth/v1/authorize";
            url.searchParams.set("redirect_uri", RobloxAuthRedirect);
            url.searchParams.delete("step");
        }
        return url.toString();
    } catch {
        return String(authLink);
    }
};

export const getRobloxAuthObject = async () => {
    const { Roblox } = await import("arctic");
    return new Roblox(
        Configuration.thirdParty.robloxApp.clientId,
        Configuration.thirdParty.robloxApp.clientSecret,
        RobloxAuthRedirect
    );
};

export const generateAuthState = async () => {
    const { generateState } = await import("arctic");
    return generateState();
};

export const generateAuthCodeVerifier = async () => {
    const { generateCodeVerifier } = await import("arctic");
    return generateCodeVerifier();
};

export const decodeRobloxIdToken = async (idToken: string) => {
    const { decodeIdToken } = await import("arctic");
    return decodeIdToken(idToken);
};

export const AuthState = {
    Waiting: "Waiting",
    Complete: "Complete",
};
