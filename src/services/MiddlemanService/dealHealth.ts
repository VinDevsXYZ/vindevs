type HealthTone = "success" | "warning" | "danger";

export type DealHealthSignal = {
    key: string;
    label: string;
    value: string;
    tone: HealthTone;
};

export type DealHealthFactor = {
    label: string;
    positive: boolean;
};

export type DealHealthReport = {
    score: number;
    label: string;
    tone: HealthTone;
    lastReplyLabel: string;
    responseLabel: string;
    paceLabel: string;
    riskLabel: string;
    signals: DealHealthSignal[];
    factors: DealHealthFactor[];
};

const HOUR = 1000 * 60 * 60;

const humanizeHours = (hours: number) => {
    if (!Number.isFinite(hours) || hours < 0) return "—";
    if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
    if (hours < 48) return `${Math.round(hours)}h`;
    return `${Math.round(hours / 24)}d`;
};

const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value));

/**
 * Transparent, signal-based deal-health score. Every point comes from a concrete
 * signal so the rail can explain the number rather than presenting a vanity figure.
 */
export const computeDealHealth = (input: {
    caseRecord: {
        status: string;
        paymentStatus: string | null;
        createdAt: Date | string;
        updatedAt: Date | string;
        clientId: string;
        developerId: string;
    };
    messages: { authorId: string; createdAt: Date | string }[];
    milestones: { status: string; dueAt: Date | string | null }[];
    now?: Date;
}): DealHealthReport => {
    const now = input.now ?? new Date();
    const payment = String(input.caseRecord.paymentStatus ?? "").toUpperCase();
    const dealStage = String(
        (input.caseRecord as { dealStage?: string | null }).dealStage ?? ""
    ).toUpperCase();
    const disputed =
        payment === "DISPUTED" ||
        (input.caseRecord.status === "CANCELLED" && !dealStage);

    const sorted = [...input.messages].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );

    // Last reply age.
    const lastAt = sorted.length
        ? new Date(sorted[sorted.length - 1].createdAt).getTime()
        : new Date(input.caseRecord.updatedAt).getTime();
    const lastReplyHours = (now.getTime() - lastAt) / HOUR;

    // Average response time between alternating parties.
    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].authorId !== sorted[i - 1].authorId) {
            const gap =
                (new Date(sorted[i].createdAt).getTime() -
                    new Date(sorted[i - 1].createdAt).getTime()) /
                HOUR;
            if (gap >= 0) gaps.push(gap);
        }
    }
    const avgResponseHours = gaps.length
        ? gaps.reduce((a, b) => a + b, 0) / gaps.length
        : lastReplyHours;

    // Delivery pace from overdue milestones.
    const overdue = input.milestones.filter(
        (m) =>
            m.dueAt &&
            m.status !== "RELEASED" &&
            m.status !== "CANCELLED" &&
            new Date(m.dueAt).getTime() < now.getTime()
    ).length;

    // Scoring.
    let score = 100;
    const signals: DealHealthSignal[] = [];

    // Responsiveness (up to -30).
    const respPenalty = clamp(Math.round((avgResponseHours - 4) * 1.5), 0, 30);
    score -= respPenalty;
    signals.push({
        key: "response",
        label: "Response time",
        value: `${humanizeHours(avgResponseHours)} avg`,
        tone: avgResponseHours <= 6 ? "success" : avgResponseHours <= 24 ? "warning" : "danger",
    });

    // Last reply freshness (up to -25).
    const stalePenalty = clamp(Math.round((lastReplyHours - 12) * 0.8), 0, 25);
    score -= stalePenalty;

    // Delivery pace (-18 per overdue, capped -36).
    const pacePenalty = clamp(overdue * 18, 0, 36);
    score -= pacePenalty;
    signals.push({
        key: "pace",
        label: "Delivery pace",
        value: overdue === 0 ? "On schedule" : `${overdue} overdue`,
        tone: overdue === 0 ? "success" : "danger",
    });

    // Dispute risk.
    if (disputed) score -= 45;
    const riskTone: HealthTone = disputed
        ? "danger"
        : score >= 80
          ? "success"
          : "warning";
    signals.push({
        key: "risk",
        label: "Risk level",
        value: disputed ? "High" : score >= 80 ? "Low" : "Medium",
        tone: riskTone,
    });

    score = clamp(Math.round(score), 0, 100);

    let label: string;
    let tone: HealthTone;
    if (disputed) {
        label = "Disputed";
        tone = "danger";
    } else if (score >= 85) {
        label = "Excellent";
        tone = "success";
    } else if (score >= 70) {
        label = "Healthy";
        tone = "success";
    } else if (score >= 50) {
        label = "At watch";
        tone = "warning";
    } else {
        label = "Critical";
        tone = "danger";
    }

    // Plain-language breakdown so the score is believable, not a vanity number.
    const escrowFunded = input.milestones.some(
        (m) => m.status !== "PENDING" && m.status !== "CANCELLED"
    );
    const factors: DealHealthFactor[] = [
        {
            label: avgResponseHours <= 6 ? "Fast replies" : "Slow to respond",
            positive: avgResponseHours <= 6,
        },
        {
            label: lastReplyHours <= 24 ? "Active recently" : "Quiet lately",
            positive: lastReplyHours <= 24,
        },
        {
            label: overdue === 0 ? "Milestones on time" : `${overdue} milestone${overdue === 1 ? "" : "s"} overdue`,
            positive: overdue === 0,
        },
        {
            label: input.milestones.length
                ? escrowFunded
                    ? "Escrow funded"
                    : "Escrow not funded yet"
                : "No milestones set",
            positive: input.milestones.length > 0 && escrowFunded,
        },
    ];
    if (disputed) factors.push({ label: "Active dispute", positive: false });

    return {
        score,
        label,
        tone,
        lastReplyLabel: sorted.length ? `${humanizeHours(lastReplyHours)} ago` : "No replies yet",
        responseLabel: `${humanizeHours(avgResponseHours)} avg`,
        paceLabel: overdue === 0 ? "On schedule" : `${overdue} overdue`,
        riskLabel: disputed ? "High" : score >= 80 ? "Low" : "Medium",
        signals,
        factors,
    };
};
