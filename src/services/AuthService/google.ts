import Configuration from "@/Configuration";
import { createState } from "./sessionStore";

const GOOGLE_AUTH_BASE = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export type GoogleTokenResponse = {
    access_token: string;
    expires_in: number;
    id_token?: string;
    refresh_token?: string;
    scope: string;
    token_type: string;
};

export type GoogleUserInfo = {
    sub: string;
    name?: string;
    given_name?: string;
    family_name?: string;
    picture?: string;
    email?: string;
    email_verified?: boolean;
};

const encodeFormBody = (body: Record<string, string>) =>
    new URLSearchParams(body).toString();

const requireGoogleOAuthConfig = () => {
    const { clientId, clientSecret, redirectUri, scopes } = Configuration.auth.google;
    if (!clientId || !clientSecret || !redirectUri) {
        throw new Error("Google OAuth is not configured.");
    }
    return { clientId, clientSecret, redirectUri, scopes };
};

export const generateGoogleOAuthUrl = (
    redirectTo = "/profile",
    sessionId?: string
) => {
    const config = requireGoogleOAuthConfig();
    const state = createState(redirectTo, sessionId);
    const params = new URLSearchParams({
        client_id: config.clientId,
        response_type: "code",
        redirect_uri: config.redirectUri,
        scope: config.scopes,
        state,
        access_type: "offline",
        include_granted_scopes: "true",
        prompt: "consent",
    });

    return {
        state,
        url: `${GOOGLE_AUTH_BASE}?${params.toString()}`,
    };
};

export const exchangeGoogleCode = async (code: string): Promise<GoogleTokenResponse> => {
    const config = requireGoogleOAuthConfig();
    const response = await fetch(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body: encodeFormBody({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            grant_type: "authorization_code",
            code,
            redirect_uri: config.redirectUri,
        }),
    });

    if (!response.ok) {
        throw new Error(`Failed to exchange Google code: ${response.status}`);
    }

    return (await response.json()) as GoogleTokenResponse;
};

export const fetchGoogleUserInfo = async (accessToken: string) => {
    const response = await fetch(GOOGLE_USERINFO_URL, {
        headers: {
            Authorization: `Bearer ${accessToken}`,
        },
    });

    if (!response.ok) {
        throw new Error(`Failed to fetch Google profile: ${response.status}`);
    }

    return (await response.json()) as GoogleUserInfo;
};
