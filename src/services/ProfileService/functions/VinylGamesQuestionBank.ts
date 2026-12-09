import { randomInt } from "crypto";

type VinylQuestionTemplate = {
    id: string;
    category: string;
    prompt: string;
    correctAnswer: string;
    wrongAnswers: [string, string, string];
    explanation?: string;
};

export type VinylQuestionRound = {
    id: string;
    category: string;
    prompt: string;
    options: [string, string, string, string];
    correctIndex: number;
    explanation?: string;
};

const QUESTIONS: VinylQuestionTemplate[] = [
    {
        id: "rbx-security-cookie",
        category: "Security",
        prompt: "Which action is safest when someone asks for your Roblox account cookie?",
        correctAnswer: "Refuse and report the request immediately.",
        wrongAnswers: [
            "Share it if they promise free assets.",
            "Share only the first half of it.",
            "Send it privately, then change password later.",
        ],
    },
    {
        id: "ui-contrast",
        category: "UI/UX",
        prompt: "What improves readability the most on a dark card?",
        correctAnswer: "Strong contrast between text and background.",
        wrongAnswers: [
            "Using only tiny fonts.",
            "Removing all spacing.",
            "Using random colors for each line.",
        ],
    },
    {
        id: "market-escrow",
        category: "Marketplace Etiquette",
        prompt: "Best practice for a first-time commission with someone new is to:",
        correctAnswer: "Use milestone payments or escrow protection.",
        wrongAnswers: [
            "Pay everything up front in DMs only.",
            "Skip a written scope to move faster.",
            "Rely only on voice promises.",
        ],
    },
    {
        id: "rbx-performance",
        category: "Roblox Dev",
        prompt: "Which usually reduces lag in a Roblox experience?",
        correctAnswer: "Reduce heavy loops and expensive per-frame work.",
        wrongAnswers: [
            "Duplicate every script to increase speed.",
            "Set every Part to CanCollide false randomly.",
            "Disable all error handling.",
        ],
    },
    {
        id: "market-scam-link",
        category: "Security",
        prompt: "A buyer sends a shortened link for payment confirmation. What should you do?",
        correctAnswer: "Verify the destination first or avoid clicking it.",
        wrongAnswers: [
            "Open it immediately to show trust.",
            "Forward it to others so they can test it.",
            "Disable browser security before opening it.",
        ],
    },
    {
        id: "ui-hierarchy",
        category: "UI/UX",
        prompt: "Visual hierarchy helps users by:",
        correctAnswer: "Making important actions obvious first.",
        wrongAnswers: [
            "Making every element the same size and color.",
            "Hiding all labels.",
            "Using only centered paragraphs.",
        ],
    },
    {
        id: "team-communication",
        category: "Collaboration",
        prompt: "During a collab, the best way to avoid scope creep is to:",
        correctAnswer: "Write and agree on a clear scope before work starts.",
        wrongAnswers: [
            "Leave requirements open-ended forever.",
            "Add features without telling your teammate.",
            "Ignore deadlines until the last day.",
        ],
    },
    {
        id: "roblox-assets",
        category: "Roblox Dev",
        prompt: "Why compressing textures can help performance?",
        correctAnswer: "Lower memory usage and faster asset loading.",
        wrongAnswers: [
            "It guarantees higher FPS on every device by itself.",
            "It removes the need for optimization elsewhere.",
            "It increases network latency for better stability.",
        ],
    },
    {
        id: "market-feedback",
        category: "Marketplace Etiquette",
        prompt: "Good portfolio feedback should be:",
        correctAnswer: "Specific, respectful, and actionable.",
        wrongAnswers: [
            "Only one-word reactions.",
            "Personal attacks without examples.",
            "Copied comments sent to everyone.",
        ],
    },
    {
        id: "password-hygiene",
        category: "Security",
        prompt: "Which password practice is strongest?",
        correctAnswer: "Unique passwords with 2FA enabled.",
        wrongAnswers: [
            "One shared password for every platform.",
            "Password in your Discord bio for backup.",
            "Only changing password after a breach.",
        ],
    },
    {
        id: "ui-whitespace",
        category: "UI/UX",
        prompt: "Whitespace in interface design mainly:",
        correctAnswer: "Improves scanability and reduces cognitive load.",
        wrongAnswers: [
            "Wastes space and should be removed.",
            "Only matters on mobile, never desktop.",
            "Breaks accessibility by default.",
        ],
    },
    {
        id: "pricing-scope",
        category: "Marketplace Etiquette",
        prompt: "A client asks for many extra features after agreeing on price. You should:",
        correctAnswer: "Re-negotiate scope, timeline, or cost clearly.",
        wrongAnswers: [
            "Do all extra work silently for free.",
            "Cancel instantly without any explanation.",
            "Ignore the request and submit old files.",
        ],
    },
    {
        id: "roblox-remotes",
        category: "Roblox Dev",
        prompt: "Why validate RemoteEvent input on the server?",
        correctAnswer: "To prevent exploiters from sending bad data.",
        wrongAnswers: [
            "To reduce Studio startup time.",
            "To avoid writing any server scripts.",
            "Because clients can never be trusted with UI colors.",
        ],
    },
    {
        id: "contract-clarity",
        category: "Collaboration",
        prompt: "A clear commission contract should include:",
        correctAnswer: "Scope, deadlines, payment terms, and revision limits.",
        wrongAnswers: [
            "Only the buyer username.",
            "No price details to stay flexible.",
            "A promise to figure everything out later.",
        ],
    },
    {
        id: "security-2fa",
        category: "Security",
        prompt: "2FA is best described as:",
        correctAnswer: "A second verification step beyond password only.",
        wrongAnswers: [
            "A faster way to disable account alerts.",
            "A replacement for all passwords.",
            "A public key you post in chats.",
        ],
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

const createSeededRandom = (seed: number) => {
    let state = seed >>> 0;
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 0x100000000;
    };
};

const shuffleWithRandom = <T>(input: T[], random: () => number) => {
    const values = [...input];
    for (let i = values.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [values[i], values[j]] = [values[j], values[i]];
    }
    return values;
};

export const pickVinylQuestion = (seedText?: string): VinylQuestionRound => {
    const questionIndex =
        seedText && seedText.length > 0
            ? hashString(seedText) % QUESTIONS.length
            : randomInt(0, QUESTIONS.length);
    const selected = QUESTIONS[questionIndex];

    const random = createSeededRandom(
        seedText && seedText.length > 0
            ? hashString(`${seedText}:${selected.id}`)
            : randomInt(1, Number.MAX_SAFE_INTEGER)
    );

    const options = shuffleWithRandom(
        [
            selected.correctAnswer,
            selected.wrongAnswers[0],
            selected.wrongAnswers[1],
            selected.wrongAnswers[2],
        ],
        random
    ) as [string, string, string, string];

    return {
        id: selected.id,
        category: selected.category,
        prompt: selected.prompt,
        options,
        correctIndex: options.indexOf(selected.correctAnswer),
        explanation: selected.explanation,
    };
};
