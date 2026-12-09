import type { Request, Response } from "express";
import {
    buildCard,
    cardStaffLog,
    body,
    facts,
    list,
} from "@/utils/discordMessageLayout";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import { Prisma } from "@/utils/prisma";
import {
    STAFF_DEPARTMENT_KEYS,
    STAFF_DEPARTMENT_DEFINITIONS,
    isHiringStaffDepartment,
    type StaffDepartmentKey,
} from "@/services/StaffService/definitions";
import {
    hasDepartment,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";
import { sendUserDirectMessage } from "@/services/MessagingService";
import { recordEngagementEvent } from "@/services/EngagementGiveawayService";
import { sendStaffLog } from "@/services/StaffServerService/logRouter";
import { runDetachedTask } from "@/utils/backgroundTask";
import {
    buildCareersReviewUrl,
    recordStaffApplicationEvent,
    UNDECIDED_STAFF_APP_STATUSES,
} from "./_shared";

const MAX_RESPONSE_LENGTH = 4000;
const MAX_MULTISELECT_ITEMS = 25;

type StaffApplicationQuestion = {
    id: string;
    label: string;
    type: "text" | "textarea" | "select" | "multiselect" | "url" | "number";
    required?: boolean;
    placeholder?: string;
    help?: string;
    options?: string[];
};

const resolveDepartmentKey = (value: unknown): StaffDepartmentKey | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    return STAFF_DEPARTMENT_KEYS.includes(trimmed as StaffDepartmentKey)
        ? (trimmed as StaffDepartmentKey)
        : null;
};

const resolveGuildId = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
};

const normalizeUrl = (value: string) => {
    try {
        const url = new URL(value);
        if (url.protocol !== "http:" && url.protocol !== "https:") return null;
        return url.toString();
    } catch {
        return null;
    }
};

const toStringValue = (value: unknown) =>
    typeof value === "string" ? value.trim() : value != null ? String(value).trim() : "";

const normalizeNumberValue = (rawValue: string) => {
    const compact = rawValue.replace(/,/g, "");
    const direct = Number(compact);
    if (Number.isFinite(direct)) return direct;

    const looseMatch = rawValue.match(/[+-]?\d+(?:[.,]\d+)?/);
    if (!looseMatch) return null;

    const fallback = Number(looseMatch[0].replace(",", "."));
    return Number.isFinite(fallback) ? fallback : null;
};

const normalizeResponse = (
    question: StaffApplicationQuestion,
    raw: unknown
): string | string[] | number | null => {
    if (question.type === "multiselect") {
        const values = Array.isArray(raw)
            ? raw
            : typeof raw === "string"
              ? raw.split(",")
              : [];
        const options = question.options ?? [];
        const cleaned = values
            .map((entry) => toStringValue(entry).slice(0, MAX_RESPONSE_LENGTH))
            .filter(Boolean)
            .filter((entry) => !options.length || options.includes(entry))
            .slice(0, MAX_MULTISELECT_ITEMS);
        return cleaned.length ? cleaned : null;
    }

    const rawValue = toStringValue(raw).slice(0, MAX_RESPONSE_LENGTH);
    if (!rawValue) return null;

    if (question.type === "number") {
        const parsed = normalizeNumberValue(rawValue);
        return Number.isFinite(parsed) ? parsed : null;
    }
    if (question.type === "url") {
        return normalizeUrl(rawValue);
    }
    if (question.type === "select") {
        if (!question.options?.length) return rawValue;
        return question.options.includes(rawValue) ? rawValue : null;
    }
    return rawValue;
};

const resolveDepartmentLabel = (department: StaffDepartmentKey) =>
    STAFF_DEPARTMENT_DEFINITIONS.find((entry) => entry.key === department)?.label ??
    department;

const truncateValue = (value: string, limit = 160) =>
    value.length > limit ? `${value.slice(0, limit - 1)}…` : value;

const formatResponseValue = (value: string | string[] | number | null | undefined) => {
    if (Array.isArray(value)) return value.join(", ");
    if (value == null) return "No response";
    return String(value);
};

