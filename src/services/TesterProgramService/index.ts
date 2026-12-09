import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Request } from "express";
import { Prisma } from "@utils/prisma";
import {
    TESTER_SAFE_LOCAL_PROFILE_KEYS,
    isTesterSafeLocalProfile,
    localTestUserIdForProfile,
    type ActiveLocalTestProfile,
} from "@/services/AuthService/localTestProfiles";

export const TESTER_PROGRAM_AGREEMENT_COOKIE = "vindevs_tester_agreement";
export const TESTER_PROGRAM_AGREEMENT_VERSION = "2026-07-10";

export type TesterScenarioProfile =
    (typeof TESTER_SAFE_LOCAL_PROFILE_KEYS)[number];
export type TesterReportKind =
    "bug" | "feedback" | "test-note" | "accessibility" | "documentation";
export type TesterReportSeverity = "blocker" | "high" | "normal" | "low";

type TesterAgreement = {
    id: string;
    name: string;
    email: string;
    acceptedAt: string;
    agreementVersion: string;
};

type TesterReport = {
    id: string;
    agreementId: string;
    submittedAt: string;
    kind: TesterReportKind;
    severity: TesterReportSeverity;
    scenario: string;
    title: string;
    details: string;
    steps: string | null;
    expected: string | null;
    actual: string | null;
    pageUrl: string | null;
    contactEmail: string;
};

type TesterProgramAccess = {
    inviteCode: string;
    generatedAt: string;
};

const rootDirectory = () =>
    process.env.TESTER_PROGRAM_STORAGE_DIR?.trim() ||
    path.join(process.cwd(), "data", "tester-program");

const accessPath = () => path.join(rootDirectory(), "access.json");
const agreementsPath = () => path.join(rootDirectory(), "agreements.json");
const reportsPath = () => path.join(rootDirectory(), "reports.ndjson");

let writes: Promise<void> = Promise.resolve();

const queueWrite = async <T>(task: () => Promise<T>) => {
    let result!: T;
    const run = writes.then(async () => {
        result = await task();
    });
    writes = run.catch(() => undefined);
    await run;
    return result;
};

const readJson = async <T>(filePath: string, fallback: T): Promise<T> => {
    try {
        return JSON.parse(await fs.readFile(filePath, "utf8")) as T;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
        throw error;
    }
};

