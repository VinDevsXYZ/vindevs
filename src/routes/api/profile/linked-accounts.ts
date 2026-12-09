import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@utils/prisma";
import { sanitizeUserText } from "@/utils/textFilter";

const PROVIDERS = new Set(["github", "google", "roblox"]);

const normalizeProvider = (value: unknown) => {
    const provider = typeof value === "string" ? value.trim().toLowerCase() : "";
    return PROVIDERS.has(provider) ? provider : null;
};

const normalizeAccountUrl = (provider: string, value: unknown) => {
    const raw = typeof value === "string" ? value.trim().slice(0, 500) : "";
    if (!raw) return null;

    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
        const url = new URL(withProtocol);
        const host = url.hostname.replace(/^www\./, "").toLowerCase();
        const allowed =
            provider === "github"
                ? host === "github.com"
                : provider === "google"
                  ? host === "google.com" ||
                    host.endsWith(".google.com") ||
                    host === "drive.google.com" ||
                    host === "docs.google.com"
                  : host === "roblox.com" || host.endsWith(".roblox.com");
        if (!allowed) return null;
        url.protocol = "https:";
        return url.toString();
    } catch {
        return null;
    }
};

const normalizeConnectedAccounts = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const result: Record<string, Record<string, unknown> & { url: string; label: string; linkedAt: string }> = {};
    for (const [provider, account] of Object.entries(value as Record<string, any>)) {
        if (!PROVIDERS.has(provider)) continue;
        if (typeof account?.url !== "string") continue;
        result[provider] = {
            ...account,
            url: account.url,
            label: typeof account.label === "string" ? account.label : provider,
            linkedAt:
                typeof account.linkedAt === "string"
                    ? account.linkedAt
                    : new Date().toISOString(),
        };
    }
    return result;
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const provider = normalizeProvider(req.body?.provider);
    const action = typeof req.body?.action === "string" ? req.body.action : "link";
    if (!provider) {
        return res.status(400).json({ success: false, error: "Unsupported account provider." });
    }
    if ((provider === "google" || provider === "github") && action !== "unlink") {
        return res.status(400).json({
            success: false,
            error:
                provider === "github"
                    ? "Connect GitHub with GitHub sign-in."
                    : "Connect Google with Google sign-in.",
        });
    }

    try {
        const profile = await Prisma.userProfile.upsert({
            where: { discordId: session.user.id },
            create: { discordId: session.user.id },
            update: {},
        });
        const accounts = normalizeConnectedAccounts(
            (profile as { connectedAccounts?: unknown }).connectedAccounts
        );

        if (action === "unlink") {
            if (
                (provider === "google" || provider === "github") &&
                session.authProvider === provider
            ) {
                return res.status(409).json({
                    success: false,
                    error: `Sign in with another provider before disconnecting ${provider}.`,
                });
            }
            delete accounts[provider];
        } else {
            if (provider === "roblox") {
                if (!profile.robloxId) {
                    return res.status(400).json({
                        success: false,
                        error: "Link Roblox through verification first.",
                    });
                }
                accounts.roblox = {
                    url: `https://www.roblox.com/users/${profile.robloxId}/profile`,
                    label: `Roblox ${profile.robloxId}`,
                    linkedAt: new Date().toISOString(),
                };
            } else {
                const url = normalizeAccountUrl(provider, req.body?.url);
                if (!url) {
                    return res.status(400).json({
                        success: false,
                        error:
                            provider === "github"
                                ? "Connect GitHub with GitHub sign-in."
                                : "Enter a valid Google Drive, Docs, or profile URL.",
                    });
                }
                const label = sanitizeUserText(String(req.body?.label ?? "")).trim();
                accounts[provider] = {
                    url,
                    label: label || new URL(url).hostname.replace(/^www\./, ""),
                    linkedAt: new Date().toISOString(),
                };
            }
        }

        if (action === "unlink" && (provider === "google" || provider === "github")) {
            await Prisma.$transaction([
                Prisma.userProfile.update({
                    where: { discordId: session.user.id },
                    data: { connectedAccounts: accounts as any },
                }),
                (Prisma as any).authIdentity.deleteMany({
                    where: { userId: session.user.id, provider },
                }),
            ]);
        } else {
            await Prisma.userProfile.update({
                where: { discordId: session.user.id },
                data: { connectedAccounts: accounts as any },
            });
        }

        return res.json({ success: true, accounts });
    } catch (error) {
        console.error("Failed to update linked account:", error);
        return res.status(500).json({ success: false, error: "Failed to update linked account." });
    }
}
