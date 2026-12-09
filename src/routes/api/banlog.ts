import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@/utils/prisma";
import {
    createBanlogEntry,
    publishBanlogEntry,
    splitIdentifierList,
    splitInvestigationList,
} from "@/services/BanlogService";
import { canManageBanlogs } from "@/services/BanlogService/access";

const asString = (value: unknown) =>
    typeof value === "string" ? value.trim() : "";

const asStringList = (value: unknown) => {
    if (Array.isArray(value)) {
        return value
            .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
            .filter(Boolean);
    }
    if (typeof value === "string") return splitInvestigationList(value);
    return [];
};

export async function GET(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const query = asString(req.query.q);
    const status = asString(req.query.status).toUpperCase();
    const severity = asString(req.query.severity).toUpperCase();
    const limit = Math.min(
        100,
        Math.max(1, Number.parseInt(asString(req.query.limit) || "50", 10)),
    );

    const entries = await Prisma.banlogEntry.findMany({
        where: {
            ...(status ? { status } : {}),
            ...(severity ? { severity } : {}),
            ...(query
                ? {
                      OR: [
                          {
                              targetId: {
                                  contains: query,
                                  mode: "insensitive",
                              },
                          },
                          { reason: { contains: query, mode: "insensitive" } },
                          {
                              classification: {
                                  contains: query,
                                  mode: "insensitive",
                              },
                          },
                          {
                              suspectDiscordIds: {
                                  has: query,
                              },
                          },
                          {
                              suspectRobloxIds: {
                                  has: query,
                              },
                          },
                      ],
                  }
                : {}),
        } as any,
        orderBy: { createdAt: "desc" },
        take: limit,
    });

    return res.json({ success: true, entries });
}

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    // Filing a banlog is a scam-investigator action, not open to any logged-in
    // user. (Investigators file these; the site is the intended entry point.)
    if (!(await canManageBanlogs(session.user.id))) {
        return res.status(403).json({
            success: false,
            error: "You do not have permission to file banlogs.",
        });
    }

    const body = req.body ?? {};
    const targetId = asString(body.targetId);
    const reason = asString(body.reason);
    if (!targetId || !reason) {
        return res.status(400).json({
            success: false,
            error: "Missing required fields: targetId, reason.",
        });
    }

    const { entry, normalized } = await createBanlogEntry({
        targetId,
        reason,
        createdById: session.user.id,
        guildId: asString(body.guildId) || null,
        infractionId: asString(body.infractionId) || null,
        suspectDiscordIds: asStringList(body.suspectDiscordIds).length
            ? asStringList(body.suspectDiscordIds)
            : splitIdentifierList(targetId),
        suspectRobloxIds: asStringList(body.suspectRobloxIds),
        suspectUsernames: asStringList(body.suspectUsernames),
        victimDiscordIds: asStringList(body.victimDiscordIds),
        relatedCaseIds: asStringList(body.relatedCaseIds),
        evidenceLinks: asStringList(body.evidenceLinks),
        evidenceAttachments: asStringList(body.evidenceAttachments),
        classification: asString(body.classification) || null,
        platforms: asStringList(body.platforms),
        amountLost: asString(body.amountLost) || null,
        status: asString(body.status) || null,
        severity: asString(body.severity) || null,
        evidenceQuality: asString(body.evidenceQuality) || null,
        actionsTaken: asStringList(body.actionsTaken),
        nextSteps: asStringList(body.nextSteps),
        resolution: asString(body.resolution) || null,
        caseNotes: asString(body.caseNotes) || null,
    });

    const messageUrl =
        body.publish === false
            ? null
            : await publishBanlogEntry(entry, normalized.guildId).catch(
                  (error) => {
                      console.error(
                          "Failed to publish banlog to scamlog channel:",
                          error,
                      );
                      return null;
                  },
              );

    return res.json({
        success: true,
        entryId: entry.id,
        messageUrl,
        riskScore: normalized.riskScore,
        riskSignals: normalized.riskSignals,
    });
}