const atomicWriteJson = async (filePath: string, value: unknown) => {
    const temporaryPath = `${filePath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
    });
    await fs.rename(temporaryPath, filePath);
};

const ensureStorage = async () => {
    await fs.mkdir(rootDirectory(), { recursive: true, mode: 0o700 });
};

const cleanText = (value: unknown, maximum: number) =>
    typeof value === "string"
        ? value.trim().replace(/\r\n?/g, "\n").slice(0, maximum)
        : "";

const cleanSingleLine = (value: unknown, maximum: number) =>
    cleanText(value, maximum).replace(/\s+/g, " ").trim();

const readCookie = (req: Request, name: string) => {
    const cookieHeader = req.headers.cookie;
    if (!cookieHeader) return null;
    for (const entry of cookieHeader.split(";")) {
        const separator = entry.indexOf("=");
        if (separator < 0 || entry.slice(0, separator).trim() !== name)
            continue;
        try {
            return decodeURIComponent(entry.slice(separator + 1).trim());
        } catch {
            return entry.slice(separator + 1).trim();
        }
    }
    return null;
};

const secureCompare = (left: string, right: string) => {
    const leftValue = Buffer.from(left);
    const rightValue = Buffer.from(right);
    return (
        leftValue.length === rightValue.length &&
        crypto.timingSafeEqual(leftValue, rightValue)
    );
};

const getAccess = async (): Promise<TesterProgramAccess> =>
    queueWrite(async () => {
        await ensureStorage();
        const configuredCode = process.env.TESTER_PROGRAM_INVITE_CODE?.trim();
        if (configuredCode) {
            return {
                inviteCode: configuredCode,
                generatedAt: new Date().toISOString(),
            };
        }
        const current = await readJson<TesterProgramAccess | null>(
            accessPath(),
            null,
        );
        if (current?.inviteCode) return current;
        const generated: TesterProgramAccess = {
            inviteCode: crypto.randomBytes(18).toString("base64url"),
            generatedAt: new Date().toISOString(),
        };
        await atomicWriteJson(accessPath(), generated);
        return generated;
    });

export const testerAgreementCookieOptions = (req: Request) => ({
    httpOnly: true,
    secure:
        req.secure ||
        String(req.headers["x-forwarded-proto"] ?? "")
            .split(",")[0]
            ?.trim() === "https",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 30 * 24 * 60 * 60 * 1000,
});

export const isTesterProgramMode = () =>
    /^(1|true|yes|on)$/i.test(process.env.TESTER_PROGRAM_MODE?.trim() ?? "");

export const createTesterAgreement = async (input: {
    name: unknown;
    email: unknown;
    inviteCode: unknown;
    agreed: unknown;
}) => {
    if (!isTesterProgramMode())
        throw new Error("The tester program is not active.");
    const name = cleanSingleLine(input.name, 100);
    const email = cleanSingleLine(input.email, 254).toLowerCase();
    const inviteCode = cleanSingleLine(input.inviteCode, 200);
    const agreed = input.agreed === true || input.agreed === "true";
    if (name.length < 2)
        throw new Error("Enter the name you will use for testing.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new Error("Enter a valid contact email.");
    }
    if (!agreed)
        throw new Error("Accept the tester agreement before continuing.");
    const access = await getAccess();
    if (!secureCompare(inviteCode, access.inviteCode)) {
        throw new Error("The tester invite code is not valid.");
    }

    return queueWrite(async () => {
        await ensureStorage();
        const agreements = await readJson<TesterAgreement[]>(
            agreementsPath(),
            [],
        );
        const now = new Date().toISOString();
        const existing = agreements.find(
            (agreement) =>
                agreement.email === email &&
                agreement.agreementVersion === TESTER_PROGRAM_AGREEMENT_VERSION,
        );
        if (existing) return existing;
        const agreement: TesterAgreement = {
            id: crypto.randomBytes(32).toString("base64url"),
            name,
            email,
            acceptedAt: now,
            agreementVersion: TESTER_PROGRAM_AGREEMENT_VERSION,
        };
        agreements.push(agreement);
        await atomicWriteJson(agreementsPath(), agreements);
        return agreement;
    });
};

/**
 * The recorded agreement for an agreement id, or null.
 *
 * Split out from resolveTesterAgreement so the view loader can call it: the
 * loaders are request-free (src/views/_types.ts) and carry the parsed cookies
 * instead.
 */
export const findTesterAgreement = async (
    agreementId: string | null | undefined,
) => {
    if (!agreementId) return null;
    const agreements = await readJson<TesterAgreement[]>(agreementsPath(), []);
    return (
        agreements.find(
            (agreement) =>
                agreement.id === agreementId &&
                agreement.agreementVersion === TESTER_PROGRAM_AGREEMENT_VERSION,
        ) ?? null
    );
};

export const resolveTesterAgreement = async (req: Request) =>
    findTesterAgreement(readCookie(req, TESTER_PROGRAM_AGREEMENT_COOKIE));

const validKinds: TesterReportKind[] = [
    "bug",
    "feedback",
    "test-note",
    "accessibility",
    "documentation",
];
const validSeverities: TesterReportSeverity[] = [
    "blocker",
    "high",
    "normal",
    "low",
];

export const createTesterReport = async (
    agreement: TesterAgreement,
    input: Record<string, unknown>,
) => {
    const kind = cleanSingleLine(input.kind, 30) as TesterReportKind;
    const severity = cleanSingleLine(
        input.severity,
        20,
    ) as TesterReportSeverity;
    const scenario = cleanSingleLine(input.scenario, 80);
    const title = cleanSingleLine(input.title, 160);
    const details = cleanText(input.details, 8_000);
    const steps = cleanText(input.steps, 4_000) || null;
    const expected = cleanText(input.expected, 2_000) || null;
    const actual = cleanText(input.actual, 2_000) || null;
    const pageUrl = cleanSingleLine(input.pageUrl, 1_500) || null;
    if (!validKinds.includes(kind)) throw new Error("Choose a report type.");
    if (!validSeverities.includes(severity))
        throw new Error("Choose an impact level.");
    if (!scenario) throw new Error("Choose the scenario you were testing.");
    if (title.length < 4)
        throw new Error("Give the report a short, specific title.");
    if (details.length < 20)
        throw new Error("Describe what happened in at least 20 characters.");
    if (pageUrl) {
        try {
            const url = new URL(pageUrl);
            if (url.protocol !== "https:" && url.protocol !== "http:") {
                throw new Error();
            }
        } catch {
            throw new Error(
                "Use a full http or https URL, or leave the page field blank.",
            );
        }
    }

    return queueWrite(async () => {
        await ensureStorage();
        const recentCutoff = Date.now() - 60 * 60 * 1000;
        let submittedRecently = 0;
        try {
            const entries = (await fs.readFile(reportsPath(), "utf8"))
                .split("\n")
                .filter(Boolean)
                .map((line) => JSON.parse(line) as TesterReport);
            submittedRecently = entries.filter(
                (entry) =>
                    entry.agreementId === agreement.id &&
                    new Date(entry.submittedAt).getTime() >= recentCutoff,
            ).length;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
        if (submittedRecently >= 12) {
            throw new Error(
                "You have reached the report limit for this hour. Please try again later.",
            );
        }
        const report: TesterReport = {
            id: crypto.randomUUID(),
            agreementId: agreement.id,
            submittedAt: new Date().toISOString(),
            kind,
            severity,
            scenario,
            title,
            details,
            steps,
            expected,
            actual,
            pageUrl,
            contactEmail: agreement.email,
        };
        await fs.appendFile(reportsPath(), `${JSON.stringify(report)}\n`, {
            encoding: "utf8",
            mode: 0o600,
        });
        return report;
    });
};

export const configureTesterScenario = async (input: {
    profile: unknown;
    premium: unknown;
}) => {
    const profileKey = cleanSingleLine(
        input.profile,
        30,
    ) as TesterScenarioProfile;
    if (!isTesterSafeLocalProfile(profileKey)) {
        throw new Error("That tester scenario is not available.");
    }
    const premium = input.premium === true || input.premium === "true";
    if (profileKey === "visitor" && premium) {
        throw new Error("Visitor scenarios do not have account benefits.");
    }
    const profile: ActiveLocalTestProfile = {
        key: profileKey,
        departments: [],
        rank: "base",
    };
    const userId = localTestUserIdForProfile(profile);
    if (!userId) return { profile: profileKey, premium: false };
    const now = new Date();
    const expiresAt = premium
        ? new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000)
        : null;
    await Prisma.userProfile.upsert({
        where: { discordId: userId },
        create: {
            discordId: userId,
            premiumAccess: premium,
            premiumTier: premium ? "tester" : "free",
            premiumSubscribedAt: premium ? now : null,
            premiumExpiresAt: expiresAt,
        },
        update: {
            premiumAccess: premium,
            premiumTier: premium ? "tester" : "free",
            premiumSubscribedAt: premium ? now : null,
            premiumExpiresAt: expiresAt,
        },
    });
    return { profile: profileKey, premium };
};

export const testerScenarioChoices = [
    {
        key: "visitor",
        label: "Visitor",
        description:
            "Public pages and sign-in prompts. No account and no premium state.",
        startPath: "/marketplace",
        premiumAllowed: false,
    },
    {
        key: "buyer",
        label: "Buyer",
        description: "Browse, save, purchase, and follow protected deal flows.",
        startPath: "/marketplace",
        premiumStartPath: "/profile/premium-management",
        premiumAllowed: true,
    },
    {
        key: "creator",
        label: "Creator",
        description:
            "Manage profile and creator-side controls with a synthetic account.",
        startPath: "/profile",
        premiumStartPath: "/profile/premium-management",
        premiumAllowed: true,
    },
    {
        key: "both",
        label: "Creator + buyer",
        description:
            "Exercise both marketplace perspectives with one synthetic account.",
        startPath: "/profile",
        premiumStartPath: "/profile/premium-management",
        premiumAllowed: true,
    },
] as const;

export const resolveTesterScenarioStartPath = (
    profile: TesterScenarioProfile,
    premium: boolean,
) => {
    const choice = testerScenarioChoices.find((entry) => entry.key === profile);
    if (!choice) return "/testing-program";
    if (premium && choice.premiumAllowed && "premiumStartPath" in choice) {
        return choice.premiumStartPath;
    }
    return choice.startPath;
};
