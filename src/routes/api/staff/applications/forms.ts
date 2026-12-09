import type { Request, Response } from "express";
import { resolveSessionFromRequest } from "@/services/AuthService/sessionStore";
import {
    resolveStaffAccessSnapshot,
    hasDepartmentRank,
} from "@/services/StaffService/permissions";
import {
    STAFF_DEPARTMENT_KEYS,
    isHiringStaffDepartment,
    type StaffDepartmentKey,
    STAFF_DEPARTMENT_DEFINITIONS,
} from "@/services/StaffService/definitions";
import { Prisma } from "@/utils/prisma";
import { fetchServerDirectory } from "@/services/ServerDirectoryService";

type StaffApplicationQuestion = {
    id: string;
    label: string;
    type: "text" | "textarea" | "select" | "multiselect" | "url" | "number";
    page?: number;
    required?: boolean;
    placeholder?: string;
    help?: string;
    options?: string[];
};

type StaffApplicationFormDefaults = {
    title: string;
    description: string;
    questions: StaffApplicationQuestion[];
    active: true;
};

const QUESTION_TYPES = new Set<StaffApplicationQuestion["type"]>([
    "text",
    "textarea",
    "select",
    "multiselect",
    "url",
    "number",
]);

const DEFAULT_QUESTIONS: StaffApplicationQuestion[] = [
    {
        id: "motivation",
        label: "Why do you want to join this department?",
        type: "textarea",
        page: 1,
        required: true,
    },
    {
        id: "experience",
        label: "Relevant experience (projects, moderation history, etc.)",
        type: "textarea",
        page: 1,
        required: true,
    },
    {
        id: "availability",
        label: "Availability per week",
        type: "text",
        page: 2,
        placeholder: "Hours per week + timezone",
        required: true,
    },
    {
        id: "proof",
        label: "Portfolio or proof links (optional)",
        type: "text",
        page: 2,
        placeholder: "Links to work, references, or proof",
    },
    {
        id: "notes",
        label: "Anything else we should know?",
        type: "textarea",
        page: 2,
    },
];

const DEPARTMENT_BLUEPRINTS: Partial<
    Record<
        StaffDepartmentKey,
        Pick<StaffApplicationFormDefaults, "description" | "questions">
    >
> = {
    moderation: {
        description:
            "Moderation applications are open for members who can de-escalate conflict, handle reports carefully, and keep decisions consistent.",
        questions: [
            {
                id: "conflict_judgement",
                label: "Describe a time you de-escalated conflict or helped enforce rules fairly.",
                type: "textarea",
                page: 1,
                required: true,
                help: "Include what happened, what you did, and what you learned.",
            },
            {
                id: "report_confidence",
                label: "Which reports are you confident handling, and where would you ask for help?",
                type: "textarea",
                page: 1,
                required: true,
            },
        ],
    },
    scam_investigation: {
        description:
            "Scam Investigation applications are open for detail-oriented members who can review reports, verify proof, and document cases responsibly.",
        questions: [
            {
                id: "evidence_review",
                label: "Walk through how you would review a scam report before taking action.",
                type: "textarea",
                page: 1,
                required: true,
                help: "Mention evidence, missing information, and escalation points.",
            },
            {
                id: "case_notes",
                label: "What makes a case note useful to another investigator reviewing it later?",
                type: "textarea",
                page: 1,
                required: true,
            },
        ],
    },
    marketplace: {
        description:
            "Marketplace applications are open for members who can support creators, review listings, and keep trades clear and fair.",
        questions: [
            {
                id: "marketplace_experience",
                label: "What creator, listing, or transaction experience would help you support marketplace members?",
                type: "textarea",
                page: 1,
                required: true,
            },
            {
                id: "listing_review",
                label: "How would you handle a listing that looks promising but lacks proof or pricing clarity?",
                type: "textarea",
                page: 1,
                required: true,
            },
        ],
    },
    community_representatives: {
        description:
            "Community Representative applications are open for members who can host, listen, and turn feedback into useful server improvements.",
        questions: [
            {
                id: "community_example",
                label: "Share an example of how you helped a community feel more active, heard, or organized.",
                type: "textarea",
                page: 1,
                required: true,
            },
            {
                id: "event_idea",
                label: "Pitch one event or feedback routine you could run this month.",
                type: "textarea",
                page: 1,
                required: true,
            },
        ],
    },
    admissions_evaluators: {
        description:
            "Admissions Evaluator applications are open for members who can review skill evidence consistently and explain decisions with care.",
        questions: [
            {
                id: "evaluation_standard",
                label: "What makes skill evidence strong enough to approve, and what would make you request more proof?",
                type: "textarea",
                page: 1,
                required: true,
            },
            {
                id: "feedback_style",
                label: "Write a short example of helpful feedback for an applicant who is close but not ready.",
                type: "textarea",
                page: 1,
                required: true,
            },
        ],
    },
};

