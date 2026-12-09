import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { canManageVinDevsStaff } from "@/services/GuildService";
import { Prisma } from "@utils/prisma";
import { fetchDiscordMember } from "@/services/secondProfileService";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { broadcastMiddlemanMessage } from "@/services/MiddlemanService/messaging";
import { encodeMiddlemanMessageContent } from "@/services/MiddlemanService/messagePayload";
import { buildRobuxGamePassCheckoutUrl } from "@/services/Payments/robux";
import { resolveCaseFeePercent } from "@/services/MiddlemanService/policy";
import {
    deriveMiddlemanWorkflowPhase,
    MIDDLEMAN_PHASE_LABELS,
    MIDDLEMAN_PHASE_TONES,
} from "@/services/MiddlemanService/flow";
import { isHiddenGuildId } from "@/services/GuildVisibilityService";
import {
    dealActionBlockReason,
    isDealCase,
} from "@/services/MiddlemanService/dealFlow";
import Configuration from "@/Configuration";

const parseUsd = (value: unknown) => {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "string") return null;
    const normalized = value
        .trim()
        .replace(/\$/g, "")
        .replace(/,/g, "")
        .replace(/\s+/g, "");
    if (!normalized) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
};

const parseBoolean = (value: unknown, fallback: boolean) => {
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (normalized === "true" || normalized === "1" || normalized === "on") {
            return true;
        }
        if (
            normalized === "false" ||
            normalized === "0" ||
            normalized === "off"
        ) {
            return false;
        }
    }
    return fallback;
};

const normalizeId = (value: unknown) =>
    typeof value === "string" && value.trim().length ? value.trim() : "";

const normalizeGamePassId = (value: unknown) =>
    String(typeof value === "string" ? value : "")
        .replace(/[^0-9]/g, "")
        .trim();

const clampRate = (value: number, fallback: number) => {
    if (!Number.isFinite(value)) return fallback;
    return Math.min(0.95, Math.max(0, value));
};

const roundUsd = (value: number) => Number(value.toFixed(2));

const roundRobux = (value: number) => {
    if (!Number.isFinite(value) || value <= 0) return 1;
    return Math.max(1, Math.ceil(value));
};

const buildCaseStatePayload = (caseRecord: {
    id: string;
    status: string;
    assignedMiddlemanId: string | null;
    requesterId: string;
    developerId: string;
    clientId: string;
    paymentStatus: string | null;
    paymentMethod: string | null;
    paymentReference: string | null;
    paymentAmountUsd: number | null;
}) => {
    const phase = deriveMiddlemanWorkflowPhase(caseRecord as any);
    return {
        status: caseRecord.status,
        paymentStatus: caseRecord.paymentStatus,
        paymentMethod: caseRecord.paymentMethod,
        paymentReference: caseRecord.paymentReference,
        paymentAmountUsd: caseRecord.paymentAmountUsd,
        phase,
        phaseLabel: MIDDLEMAN_PHASE_LABELS[phase] ?? phase,
        phaseTone: MIDDLEMAN_PHASE_TONES[phase] ?? "info",
        case: {
            id: caseRecord.id,
            assignedMiddlemanId: caseRecord.assignedMiddlemanId,
            requesterId: caseRecord.requesterId,
            developerId: caseRecord.developerId,
            clientId: caseRecord.clientId,
            paymentStatus: caseRecord.paymentStatus,
            paymentMethod: caseRecord.paymentMethod,
            paymentReference: caseRecord.paymentReference,
            paymentAmountUsd: caseRecord.paymentAmountUsd,
        },
    };
};

const buildRobuxBreakdown = (options: {
    amountUsd: number;
    includeMarketplaceTax: boolean;
    includeDevexTax: boolean;
    includeVindevsTax: boolean;
    /** The rate this case is charged at, managed cases carry the higher one. */
    feePercent: number;
}) => {
    const usdPerRobux = Math.max(
        0.0001,
        Configuration.thirdParty.robuxPayments.usdPerRobux ?? 0.0035
    );
    const marketplaceTaxRate = clampRate(
        Configuration.thirdParty.robuxPayments.marketplaceTaxRate ?? 0.3,
        0.3
    );
    const devexTaxRate = clampRate(
        Configuration.thirdParty.robuxPayments.devexTaxRate ?? 0.2,
        0.2
    );
    const vindevsTaxRate = clampRate(options.feePercent / 100, 0.08);

    const clientChargeUsd = options.includeVindevsTax
        ? roundUsd(options.amountUsd * (1 + vindevsTaxRate))
        : roundUsd(options.amountUsd);
    const baseRobux = roundRobux(clientChargeUsd / usdPerRobux);
    const withMarketplaceTax = options.includeMarketplaceTax
        ? roundRobux(baseRobux / Math.max(0.05, 1 - marketplaceTaxRate))
        : baseRobux;
    const totalRobux = options.includeDevexTax
        ? roundRobux(withMarketplaceTax / Math.max(0.05, 1 - devexTaxRate))
        : withMarketplaceTax;

    return {
        clientChargeUsd,
        vindevsTaxRate: options.includeVindevsTax ? vindevsTaxRate : 0,
        vindevsTaxUsd: Math.max(0, roundUsd(clientChargeUsd - options.amountUsd)),
        baseRobux,
        marketplaceTaxRate: options.includeMarketplaceTax ? marketplaceTaxRate : 0,
        marketplaceTaxRobux: Math.max(0, withMarketplaceTax - baseRobux),
        devexTaxRate: options.includeDevexTax ? devexTaxRate : 0,
        devexTaxRobux: Math.max(0, totalRobux - withMarketplaceTax),
        totalRobux,
    };
};

