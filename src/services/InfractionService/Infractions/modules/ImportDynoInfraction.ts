/* Dependencies */
import { Prisma, generateId } from "@/utils/prisma";
import { fetchProfile } from "@/services/ProfileService/Profiles/Manager";
import { InfractionType, type Infraction } from "../types";
import { type ParsedDynoModlog } from "./ParseDynoModlog";

// Dyno's application/bot user id. Used as a stand-in author when the modlog
// only exposes the moderator as a display handle (no resolvable snowflake).
export const DYNO_SENTINEL_AUTHOR_ID = "155149108183695360";

export type DynoImportStatus =
    | "created"
    | "duplicate"
    | "skipped"
    | "failed";

export type DynoImportResult = {
    status: DynoImportStatus;
    reason?: string;
    externalRef?: string;
    infractionType?: Infraction;
};

const buildExternalRef = (
    parsed: ParsedDynoModlog,
    context: { guildId: string; sourceMessageId?: string }
): string => {
    if (parsed.caseNumber) {
        return `dyno:${context.guildId}:${parsed.caseNumber}`;
    }
    if (context.sourceMessageId) {
        return `dyno-msg:${context.sourceMessageId}`;
    }
    return `dyno-hash:${context.guildId}:${parsed.recipientId}:${parsed.issuedTimestampMs}:${parsed.infractionType}`;
};

/**
 * Persists a parsed Dyno modlog as a historical {@link Prisma.userInfraction}
 * row. Idempotent by `externalRef` (app-level check). Never writes ActiveBan/
 * ActiveMute and never triggers live enforcement, this is a backfill only.
 */
export const importDynoInfraction = async (
    parsed: ParsedDynoModlog,
    context: { guildId: string; sourceMessageId?: string }
): Promise<DynoImportResult> => {
    if (parsed.isReversal) {
        return { status: "skipped", reason: `reversal:${parsed.action}` };
    }
    if (!parsed.infractionType) {
        return { status: "skipped", reason: `unsupported:${parsed.action}` };
    }
    if (!parsed.recipientId) {
        return { status: "skipped", reason: "no-recipient" };
    }

    const externalRef = buildExternalRef(parsed, context);

    try {
        const existing = await Prisma.userInfraction.findFirst({
            where: { externalRef },
            select: { infractionId: true },
        });
        if (existing) {
            return {
                status: "duplicate",
                externalRef,
                infractionType: parsed.infractionType,
            };
        }

        const authorId = parsed.moderatorId ?? DYNO_SENTINEL_AUTHOR_ID;

        // Ensure both FK targets exist. fetchProfile mints a bare UserProfile
        // for any id with no Discord API call, satisfying the relation.
        await Promise.all([
            fetchProfile(parsed.recipientId),
            fetchProfile(authorId),
        ]);

        const reasonParts: string[] = [];
        if (parsed.reason) reasonParts.push(parsed.reason);

        const provenance: string[] = [];
        if (!parsed.moderatorId && parsed.moderatorLabel) {
            provenance.push(`Moderator: ${parsed.moderatorLabel}`);
        }
        if (parsed.caseNumber) {
            provenance.push(`Dyno case #${parsed.caseNumber}`);
        }
        if (provenance.length) {
            reasonParts.push(`(${provenance.join(" - ")})`);
        }
        const infractionReason = reasonParts.join(" ").trim() || null;

        const issued = String(parsed.issuedTimestampMs);
        const endTimestamp = parsed.durationMs
            ? String(parsed.issuedTimestampMs + parsed.durationMs)
            : undefined;

        await Prisma.userInfraction.create({
            data: {
                infractionId: generateId(),
                infractionType: InfractionType[parsed.infractionType],
                infractionReason,
                evidenceLinks: [],
                evidenceAttachments: [],
                infractionAuthorId: authorId,
                infractionRecipientId: parsed.recipientId,
                issuedTimestamp: issued,
                endTimestamp,
                externalRef,
                guildId: context.guildId,
                moderatorLabel: parsed.moderatorLabel ?? undefined,
                sourceSystem: "dyno",
            } as any,
        });

        return {
            status: "created",
            externalRef,
            infractionType: parsed.infractionType,
        };
    } catch (error) {
        console.error("Failed to import Dyno infraction:", error);
        return { status: "failed", reason: String(error), externalRef };
    }
};
