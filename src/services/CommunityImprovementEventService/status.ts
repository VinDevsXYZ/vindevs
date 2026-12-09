const ACCEPTED_EVALUATION_STATUSES = new Set(["ACCEPTED", "IMPLEMENTED", "REWARDED"]);
const IMPLEMENTED_EVALUATION_STATUSES = new Set(["IMPLEMENTED", "REWARDED"]);

export type CommunityImprovementEvaluationSnapshot = {
    status?: string | null;
    reviewedAt?: Date | string | null;
    acceptedAt?: Date | string | null;
    implementedAt?: Date | string | null;
};

const hasTimestamp = (value: Date | string | null | undefined) => Boolean(value);

export const hasAcceptedCommunityImprovementEvaluation = (submission: CommunityImprovementEvaluationSnapshot) => ACCEPTED_EVALUATION_STATUSES.has(String(submission.status ?? "")) && hasTimestamp(submission.reviewedAt) && hasTimestamp(submission.acceptedAt);

export const hasImplementedCommunityImprovementEvaluation = (submission: CommunityImprovementEvaluationSnapshot) => IMPLEMENTED_EVALUATION_STATUSES.has(String(submission.status ?? "")) && hasTimestamp(submission.reviewedAt) && hasTimestamp(submission.implementedAt);

export const canGrantCommunityImprovementReward = (submission: CommunityImprovementEvaluationSnapshot) => hasAcceptedCommunityImprovementEvaluation(submission);
