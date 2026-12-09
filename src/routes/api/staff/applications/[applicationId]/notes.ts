import type { Request, Response } from "express";
import { Prisma } from "@/utils/prisma";
import {
    ensureApplicationLeader,
    recordStaffApplicationEvent,
} from "../_shared";

const MAX_NOTE_LENGTH = 2000;

export async function GET(req: Request, res: Response) {
    const applicationId = String(req.params.applicationId ?? "").trim();
    const auth = await ensureApplicationLeader(req, res, applicationId);
    if (!auth) return;

    const [notes, events] = await Promise.all([
        Prisma.staffApplicationNote.findMany({
            where: { applicationId },
            orderBy: { createdAt: "asc" },
            take: 200,
        }),
        Prisma.staffApplicationEvent.findMany({
            where: { applicationId },
            orderBy: { createdAt: "asc" },
            take: 200,
        }),
    ]);

    return res.json({ success: true, notes, events });
}

export async function POST(req: Request, res: Response) {
    const applicationId = String(req.params.applicationId ?? "").trim();
    const body =
        typeof req.body?.body === "string"
            ? req.body.body.trim()
            : typeof req.body?.note === "string"
              ? req.body.note.trim()
              : "";
    if (!body.length || body.length > MAX_NOTE_LENGTH) {
        return res.status(400).json({
            success: false,
            error: "Notes must be between 1 and 2000 characters.",
        });
    }

    const auth = await ensureApplicationLeader(req, res, applicationId);
    if (!auth) return;
    const { session } = auth;

    const note = await Prisma.staffApplicationNote.create({
        data: {
            applicationId,
            authorId: session.user.id,
            body,
        },
    });

    await recordStaffApplicationEvent({
        applicationId,
        actorId: session.user.id,
        type: "note_added",
        data: { noteId: note.id },
    });

    return res.json({ success: true, note });
}
