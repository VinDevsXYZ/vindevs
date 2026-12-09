import type { Request, Response } from "express";
import fs from "fs";
import { pipeline } from "stream";
import { promisify } from "util";
import { resolveMarketplaceDiscordSession } from "@/services/AuthService/marketplaceAccess";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@/utils/prisma";
import { getR2Object } from "@/services/StorageService/r2";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

const streamPipeline = promisify(pipeline);

const extractR2Key = (storagePath: string) => {
    if (!storagePath.startsWith("r2://")) return null;
    return storagePath.replace(/^r2:\/\//, "");
};

export async function GET(req: Request, res: Response) {
    const session = await resolveMarketplaceDiscordSession(req, res);
    if (!session) return;

    const fileId = req.params.fileId;
    if (!fileId) {
        return res.status(404).send("Not found.");
    }

    const file = await Prisma.assetFile.findUnique({
        where: { id: fileId },
        include: {
            listing: true,
        },
    });
    if (!file) {
        return res.status(404).send("Not found.");
    }

    const access = await resolveStaffAccessSnapshot(session.user.id);
    const hasDisputeAccess =
        hasDepartment(access, "marketplace") ||
        hasDepartment(access, "scam_investigation");
    const isStaff =
        canManageVinDevsStaff(session.user.id) || hasDisputeAccess;
    const isSeller = file.listing?.sellerId === session.user.id;
    const hasPurchase = await Prisma.assetPurchase.findFirst({
        where: {
            listingId: file.listingId,
            buyerId: session.user.id,
            status: { in: ["HELD", "RELEASED"] },
        },
    });
    const staffDisputeAccess = isStaff && hasDisputeAccess
        ? await Prisma.assetPurchase.findFirst({
              where: {
                  listingId: file.listingId,
                  status: "DISPUTED",
              },
          })
        : null;

    if (!isSeller && !hasPurchase && !staffDisputeAccess) {
        return res.status(403).send("Access denied.");
    }

    try {
        const r2Key = extractR2Key(file.storagePath);
        if (r2Key) {
            const object = await getR2Object(r2Key);
            res.setHeader("content-type", file.mimeType);
            res.setHeader("content-disposition", `attachment; filename="${file.originalName}"`);
            await streamPipeline(object.stream, res);
            return;
        }

        if (!fs.existsSync(file.storagePath)) {
            return res.status(404).send("Not found.");
        }
        res.setHeader("content-type", file.mimeType);
        res.setHeader("content-disposition", `attachment; filename="${file.originalName}"`);
        await streamPipeline(fs.createReadStream(file.storagePath), res);
    } catch (error) {
        console.error("Failed to stream asset file:", error);
        return res.status(500).send("Failed to download asset.");
    }
}