export async function POST(req: Request, res: Response) {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const guildId = resolveGuildId(req.body?.guildId ?? req.body?.guild);
    if (!guildId) {
        return res.status(400).json({ success: false, error: "Missing guild." });
    }
    const department = resolveDepartmentKey(req.body?.departmentKey ?? req.body?.department);
    if (!department) {
        return res.status(400).json({ success: false, error: "Missing department." });
    }
    if (!isHiringStaffDepartment(department)) {
        return res.status(403).json({
            success: false,
            error: "This department does not accept public applications.",
        });
    }

    const form = await Prisma.staffApplicationForm.findUnique({
        where: { guildId_departmentKey: { guildId, departmentKey: department } },
    });
    if (!form || !form.active) {
        return res.status(403).json({
            success: false,
            error: "Applications are closed for this department.",
        });
    }

    const access = await resolveStaffAccessSnapshot(session.user.id, { guildId });
    const isMember = session.guilds?.some((guild) => guild.id === guildId);
    if (!isMember && !(access?.isSuperuser ?? false)) {
        return res.status(403).json({
            success: false,
            error: "You must be in the target guild to apply for this department.",
        });
    }

    if (access && !access.isSuperuser) {
        if (hasDepartment(access, department, { guildId })) {
            return res.status(403).json({
                success: false,
                error: "You are already staffed in this department.",
            });
        }
        const departmentCount = new Set(
            access.departments.map((entry) => entry.key)
        ).size;
        if (departmentCount >= 3) {
            return res.status(403).json({
                success: false,
                error:
                    "You are already staffed in 3 departments for this guild. Please contact administration for exceptions.",
            });
        }
    }

    const existing = await Prisma.staffApplication.findFirst({
        where: {
            guildId,
            departmentKey: department,
            applicantId: session.user.id,
            // Any undecided stage (Pending/UnderReview/Interview) or an accepted
            // application blocks re-submission; Withdrawn and Denied allow it.
            status: { in: [...UNDECIDED_STAFF_APP_STATUSES, "Approved"] },
        },
    });
    if (existing) {
        return res.status(409).json({
            success: false,
            error:
                existing.status === "Approved"
                    ? "You already hold an accepted application for this department."
                    : "You already have an active application for this department.",
        });
    }

    const rawQuestions = Array.isArray(form.questions) ? form.questions : [];
    const questions = rawQuestions.filter(Boolean) as StaffApplicationQuestion[];
    const responsePayload =
        req.body?.responses && typeof req.body.responses === "object"
            ? (req.body.responses as Record<string, unknown>)
            : {};

    const responses: Record<string, string | string[] | number> = {};
    const missing: string[] = [];

    questions.forEach((question) => {
        const value = normalizeResponse(question, responsePayload[question.id]);
        if (question.required && (value === null || value === "")) {
            missing.push(question.label || question.id);
            return;
        }
        if (value !== null && value !== "") {
            responses[question.id] = value;
        }
    });

    if (missing.length) {
        return res.status(400).json({
            success: false,
            error: "Missing required responses: " + missing.join(", "),
        });
    }

    const application = await Prisma.staffApplication.create({
        data: {
            guildId,
            departmentKey: department,
            applicantId: session.user.id,
            responses,
        },
    });

    const departmentLabel = resolveDepartmentLabel(department);
    const reviewUrl = buildCareersReviewUrl(guildId, department, application.id);

    void recordStaffApplicationEvent({
        applicationId: application.id,
        actorId: session.user.id,
        type: "submitted",
        data: { department, guildId },
    });

    const summaryLines = questions.slice(0, 6).map((question) => {
        const answer = formatResponseValue(responses[question.id]);
        return `${question.label || question.id}: ${truncateValue(answer, 140)}`;
    });

    const applicantCard = buildCard({
        tone: "brand",
        title: "Staff application received",
        blocks: [
            facts([
                { label: "Guild", value: guildId, mono: true },
                { label: "Department", value: departmentLabel },
                { label: "Application ID", value: application.id, mono: true },
            ]),
            body("We’ll notify you as soon as a decision is recorded."),
        ],
        footnote: "Keep your DMs open for updates.",
    });

    const leaderCard = buildCard({
        tone: "brand",
        title: "New staff application submitted",
        blocks: [
            facts([
                { label: "Guild", value: guildId, mono: true },
                { label: "Department", value: departmentLabel },
                {
                    label: "Applicant",
                    value: `<@${session.user.id}> (${session.user.id})`,
                },
            ]),
            list(summaryLines),
        ],
        footnote: "Open the review link to approve or deny.",
        actions: [{ label: "Review in Careers", url: reviewUrl }],
    });

    const leaders = await Prisma.staffDepartmentAssignment.findMany({
        where: {
            department,
            rank: "department_leader",
            active: true,
            OR: [{ guildId }, { guildId: null }],
        },
        select: { userId: true },
    });
    const leaderIds = Array.from(new Set(leaders.map((entry) => entry.userId)));

    const dmTasks = [
        sendUserDirectMessage({
            userId: session.user.id,
            components: [applicantCard],
        }),
        ...leaderIds.map((userId) =>
            sendUserDirectMessage({ userId, components: [leaderCard] })
        ),
    ];
    Promise.allSettled(dmTasks).catch(() => null);

    // Central staff-server submission card. Leader DMs above stay unconditional,
    // so an unregistered staff server still gets the legacy notification path.
    runDetachedTask("Failed to post staff application submission card", async () => {
        const answerCount = Object.keys(responses).length;
        await sendStaffLog(
            "applications",
            cardStaffLog({
                tone: "brand",
                title: `New staff application, ${departmentLabel}`,
                blocks: [
                    facts([
                        {
                            label: "Applicant",
                            value: `<@${session.user.id}> (${session.user.id})`,
                        },
                        { label: "Department", value: departmentLabel },
                        { label: "Guild", value: guildId, mono: true },
                        { label: "Answers", value: answerCount, mono: true },
                    ]),
                ],
                footnote: `Application ID: ${application.id}`,
                actions: [{ label: "Review in Careers", url: reviewUrl }],
            }),
            { sourceGuildId: guildId }
        );
    });
    void recordEngagementEvent({
        source: "WEBSITE",
        targetKey: "staff_application",
        triggerKey: "submitted",
        userId: session.user.id,
        guildId,
        metadata: {
            applicationId: application.id,
            department,
        },
    }).catch((error) => {
        console.error("Failed to record staff application engagement event:", error);
    });

    return res.json({
        success: true,
        application,
        message: "Application submitted. Check your DMs for confirmation.",
    });
}
