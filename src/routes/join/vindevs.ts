import type { Request, Response } from "express";
import Configuration from "@/Configuration";

const isSafeDiscordInvite = (value: string | null) => {
    if (!value) return false;
    try {
        const url = new URL(value);
        const hostname = url.hostname.toLowerCase();
        return (
            hostname === "discord.gg" ||
            hostname === "discord.com" ||
            hostname === "www.discord.com"
        );
    } catch {
        return false;
    }
};

export async function GET(req: Request, res: Response) {
    const configuredInvite = Configuration.discordApp.invites.vinDevs;
    if (isSafeDiscordInvite(configuredInvite)) {
        return res.redirect(configuredInvite as string);
    }

    return res.redirect("https://discord.gg/fdAHV2cGaC");
}
