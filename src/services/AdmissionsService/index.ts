import { promises as fs } from "fs";
import path from "path";
import { canManageVinDevsStaff } from "@/services/GuildService";
import {
    hasDepartment,
    hasDepartmentRank,
    resolveStaffAccessSnapshot,
} from "@/services/StaffService/permissions";

export type AdmissionsConfig = {
    bulletin: string;
    codeExampleCount: number;
    modelExampleCount: number;
    generalExampleCount: number;
    allowedLinkHosts: string[];
    allowedImageHosts: string[];
    allowedVideoHosts: string[];
    allowedModelHosts: string[];
    requireEnsurers: boolean;
    updatedAt?: string | null;
    updatedBy?: string | null;
};

const DEFAULT_ADMISSIONS_CONFIG: AdmissionsConfig = {
    bulletin:
        "Admissions reviewers expect clear proof of ownership, working output, and professional presentation.\n" +
        "Use direct links (not invite-only) and keep every sample focused on what you personally delivered.\n" +
        "Incomplete submissions may be paused until requirements are met.",
    codeExampleCount: 3,
    modelExampleCount: 3,
    generalExampleCount: 2,
    allowedLinkHosts: [
        "pastebin.com",
        "gist.github.com",
        "github.com",
        "raw.githubusercontent.com",
        "gitlab.com",
        "bitbucket.org",
        "hastebin.com",
        "paste.ee",
        "dropbox.com",
        "drive.google.com",
    ],
    allowedImageHosts: [
        "cdn.discordapp.com",
        "media.discordapp.net",
        "imgur.com",
        "i.imgur.com",
        "postimg.cc",
        "dropbox.com",
        "drive.google.com",
    ],
    allowedVideoHosts: [
        "youtube.com",
        "youtu.be",
        "streamable.com",
        "loom.com",
        "medal.tv",
        "vimeo.com",
    ],
    allowedModelHosts: [
        "cdn.discordapp.com",
        "media.discordapp.net",
        "drive.google.com",
    ],
    requireEnsurers: true,
    updatedAt: null,
    updatedBy: null,
};

const ADMISSIONS_CONFIG_PATH = path.join(
    process.cwd(),
    "data",
    "admissions-config.json"
);

const clampCount = (value: unknown, fallback: number) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(10, Math.max(1, Math.floor(parsed)));
};

const normalizeHosts = (value: unknown, fallback: string[]) => {
    const raw = Array.isArray(value) ? value : [];
    if (!raw.length) return [...fallback];
    const normalized = raw
        .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
        .filter((entry) => entry.length > 0)
        .map((entry) => {
            const lowered = entry.toLowerCase();
            try {
                const url = lowered.includes("://")
                    ? new URL(lowered)
                    : new URL(`https://${lowered}`);
                return url.hostname.replace(/^www\./, "");
            } catch {
                return lowered.replace(/^www\./, "");
            }
        })
        .filter((entry) => entry.length > 0);
    return Array.from(new Set(normalized));
};

const normalizeAdmissionsConfig = (input: unknown): AdmissionsConfig => {
    if (!input || typeof input !== "object") {
        return { ...DEFAULT_ADMISSIONS_CONFIG };
    }

    const payload = input as Partial<AdmissionsConfig>;

    return {
        bulletin:
            typeof payload.bulletin === "string" && payload.bulletin.trim().length
                ? payload.bulletin.trim()
                : DEFAULT_ADMISSIONS_CONFIG.bulletin,
        codeExampleCount: clampCount(
            payload.codeExampleCount,
            DEFAULT_ADMISSIONS_CONFIG.codeExampleCount
        ),
        modelExampleCount: clampCount(
            payload.modelExampleCount,
            DEFAULT_ADMISSIONS_CONFIG.modelExampleCount
        ),
        generalExampleCount: clampCount(
            payload.generalExampleCount,
            DEFAULT_ADMISSIONS_CONFIG.generalExampleCount
        ),
        allowedLinkHosts: normalizeHosts(
            payload.allowedLinkHosts,
            DEFAULT_ADMISSIONS_CONFIG.allowedLinkHosts
        ),
        allowedImageHosts: normalizeHosts(
            payload.allowedImageHosts,
            DEFAULT_ADMISSIONS_CONFIG.allowedImageHosts
        ),
        allowedVideoHosts: normalizeHosts(
            payload.allowedVideoHosts,
            DEFAULT_ADMISSIONS_CONFIG.allowedVideoHosts
        ),
        allowedModelHosts: normalizeHosts(
            payload.allowedModelHosts,
            DEFAULT_ADMISSIONS_CONFIG.allowedModelHosts
        ),
        requireEnsurers:
            typeof payload.requireEnsurers === "boolean"
                ? payload.requireEnsurers
                : DEFAULT_ADMISSIONS_CONFIG.requireEnsurers,
        updatedAt:
            typeof payload.updatedAt === "string" ? payload.updatedAt : null,
        updatedBy:
            typeof payload.updatedBy === "string" ? payload.updatedBy : null,
    };
};

const ensureAdmissionsConfigPath = async () => {
    const dir = path.dirname(ADMISSIONS_CONFIG_PATH);
    await fs.mkdir(dir, { recursive: true }).catch(() => undefined);
};

export const loadAdmissionsConfig = async (): Promise<AdmissionsConfig> => {
    try {
        const raw = await fs.readFile(ADMISSIONS_CONFIG_PATH, "utf-8");
        return normalizeAdmissionsConfig(JSON.parse(raw));
    } catch {
        return { ...DEFAULT_ADMISSIONS_CONFIG };
    }
};

export const saveAdmissionsConfig = async (
    config: Partial<AdmissionsConfig> & { updatedBy?: string | null }
): Promise<AdmissionsConfig> => {
    const current = await loadAdmissionsConfig();
    const merged = { ...current, ...config };
    const normalized = normalizeAdmissionsConfig(merged);
    if (config.updatedBy) {
        normalized.updatedBy = config.updatedBy;
        normalized.updatedAt = new Date().toISOString();
    }
    await ensureAdmissionsConfigPath();
    await fs.writeFile(
        ADMISSIONS_CONFIG_PATH,
        JSON.stringify(normalized, null, 2),
        "utf-8"
    );
    return normalized;
};

export const CODING_ROLE_KEYS = new Set(["scripter", "programmer"]);
export const MODEL_ROLE_KEYS = new Set(["modeler"]);

export type AdmissionsCategory = "coding" | "modeling" | "general";

export const resolveAdmissionsCategory = (skillKey: string): AdmissionsCategory => {
    const normalized = skillKey.trim().toLowerCase();
    if (CODING_ROLE_KEYS.has(normalized)) return "coding";
    if (MODEL_ROLE_KEYS.has(normalized)) return "modeling";
    return "general";
};

export const isAdmissionsLeader = async (userId: string) => {
    if (canManageVinDevsStaff(userId)) return true;
    const access = await resolveStaffAccessSnapshot(userId);
    return hasDepartmentRank(access, "admissions_evaluators", "department_leader");
};

export const isAdmissionsEvaluator = async (userId: string) => {
    if (canManageVinDevsStaff(userId)) return true;
    const access = await resolveStaffAccessSnapshot(userId);
    return hasDepartment(access, "admissions_evaluators");
};
