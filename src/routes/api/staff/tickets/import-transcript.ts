import type { Request, Response } from "express";
import { requireStaffApi } from "@/utils/staffGuard";
import { TICKET_STAFF_DEPARTMENTS } from "@/services/TicketAccessService";
import { importTicketToolTranscript } from "@/services/TicketTranscriptService";
import type { StaffDepartmentKey } from "@/services/StaffService/definitions";

/**
 * Staff-only endpoint to ingest a single pasted/uploaded TicketTool transcript.
 * Complements the `/scrape tickets` Discord command for one-off imports from
 * the website. Idempotent by ticket channel id.
 */
export async function POST(req: Request, res: Response) {
    const context = await requireStaffApi(req, res, {
        departments: [...TICKET_STAFF_DEPARTMENTS] as StaffDepartmentKey[],
    });
    if (!context) return;

    const raw =
        typeof req.body?.transcript === "string"
            ? req.body.transcript
            : typeof req.body?.raw === "string"
            ? req.body.raw
            : "";
    if (!raw.trim()) {
        return res.status(400).json({
            success: false,
            error: "Provide a TicketTool transcript in the `transcript` field.",
        });
    }

    const replace = req.body?.replace === true || req.body?.replace === "true";

    const result = await importTicketToolTranscript(raw, { replace });
    if (result.status === "invalid" || result.status === "failed") {
        return res.status(422).json({ success: false, result });
    }

    return res.json({ success: true, result });
}
