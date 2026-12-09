// Type Defintions
import type { Request, Response } from "express";

// Dependencies
import { CreateAuthSession } from "@/services/ProfileService/Link/modules/CreateAuthSession";
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";

// Config
const isEnabled = true;

// Export GET Route
export async function GET(req: Request, res: Response) {
    if (!isEnabled) {
        return res.sendStatus(403);
    }

    // Get Auth Session
    const authProfile = await fetchProfile("roblox_staff");
    const authSession = await CreateAuthSession("roblox_staff");
    if (!authSession) {
        return res.status(500).json({
            success: false,
            error: "Failed to generate authentication session.",
        });
    }

    // Return Response
    return res.redirect(authSession.authLink);
}
