import Configuration from "@/Configuration";
import { createState } from "./sessionStore";

const DISCORD_API_BASE = "https://discord.com/api/v10";

export type TokenResponse = {
    access_token: string;
    token_type: string;
    expires_in: number;
    refresh_token: string;
    scope: string;
};

type DiscordUser = {
    id: string;
    username: string;
    avatar: string | null;
    discriminator: string | null;
    global_name: string | null;
};

type DiscordGuild = {
    id: string;
    name: string;
    icon: string | null;
    owner: boolean;
    permissions?: string;
};

const encodeFormBody = (body: Record<string, string>) =>
    new URLSearchParams(body).toString();

const parseScopes = () =>
    Configuration.auth.discord.scopes
        .split(/[,\s]+/)
        .map((scope) => scope.trim())
        .filter((scope) => scope.length > 0);

export const generateDiscordOAuthUrl = (redirectTo?: string | null) => {
    const state = createState(redirectTo);
    const scopes = parseScopes();
    const params = new URLSearchParams({
        client_id: Configuration.auth.discord.clientId,
        response_type: "code",
        redirect_uri: Configuration.auth.discord.redirectUri,
        scope: scopes.join(" "),
        state,
        prompt: "consent",
    });

    return {
        state,
        url: `https://discord.com/oauth2/authorize?${params.toString()}`,
    };
};

export const exchangeDiscordCode = async (code: string): Promise<TokenResponse> => {
    const scopes = parseScopes();
    const body = encodeFormBody({
        client_id: Configuration.auth.discord.clientId,
        client_secret: Configuration.auth.discord.clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: Configuration.auth.discord.redirectUri,
        scope: scopes.join(" "),
    });

    const response = await fetch(`${DISCORD_API_BASE}/oauth2/token`, {
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
    });

    if (!response.ok) {
        throw new Error(`Failed to exchange Discord code: ${response.status}`);
    }

    const tokenResponse = (await response.json()) as TokenResponse;
    return tokenResponse;
};

export const refreshDiscordToken = async (
    refreshToken: string
): Promise<TokenResponse> => {
    const body = encodeFormBody({
        client_id: Configuration.auth.discord.clientId,
        client_secret: Configuration.auth.discord.clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
    });
    const response = await fetch(`${DISCORD_API_BASE}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
    });
    if (!response.ok) {
        throw new Error(`Failed to refresh Discord token: ${response.status}`);
    }
    return (await response.json()) as TokenResponse;
};

export const fetchDiscordUser = async (accessToken: string) => {
    const response = await fetch(`${DISCORD_API_BASE}/users/@me`, {
        headers: {
            Authorization: `Bearer ${accessToken}`,
        },
    });

    if (!response.ok) {
        throw new Error(`Failed to fetch Discord user: ${response.status}`);
    }

    const user = (await response.json()) as DiscordUser;
    return user;
};

export const fetchDiscordGuilds = async (accessToken: string) => {
    const response = await fetch(`${DISCORD_API_BASE}/users/@me/guilds`, {
        headers: {
            Authorization: `Bearer ${accessToken}`,
        },
    });

    if (!response.ok) {
        throw new Error(`Failed to fetch Discord guilds: ${response.status}`);
    }

    const guilds = (await response.json()) as DiscordGuild[];
    return guilds;
};
