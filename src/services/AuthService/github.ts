import Configuration from "@/Configuration";
import { createState } from "./sessionStore";

const GITHUB_AUTH_BASE = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_USER_URL = "https://api.github.com/user";
const GITHUB_EMAILS_URL = "https://api.github.com/user/emails";
const GITHUB_USER_AGENT = "VinDevs-Astra/2.1";

export type GitHubTokenResponse = {
    access_token?: string;
    token_type?: string;
    scope?: string;
    error?: string;
    error_description?: string;
};

export type GitHubUserInfo = {
    id: number;
    login: string;
    name?: string | null;
    avatar_url?: string | null;
    html_url?: string | null;
    email?: string | null;
};

export type GitHubEmailInfo = {
    email: string;
    primary: boolean;
    verified: boolean;
    visibility: string | null;
};

const requireGitHubOAuthConfig = () => {
    const { clientId, clientSecret, redirectUri, scopes } = Configuration.auth.github;
    if (!clientId || !clientSecret || !redirectUri) {
        throw new Error("GitHub OAuth is not configured.");
    }
    return { clientId, clientSecret, redirectUri, scopes };
};

const encodeFormBody = (body: Record<string, string>) =>
    new URLSearchParams(body).toString();

export const generateGitHubOAuthUrl = (
    redirectTo = "/profile",
    sessionId?: string
) => {
    const config = requireGitHubOAuthConfig();
    const state = createState(redirectTo, sessionId);
    const params = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        scope: config.scopes,
        state,
    });

    return {
        state,
        url: `${GITHUB_AUTH_BASE}?${params.toString()}`,
    };
};

export const exchangeGitHubCode = async (code: string): Promise<GitHubTokenResponse> => {
    const config = requireGitHubOAuthConfig();
    const response = await fetch(GITHUB_TOKEN_URL, {
        method: "POST",
        headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": GITHUB_USER_AGENT,
        },
        body: encodeFormBody({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            code,
            redirect_uri: config.redirectUri,
        }),
    });

    if (!response.ok) {
        throw new Error(`Failed to exchange GitHub code: ${response.status}`);
    }

    const token = (await response.json()) as GitHubTokenResponse;
    if (!token.access_token || token.error) {
        throw new Error(token.error_description || token.error || "GitHub token missing.");
    }
    return token;
};

export const fetchGitHubUserInfo = async (accessToken: string) => {
    const response = await fetch(GITHUB_USER_URL, {
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${accessToken}`,
            "User-Agent": GITHUB_USER_AGENT,
            "X-GitHub-Api-Version": "2022-11-28",
        },
    });

    if (!response.ok) {
        throw new Error(`Failed to fetch GitHub profile: ${response.status}`);
    }

    return (await response.json()) as GitHubUserInfo;
};

export const fetchGitHubPrimaryEmail = async (accessToken: string) => {
    const response = await fetch(GITHUB_EMAILS_URL, {
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${accessToken}`,
            "User-Agent": GITHUB_USER_AGENT,
            "X-GitHub-Api-Version": "2022-11-28",
        },
    });

    if (!response.ok) {
        return null;
    }

    const emails = (await response.json()) as GitHubEmailInfo[];
    return emails.find((email) => email.primary) ?? null;
};