const generateMiddlemanOrderId = (caseId: string) =>
    [
        "midrbx",
        caseId.slice(0, 8),
        Date.now().toString(36),
        Math.floor(Math.random() * 1_000_000)
            .toString(36)
            .padStart(4, "0"),
    ].join("_");

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
    }

    const caseId = normalizeId(req.params.caseId);
    if (!caseId) {
        return res.status(400).json({
            success: false,
            error: "Missing caseId.",
        });
    }

    const amountUsd = parseUsd(req.body?.amountUsd);
    const payerId = normalizeId(req.body?.payerId);
    const gamePassId = normalizeGamePassId(req.body?.gamePassId);
    const includeRobloxTax = parseBoolean(
        req.body?.includeRobloxTax ?? req.body?.includeMarketplaceTax,
        true
    );
    const includeDevexTax = parseBoolean(req.body?.includeDevexTax, true);
    const includeVindevsTax = parseBoolean(req.body?.includeVindevsTax, true);

    if (!Number.isFinite(amountUsd) || (amountUsd ?? 0) <= 0) {
        return res.status(400).json({
            success: false,
            error: "amountUsd must be greater than zero.",
        });
    }
    if (!payerId) {
        return res.status(400).json({
            success: false,
            error: "payerId is required.",
        });
    }
    if (!gamePassId) {
        return res.status(400).json({
            success: false,
            error: "A valid gamepass id is required.",
        });
    }

    const caseRecord = await Prisma.middlemanCase.findUnique({
        where: { id: caseId },
    });

    if (!caseRecord || isHiddenGuildId(caseRecord.guildId)) {
        return res.status(404).json({
            success: false,
            error: "Case not found.",
        });
    }

    const isSuperuser = canManageVinDevsStaff(session.user.id);
    const member = await fetchDiscordMember(session.user.id, caseRecord.guildId);
    const memberRoleIds = member ? member.roles.cache.map((role) => role.id) : [];
    const access = await resolveStaffAccessSnapshot(session.user.id, {
        guildId: caseRecord.guildId,
        memberRoleIds,
    });
    const hasGuildAccess =
        hasDepartment(access, "scam_investigation") ||
        hasDepartment(access, "administration");
    const isAssigned = caseRecord.assignedMiddlemanId === session.user.id;

    if (!isSuperuser && !hasGuildAccess && !isAssigned) {
        return res.status(403).json({
            success: false,
            error: "You are not allowed to create Robux checkout links for this case.",
        });
    }

    // Protected Deal cases are self-serve (no staff claim); payments are
    // stage-gated by the deal flow instead.
    if (!caseRecord.assignedMiddlemanId && !isDealCase(caseRecord)) {
        return res.status(409).json({
            success: false,
            error: "Case must be claimed before creating Robux payment links.",
        });
    }
    {
        const dealBlockReason = dealActionBlockReason(caseRecord, "payments");
        if (dealBlockReason) {
            return res.status(409).json({ success: false, error: dealBlockReason });
        }
    }

    const workflowPhase = deriveMiddlemanWorkflowPhase(caseRecord);
    if (workflowPhase === "CANCELLED") {
        return res.status(409).json({
            success: false,
            error: "Cannot create a payment link for a cancelled case.",
        });
    }
    if (workflowPhase === "COMPLETED" || workflowPhase === "RELEASE_CONFIRMED") {
        return res.status(409).json({
            success: false,
            error: `Case is already in ${MIDDLEMAN_PHASE_LABELS[workflowPhase]}.`,
        });
    }
    if (workflowPhase !== "AWAITING_CLIENT_PAYMENT") {
        return res.status(409).json({
            success: false,
            error: `Case is currently in ${MIDDLEMAN_PHASE_LABELS[workflowPhase]}. Move to Awaiting client payment before generating checkout.`,
        });
    }

    const allowedPayers = new Set([
        caseRecord.requesterId,
        caseRecord.developerId,
        caseRecord.clientId,
    ]);
    if (!allowedPayers.has(payerId)) {
        return res.status(400).json({
            success: false,
            error: "Payer must be one of the case participants.",
        });
    }

    try {
        const normalizedAmountUsd = roundUsd(amountUsd ?? 0);
        const breakdown = buildRobuxBreakdown({
            amountUsd: normalizedAmountUsd,
            includeMarketplaceTax: includeRobloxTax,
            includeDevexTax,
            includeVindevsTax,
            // Managed VinDevs Teams cases were quoted the managed rate, so the
            // Robux gross-up has to use it too. Resolved in memory off the
            // loaded record: a legacy case yields the self-serve rate.
            feePercent: resolveCaseFeePercent(caseRecord),
        });
        const orderId = generateMiddlemanOrderId(caseRecord.id);
        const checkoutUrl = buildRobuxGamePassCheckoutUrl({
            gamePassId,
            orderId,
            robloxId: payerId,
            source: "vindevs-middleman",
            packId: "middleman",
            extraQuery: {
                caseId: caseRecord.id,
                payerId,
                amountUsd: breakdown.clientChargeUsd.toFixed(2),
                requiredRobux: breakdown.totalRobux,
                includeMarketplaceTax: includeRobloxTax ? 1 : 0,
                includeRobloxTax: includeRobloxTax ? 1 : 0,
                includeDevexTax: includeDevexTax ? 1 : 0,
                includeVindevsTax: includeVindevsTax ? 1 : 0,
            },
        });

        const referenceParts = [
            `order:${orderId}`,
            `gamepass:${gamePassId}`,
            `robux:${breakdown.totalRobux}`,
            `tax:${[
                includeRobloxTax ? "roblox" : null,
                includeDevexTax ? "devex" : null,
                includeVindevsTax ? "vindevs" : null,
            ]
                .filter(Boolean)
                .join("+") || "none"}`,
        ];

        const updatedCase = await Prisma.middlemanCase.update({
            where: { id: caseId },
            data: {
                paymentMethod: "Robux",
                paymentStatus: "AWAITING_CLIENT_PAYMENT",
                paymentReference: referenceParts.join(" | "),
                paymentAmountUsd: breakdown.clientChargeUsd,
                status: "IN_REVIEW",
            },
        });

        const fileCount = await Prisma.middlemanFile.count({
            where: { caseId },
        });
        const fileStatus =
            fileCount > 0
                ? `Yes • ${fileCount} file${fileCount === 1 ? "" : "s"}`
                : "Awaiting delivery file";
        const includedTaxes = [
            includeRobloxTax ? "Roblox tax" : null,
            includeDevexTax ? "DevEx tax" : null,
            includeVindevsTax ? "VinDevs tax" : null,
        ]
            .filter(Boolean)
            .join(" • ");
        const paymentCard = {
            provider: "Robux",
            title: "Payment Details",
            subject: "Payment for protected deal",
            actionLabel: "Pay with Robux",
            actionUrl: checkoutUrl,
            facts: [
                { label: "Method", value: "Robux Gamepass" },
                { label: "Amount", value: `$${breakdown.clientChargeUsd.toFixed(2)}` },
                { label: "File received", value: fileStatus },
                { label: "Gamepass ID", value: gamePassId },
                { label: "Required Robux", value: `R$${breakdown.totalRobux}` },
                { label: "Order ID", value: orderId },
                ...(includedTaxes
                    ? [{ label: "Included taxes", value: includedTaxes }]
                    : []),
            ],
        };
        const paymentInstruction = [
            paymentCard.title,
            paymentCard.subject,
            `Method: Robux Gamepass`,
            `Amount: $${breakdown.clientChargeUsd.toFixed(2)}`,
            `File received: ${fileStatus}`,
            `Gamepass ID: ${gamePassId}`,
            `Required Robux: R$${breakdown.totalRobux}`,
            `Order ID: ${orderId}`,
            includedTaxes ? `Included taxes: ${includedTaxes}` : null,
            `Pay: ${checkoutUrl}`,
        ]
            .filter((entry): entry is string => Boolean(entry))
            .join("\n");
        const storedContent = encodeMiddlemanMessageContent({
            paymentCard,
        });

        await Prisma.middlemanMessage.create({
            data: {
                caseId,
                authorId: session.user.id,
                authorRole: "MIDDLEMAN",
                content: storedContent,
            },
        });

        await broadcastMiddlemanMessage({
            caseRecord: updatedCase,
            authorId: session.user.id,
            authorRole: "MIDDLEMAN",
            content: paymentInstruction,
        });

        return res.json({
            success: true,
            orderId,
            checkoutUrl,
            gamePassId,
            payerId,
            amountUsd: breakdown.clientChargeUsd,
            includeMarketplaceTax: includeRobloxTax,
            includeRobloxTax,
            includeDevexTax,
            includeVindevsTax,
            requiredRobux: breakdown.totalRobux,
            breakdown,
            ...buildCaseStatePayload(updatedCase),
        });
    } catch (error: any) {
        console.error("Failed to create middleman Robux checkout link:", error);
        return res.status(500).json({
            success: false,
            error: error?.message ?? "Failed to create Robux checkout link.",
        });
    }
}