const SHARED_FOLLOWUP_QUESTIONS: StaffApplicationQuestion[] = [
    {
        id: "availability",
        label: "Availability and timezone",
        type: "text",
        page: 2,
        placeholder: "Example: 6-8 hours weekly, GMT+2 evenings",
        required: true,
        help: "Be realistic about recurring coverage, not just one busy week.",
    },
    {
        id: "proof",
        label: "Relevant proof, portfolio, references, or examples",
        type: "url",
        page: 2,
        placeholder: "https://...",
        help: "Use one strong link. Add extra context in the final note if needed.",
    },
    {
        id: "risk_or_support",
        label: "What support would help you succeed in the first month?",
        type: "textarea",
        page: 2,
        help: "Mention training, schedule limits, or topics where you need guidance.",
    },
];

const resolveQuestionType = (
    value: unknown,
): StaffApplicationQuestion["type"] => {
    if (typeof value !== "string") return "text";
    return QUESTION_TYPES.has(value as StaffApplicationQuestion["type"])
        ? (value as StaffApplicationQuestion["type"])
        : "text";
};

const resolveDepartmentKey = (value: unknown): StaffDepartmentKey | null => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed.length) return null;
    return STAFF_DEPARTMENT_KEYS.includes(trimmed as StaffDepartmentKey)
        ? (trimmed as StaffDepartmentKey)
        : null;
};

const resolveGuildId = (value: unknown) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
};

const resolveGuildIdFromRequest = (req: Request) => {
    const direct = resolveGuildId(req.query.guildId ?? req.query.guild);
    if (direct) return direct;
    const referer = req.get("referer");
    if (!referer) return null;
    try {
        const url = new URL(referer);
        return (
            resolveGuildId(url.searchParams.get("guildId")) ??
            resolveGuildId(url.searchParams.get("guild"))
        );
    } catch {
        return null;
    }
};

const resolveDefaultGuildId = async (userId: string) => {
    const servers = await fetchServerDirectory();
    if (!servers.length) return null;
    const access = await resolveStaffAccessSnapshot(userId);
    if (!access) {
        return (
            (servers.find((guild) => guild.isMainServer) ?? servers[0])?.id ??
            null
        );
    }
    const leaderGuildIds = new Set(
        access.departments
            .filter((dept) => dept.rank === "department_leader" && dept.guildId)
            .map((dept) => dept.guildId as string),
    );
    const eligible = access.isSuperuser
        ? servers
        : leaderGuildIds.size > 0
          ? servers.filter((guild) => leaderGuildIds.has(guild.id))
          : servers;
    return (
        (eligible.find((guild) => guild.isMainServer) ?? eligible[0])?.id ??
        null
    );
};

const ensureLeader = async (
    req: Request,
    res: Response,
    guildId: string,
    department: StaffDepartmentKey,
) => {
    const session = resolveSessionFromRequest(req);
    if (!session) {
        res.status(401).json({
            success: false,
            error: "Authentication required.",
        });
        return null;
    }
    const access = await resolveStaffAccessSnapshot(session.user.id, {
        guildId,
    });
    if (!access) {
        res.status(403).json({
            success: false,
            error: "Staff access required.",
        });
        return null;
    }
    const canManage =
        access.isSuperuser ||
        hasDepartmentRank(access, department, "department_leader");
    if (!canManage) {
        res.status(403).json({
            success: false,
            error: "Department leader access required for this team.",
        });
        return null;
    }
    return { session, access };
};

const buildDefaultForm = (department: StaffDepartmentKey) => {
    const label =
        STAFF_DEPARTMENT_DEFINITIONS.find((entry) => entry.key === department)
            ?.label ?? department;
    const blueprint = DEPARTMENT_BLUEPRINTS[department];
    return {
        title: `Join ${label}`,
        description:
            blueprint?.description ??
            `Apply to join the ${label} team. We review applications weekly.`,
        questions: blueprint?.questions
            ? [...blueprint.questions, ...SHARED_FOLLOWUP_QUESTIONS]
            : DEFAULT_QUESTIONS,
        active: true,
    } satisfies StaffApplicationFormDefaults;
};

