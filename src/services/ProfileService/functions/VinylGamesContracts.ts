import { VINYL_BETA_CONFIG } from "./VinylGamesEconomy";

type VinylContractTemplate = {
    key: string;
    title: string;
    summary: string;
    rewardMin: number;
    rewardMax: number;
    prompt: string;
    options: [string, string, string];
    correctIndex: number;
    successText: string;
    failureText: string;
};

export type VinylContractSlot = {
    slot: number;
    key: string;
    title: string;
    summary: string;
    reward: number;
    prompt: string;
    options: [string, string, string];
    correctIndex: number;
    successText: string;
    failureText: string;
};

const CONTRACT_TEMPLATES: VinylContractTemplate[] = [
    {
        key: "scam-spotter",
        title: "Scam Spotter",
        summary: "Pick the listing that looks suspicious.",
        rewardMin: 6,
        rewardMax: 10,
        prompt: "Which post is most likely a scam listing?",
        options: [
            "No portfolio, urgent payment only via DMs, no milestones",
            "Includes proof, references, and clear milestones",
            "Lists scope, delivery date, and revision policy",
        ],
        correctIndex: 0,
        successText: "Correct call. You flagged the risky listing.",
        failureText: "That one looked normal. The risky listing was the first option.",
    },
    {
        key: "scope-check",
        title: "Scope Check",
        summary: "Choose the most complete commission agreement.",
        rewardMin: 5,
        rewardMax: 9,
        prompt: "Which agreement is strongest before starting work?",
        options: [
            "Only says 'we'll sort details later'",
            "Scope + payment + timeline + revision limits",
            "No contract, only voice call notes",
        ],
        correctIndex: 1,
        successText: "Good pick. Clear scope prevents most disputes.",
        failureText:
            "Missing terms create risk. The best answer included scope, payment, timeline, and revisions.",
    },
    {
        key: "security-audit",
        title: "Security Audit",
        summary: "Pick the safest response to a suspicious request.",
        rewardMin: 4,
        rewardMax: 8,
        prompt: "A buyer asks for off-platform login proof. What is safest?",
        options: [
            "Share account info to close the deal quickly",
            "Refuse and continue only through trusted verification",
            "Send a screenshot of private account settings",
        ],
        correctIndex: 1,
        successText: "Security first. You handled it correctly.",
        failureText:
            "Never share account details. Trusted verification is the safe path.",
    },
    {
        key: "review-quality",
        title: "Review Quality",
        summary: "Select feedback that is actually useful.",
        rewardMin: 3,
        rewardMax: 7,
        prompt: "Which portfolio feedback is the most actionable?",
        options: [
            "'bad'",
            "'looks cool i guess'",
            "'Improve button contrast and increase body text size for readability.'",
        ],
        correctIndex: 2,
        successText: "Exactly. Specific feedback helps creators improve faster.",
        failureText:
            "Short reactions are weak. Actionable feedback should include a concrete change.",
    },
    {
        key: "risk-triage",
        title: "Risk Triage",
        summary: "Prioritize the issue that should be addressed first.",
        rewardMin: 5,
        rewardMax: 9,
        prompt: "Which issue should be fixed first on a live commission portal?",
        options: [
            "Minor spacing inconsistency",
            "Client can set arbitrary payout amount via request payload",
            "Typo in a footer label",
        ],
        correctIndex: 1,
        successText: "Critical risk identified. Great triage call.",
        failureText:
            "Security payout bugs are highest priority. Cosmetic issues come later.",
    },
    {
        key: "collab-sync",
        title: "Collab Sync",
        summary: "Choose the healthiest collaboration action.",
        rewardMin: 4,
        rewardMax: 8,
        prompt: "Your teammate falls behind. Best next move?",
        options: [
            "Ghost them and reassign in silence",
            "Discuss blockers, re-scope work, and align on a new timeline",
            "Publicly blame them in the project channel",
        ],
        correctIndex: 1,
        successText: "Great teamwork call. Collaboration stayed productive.",
        failureText:
            "Healthy collaboration means addressing blockers directly and resetting scope/timeline.",
    },
];

const hashString = (value: string) => {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
};

const shuffleWithSeed = <T>(input: T[], seed: number) => {
    let state = seed >>> 0;
    const values = [...input];
    for (let i = values.length - 1; i > 0; i--) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const j = state % (i + 1);
        [values[i], values[j]] = [values[j], values[i]];
    }
    return values;
};

const rollReward = (
    template: VinylContractTemplate,
    userId: string,
    dayKey: string,
    slot: number
) => {
    if (template.rewardMin === template.rewardMax) return template.rewardMin;
    const seed = hashString(`${userId}:${dayKey}:${template.key}:${slot}`);
    const range = template.rewardMax - template.rewardMin + 1;
    return template.rewardMin + (seed % range);
};

export const getDailyContractSlots = (
    userId: string,
    dayKey: string
): VinylContractSlot[] => {
    const shuffled = shuffleWithSeed(
        CONTRACT_TEMPLATES,
        hashString(`${userId}:${dayKey}:contracts`)
    );

    return shuffled
        .slice(0, VINYL_BETA_CONFIG.contractSlotsPerDay)
        .map((template, index) => {
            const slot = index + 1;
            return {
                slot,
                key: template.key,
                title: template.title,
                summary: template.summary,
                reward: rollReward(template, userId, dayKey, slot),
                prompt: template.prompt,
                options: template.options,
                correctIndex: template.correctIndex,
                successText: template.successText,
                failureText: template.failureText,
            };
        });
};

export const getContractSlot = (
    userId: string,
    dayKey: string,
    slot: number
) => {
    const contracts = getDailyContractSlots(userId, dayKey);
    return contracts.find((entry) => entry.slot === slot) ?? null;
};
