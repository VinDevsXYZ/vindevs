import { Prisma } from "@/utils/prisma";
import { logPrismaError } from "@/utils/prisma";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import { notifyEvaluation } from "@/services/StaffOSService/notify";

export type CompetencyKey =
    | "reliability"
    | "communication"
    | "judgment"
    | "initiative"
    | "teamwork";

export const COMPETENCIES: { key: CompetencyKey; label: string; blurb: string }[] =
    [
        { key: "reliability", label: "Reliability", blurb: "Shows up, follows through, hits commitments." },
        { key: "communication", label: "Communication", blurb: "Clear, timely, respectful in tickets and team." },
        { key: "judgment", label: "Judgment", blurb: "Sound calls under ambiguity and pressure." },
        { key: "initiative", label: "Initiative", blurb: "Acts without being asked, raises the bar." },
        { key: "teamwork", label: "Teamwork", blurb: "Lifts peers, shares context, no lone wolves." },
    ];

export type CreateEvaluationInput = {
    subjectId: string;
    evaluatorId: string;
    guildId: string;
    department?: string | null;
    cycleKey?: string | null;
    scores: Partial<Record<CompetencyKey, number>>;
    strengths?: string | null;
    growthAreas?: string | null;
    privateNote?: string | null;
};

const clampScore = (value: number | undefined) =>
    Math.max(0, Math.min(5, Math.round(value ?? 0)));

export const createEvaluation = async (input: CreateEvaluationInput) => {
    const evaluation = await Prisma.staffEvaluation.create({
        data: {
            subjectId: input.subjectId,
            evaluatorId: input.evaluatorId,
            guildId: input.guildId,
            department: input.department ?? null,
            cycleKey: input.cycleKey ?? null,
            reliability: clampScore(input.scores.reliability),
            communication: clampScore(input.scores.communication),
            judgment: clampScore(input.scores.judgment),
            initiative: clampScore(input.scores.initiative),
            teamwork: clampScore(input.scores.teamwork),
            strengths: input.strengths?.trim() || null,
            growthAreas: input.growthAreas?.trim() || null,
            privateNote: input.privateNote?.trim() || null,
        },
    });

    await recomputeTrustFromEvaluations(input.subjectId, input.guildId);
    await writeStaffAudit({
        guildId: input.guildId,
        actorId: input.evaluatorId,
        action: "staff_evaluation.create",
        targetId: input.subjectId,
        metadata: { evaluationId: evaluation.id, department: input.department },
    });

    const rated = [
        evaluation.reliability,
        evaluation.communication,
        evaluation.judgment,
        evaluation.initiative,
        evaluation.teamwork,
    ].filter((value) => value > 0);
    const overall = rated.length
        ? rated.reduce((sum, value) => sum + value, 0) / rated.length
        : 0;
    void notifyEvaluation(input.subjectId, {
        overall,
        strengths: evaluation.strengths,
        growthAreas: evaluation.growthAreas,
    });

    return evaluation;
};

export const listEvaluations = (subjectId: string, guildId: string) =>
    Prisma.staffEvaluation.findMany({
        where: { subjectId, guildId },
        orderBy: { createdAt: "desc" },
    });

export type CompetencyAverages = Record<CompetencyKey, number>;

export type EvaluationSummary = {
    sampleSize: number;
    averages: CompetencyAverages; // 0 when unrated
    overall: number; // 0–5 mean of rated competencies
    strengths: string[]; // distinct, most-recent-first
    growthAreas: string[];
    lastEvaluatedAt: Date | null;
};

const emptyAverages = (): CompetencyAverages => ({
    reliability: 0,
    communication: 0,
    judgment: 0,
    initiative: 0,
    teamwork: 0,
});

/**
 * Aggregates a subject's evaluations into competency averages (each competency
 * averaged only over evaluations that scored it) plus distinct strengths and
 * growth areas, newest first. Excludes private leader notes.
 */
export const summarizeEvaluations = async (
    subjectId: string,
    guildId: string
): Promise<EvaluationSummary> => {
    const evaluations = await listEvaluations(subjectId, guildId).catch(
        () => [] as Awaited<ReturnType<typeof listEvaluations>>
    );

    const totals = emptyAverages();
    const counts = emptyAverages();
    const strengths: string[] = [];
    const growthAreas: string[] = [];

    for (const evaluation of evaluations) {
        for (const { key } of COMPETENCIES) {
            const value = evaluation[key];
            if (value > 0) {
                totals[key] += value;
                counts[key] += 1;
            }
        }
        if (evaluation.strengths) strengths.push(evaluation.strengths);
        if (evaluation.growthAreas) growthAreas.push(evaluation.growthAreas);
    }

    const averages = emptyAverages();
    let ratedSum = 0;
    let ratedCount = 0;
    for (const { key } of COMPETENCIES) {
        if (counts[key] > 0) {
            const avg = totals[key] / counts[key];
            averages[key] = Math.round(avg * 10) / 10;
            ratedSum += avg;
            ratedCount += 1;
        }
    }

    const distinct = (values: string[]) =>
        Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));

    return {
        sampleSize: evaluations.length,
        averages,
        overall: ratedCount ? Math.round((ratedSum / ratedCount) * 10) / 10 : 0,
        strengths: distinct(strengths).slice(0, 6),
        growthAreas: distinct(growthAreas).slice(0, 6),
        lastEvaluatedAt: evaluations[0]?.createdAt ?? null,
    };
};

/**
 * Recomputes Trust score from evaluation history: the mean overall competency
 * (1–5) mapped onto 0–100, blended 70/30 with the existing score so a single
 * evaluation nudges rather than whiplashes.
 */
export const recomputeTrustFromEvaluations = async (
    subjectId: string,
    guildId: string
): Promise<void> => {
    try {
        const summary = await summarizeEvaluations(subjectId, guildId);
        if (!summary.sampleSize || summary.overall <= 0) return;

        const profile = await Prisma.staffProfile.findUnique({
            where: { userId_guildId: { userId: subjectId, guildId } },
            select: { trustScore: true },
        });
        const current = profile?.trustScore ?? 50;
        const evaluated = Math.round((summary.overall / 5) * 100);
        const blended = Math.max(
            0,
            Math.min(100, Math.round(current * 0.3 + evaluated * 0.7))
        );

        await Prisma.staffProfile.upsert({
            where: { userId_guildId: { userId: subjectId, guildId } },
            create: { userId: subjectId, guildId, trustScore: blended },
            update: { trustScore: blended },
        });
    } catch (error) {
        logPrismaError("StaffOSService.recomputeTrustFromEvaluations", error);
    }
};