export async function GET(req: Request, res: Response) {
    const department = resolveDepartmentKey(req.query.department);
    if (!department) {
        return res
            .status(400)
            .json({ success: false, error: "Missing department." });
    }
    if (!isHiringStaffDepartment(department)) {
        return res.status(403).json({
            success: false,
            error: "This department is closed and does not take public applications, so it has no application form.",
        });
    }
    const session = resolveSessionFromRequest(req);
    if (!session) {
        return res
            .status(401)
            .json({ success: false, error: "Authentication required." });
    }
    let guildId = resolveGuildIdFromRequest(req);
    if (!guildId) {
        guildId = await resolveDefaultGuildId(session.user.id);
    }
    if (!guildId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing guild." });
    }

    const auth = await ensureLeader(req, res, guildId, department);
    if (!auth) return;

    const existing = await Prisma.staffApplicationForm
        .findUnique({
            where: {
                guildId_departmentKey: { guildId, departmentKey: department },
            },
        })
        .catch(() => null);
    if (existing) {
        return res.json({ success: true, form: existing });
    }

    const defaults = buildDefaultForm(department);
    const created = await Prisma.staffApplicationForm.create({
        data: {
            guildId,
            departmentKey: department,
            title: defaults.title,
            description: defaults.description,
            questions: defaults.questions as any,
            active: defaults.active,
            createdById: auth.session.user.id,
            updatedById: auth.session.user.id,
        },
    });
    return res.json({ success: true, form: created });
}

export async function POST(req: Request, res: Response) {
    const guildId = resolveGuildId(req.body?.guildId ?? req.body?.guild);
    if (!guildId) {
        return res
            .status(400)
            .json({ success: false, error: "Missing guild." });
    }
    const department = resolveDepartmentKey(
        req.body?.departmentKey ?? req.body?.department,
    );
    if (!department) {
        return res
            .status(400)
            .json({ success: false, error: "Missing department." });
    }
    if (!isHiringStaffDepartment(department)) {
        return res.status(403).json({
            success: false,
            error: "This department is closed and does not take public applications, so its form cannot be edited.",
        });
    }
    const auth = await ensureLeader(req, res, guildId, department);
    if (!auth) return;

    const title =
        typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const description =
        typeof req.body?.description === "string"
            ? req.body.description.trim()
            : "";
    const active = req.body?.active !== false;
    const rawQuestions = Array.isArray(req.body?.questions)
        ? req.body.questions
        : [];
    const normalizedQuestions = rawQuestions
        .map((question: Record<string, unknown>, index: number) => ({
            id:
                typeof question?.id === "string" && question.id.trim().length
                    ? question.id.trim()
                    : `q_${index + 1}`,
            label:
                typeof question?.label === "string" &&
                question.label.trim().length
                    ? question.label.trim()
                    : `Question ${index + 1}`,
            type: resolveQuestionType(question?.type),
            page:
                Number.isFinite(Number(question?.page)) &&
                Number(question?.page) > 0
                    ? Math.min(8, Math.floor(Number(question.page)))
                    : 1,
            required: Boolean(question?.required),
            placeholder:
                typeof question?.placeholder === "string"
                    ? question.placeholder.trim()
                    : "",
            help:
                typeof question?.help === "string" ? question.help.trim() : "",
            options: Array.isArray(question?.options)
                ? question.options
                      .map((value: unknown) => (value ?? "").toString().trim())
                      .filter(Boolean)
                : [],
        }))
        .filter(
            (question: StaffApplicationQuestion) => question.label.length > 0,
        );

    const updated = await Prisma.staffApplicationForm.upsert({
        where: {
            guildId_departmentKey: { guildId, departmentKey: department },
        },
        create: {
            guildId,
            departmentKey: department,
            title: title || undefined,
            description: description || undefined,
            active,
            questions: normalizedQuestions as any,
            createdById: auth.session.user.id,
            updatedById: auth.session.user.id,
        },
        update: {
            title: title || null,
            description: description || null,
            active,
            questions: normalizedQuestions as any,
            updatedById: auth.session.user.id,
        },
    });

    return res.json({ success: true, form: updated });
}
