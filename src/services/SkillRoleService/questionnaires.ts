import { SKILL_ROLES } from "./config";

export type SkillQuestionType = "number" | "rating" | "textarea" | "text" | "select";

export type SkillQuestionDefinition = {
    id: string;
    label: string;
    prompt: string;
    type: SkillQuestionType;
    required: boolean;
    placeholder?: string;
    help?: string;
    options?: string[];
    min?: number;
    max?: number;
    minLength?: number;
};

export type SkillRoleQuestionnaire = {
    version: number;
    skillKey: string;
    roleLabel: string;
    intro: string;
    practicalPrompt: string;
    practicalMode: "written" | "drawing";
    questions: SkillQuestionDefinition[];
};

export type SkillQuestionnaireAnswers = Record<string, string | number>;

const PRACTICE_OPTIONS = [
    "Daily",
    "Several times a week",
    "Weekly",
    "A few times a month",
    "Occasionally",
];

const roleWithArticle = (roleLabel: string) =>
    `${/^[aeiou]/i.test(roleLabel) ? "an" : "a"} ${roleLabel}`;

const buildQuestions = (input: {
    roleLabel: string;
    fundamentals: string;
    workflow: string;
    contribution: string;
    practical: string;
    softwarePlaceholder: string;
}): SkillQuestionDefinition[] => [
    {
        id: "yearsExperience",
        label: "Years of experience",
        prompt: `How many years have you been practising as ${roleWithArticle(input.roleLabel)}?`,
        type: "number",
        required: true,
        min: 0,
        max: 60,
        help: "Decimals are fine for experience under one year.",
    },
    {
        id: "selfRating",
        label: "Skill self-rating",
        prompt: "How would you rate your current skill?",
        type: "rating",
        required: true,
        min: 1,
        max: 10,
        help: "Use 1 for beginner and 10 for expert-level professional work.",
    },
    {
        id: "fundamentals",
        label: "Core understanding",
        prompt: input.fundamentals,
        type: "textarea",
        required: true,
        minLength: 20,
        placeholder: "Explain the principles you rely on and how they affect your work.",
    },
    {
        id: "workflow",
        label: "Working approach",
        prompt: input.workflow,
        type: "textarea",
        required: true,
        minLength: 20,
        placeholder: "Walk reviewers through your decisions from start to finish.",
    },
    {
        id: "contribution",
        label: "Industry contribution",
        prompt: input.contribution,
        type: "textarea",
        required: true,
        minLength: 20,
        placeholder: "Describe the value this role adds to a development team.",
    },
    {
        id: "practiceFrequency",
        label: "Practice frequency",
        prompt: "How often do you deliberately practise or produce work in this role?",
        type: "select",
        required: true,
        options: PRACTICE_OPTIONS,
    },
    {
        id: "practicalResponse",
        label: "Practical test",
        prompt: input.practical,
        type: "textarea",
        required: true,
        minLength: 20,
        placeholder: "Explain your result, process, tradeoffs, and what reviewers should inspect.",
    },
    {
        id: "softwareUsed",
        label: "Software used",
        prompt: "What software, tools, or plugins do you usually use?",
        type: "text",
        required: true,
        minLength: 2,
        placeholder: input.softwarePlaceholder,
    },
];

type QuestionnaireBlueprint = Omit<
    SkillRoleQuestionnaire,
    "version" | "skillKey" | "roleLabel" | "questions"
> & {
    roleLabel: string;
    fundamentals: string;
    workflow: string;
    contribution: string;
    practical: string;
    softwarePlaceholder: string;
};

const BLUEPRINTS: Record<string, QuestionnaireBlueprint> = {
    artist: {
        roleLabel: "Artist",
        intro: "Show how you think, practise, and turn visual fundamentals into deliberate artwork.",
        practicalPrompt:
            "Draw a stylised fantasy potion bottle. Show a clear silhouette, believable material, lighting, and foreground/background detail across at least three layers.",
        practicalMode: "drawing",
        fundamentals:
            "Explain briefly what you understand about colour theory and how you use value, saturation, and contrast.",
        workflow:
            "Describe how you would draw a believable character with clear anatomy, gesture, and proportion.",
        contribution:
            "What does an artist contribute to the quality and development of an experience?",
        practical:
            "Complete the drawing test below, then explain your layer choices, focal point, and rendering decisions.",
        softwarePlaceholder: "Procreate, Photoshop, Clip Studio Paint...",
    },
    scripter: {
        roleLabel: "Scripter",
        intro: "Demonstrate reliable Luau thinking, secure systems design, and a practical debugging process.",
        practicalPrompt:
            "Design a secure round-based coin pickup system with server validation, respawning, and a client UI update.",
        practicalMode: "written",
        fundamentals:
            "Explain how you separate client and server responsibilities and prevent exploit-sensitive logic from being trusted to the client.",
        workflow:
            "Describe how you would diagnose and fix an intermittent performance or replication issue.",
        contribution:
            "What does a scripter contribute to the development, stability, and player experience of a game?",
        practical:
            "Explain how you would implement the practical brief, including architecture, edge cases, testing, and security.",
        softwarePlaceholder: "Roblox Studio, Rojo, Git, VS Code...",
    },
    builder: {
        roleLabel: "Builder",
        intro: "Show how you shape playable spaces that communicate clearly and perform well.",
        practicalPrompt:
            "Plan a compact coastal market hub with a clear player route, memorable landmark, and performance-conscious detail.",
        practicalMode: "written",
        fundamentals:
            "Explain how composition, scale, lighting, and navigation guide a player through an environment.",
        workflow:
            "Describe how you would take an environment from blockout to a polished, optimised Roblox scene.",
        contribution:
            "What does a builder contribute to gameplay, storytelling, and player retention?",
        practical:
            "Describe your blockout, material, lighting, detail, and optimisation choices for the practical brief.",
        softwarePlaceholder: "Roblox Studio, Blender, Substance 3D...",
    },
    designer: {
        roleLabel: "UI Designer",
        intro: "Demonstrate interface judgment, clear interaction hierarchy, and production-ready thinking.",
        practicalPrompt:
            "Design a responsive inventory screen for desktop and mobile with item filtering, selection details, and a clear primary action.",
        practicalMode: "written",
        fundamentals:
            "Explain how visual hierarchy, spacing, contrast, and accessibility make an interface easier to use.",
        workflow:
            "Describe how you turn a gameplay requirement into a tested interface flow and reusable design system.",
        contribution:
            "What does a UI designer contribute to usability, player confidence, and product quality?",
        practical:
            "Explain the layout, states, interaction flow, responsiveness, and accessibility decisions for the practical brief.",
        softwarePlaceholder: "Figma, Photoshop, Roblox Studio...",
    },
    modeler: {
        roleLabel: "Modeler",
        intro: "Show your command of form, topology, texturing, and real-time production constraints.",
        practicalPrompt:
            "Create or plan a stylised sci-fi supply crate suitable for Roblox, including clean topology, UVs, and game-ready textures.",
        practicalMode: "written",
        fundamentals:
            "Explain how topology, silhouette, UVs, materials, and polygon budget affect a real-time model.",
        workflow:
            "Describe your workflow from reference gathering and blockout through texturing, export, and in-engine checks.",
        contribution:
            "What does a modeler contribute to visual identity, performance, and production speed?",
        practical:
            "Explain the topology, texture, optimisation, and presentation decisions for the practical brief.",
        softwarePlaceholder: "Blender, Maya, Substance 3D Painter...",
    },
    animator: {
        roleLabel: "Animator",
        intro: "Demonstrate body mechanics, timing judgment, and a clean implementation workflow.",
        practicalPrompt:
            "Create or plan a three-action character set: idle, responsive sprint start, and a weighted overhead attack.",
        practicalMode: "written",
        fundamentals:
            "Explain how timing, spacing, anticipation, arcs, and weight make animation feel believable.",
        workflow:
            "Describe how you move from reference and blocking to polish, export, and in-game testing.",
        contribution:
            "What does an animator contribute to gameplay clarity, character, and player feedback?",
        practical:
            "Explain the posing, timing, transitions, and implementation decisions for the practical brief.",
        softwarePlaceholder: "Blender, Maya, Moon Animator...",
    },
    graphics: {
        roleLabel: "GFX Artist",
        intro: "Show how you create attention, communicate a promise, and maintain strong visual craft.",
        practicalPrompt:
            "Create or plan a launch thumbnail for a fantasy arena update with one hero subject, one clear action, and readable mobile-scale typography.",
        practicalMode: "written",
        fundamentals:
            "Explain how composition, lighting, colour, and typography create focus in promotional artwork.",
        workflow:
            "Describe how you develop a thumbnail or campaign asset from brief to final delivery and variants.",
        contribution:
            "What does a GFX artist contribute to discovery, brand trust, and player acquisition?",
        practical:
            "Explain the composition, lighting, typography, and mobile-readability decisions for the practical brief.",
        softwarePlaceholder: "Photoshop, Blender, Cinema 4D...",
    },
    sound: {
        roleLabel: "Composer / Sound Designer",
        intro: "Demonstrate musical intent, audio craft, and an understanding of interactive experiences.",
        practicalPrompt:
            "Create or plan a 30-second seamless exploration loop that can gain intensity without becoming distracting.",
        practicalMode: "written",
        fundamentals:
            "Explain how harmony, rhythm, motif, dynamics, and frequency balance shape mood and clarity.",
        workflow:
            "Describe how you move from a creative brief to a mixed, looping, implementation-ready track.",
        contribution:
            "What does a composer or sound designer contribute to emotion, feedback, and player immersion?",
        practical:
            "Explain the musical structure, instrumentation, mix, loop point, and adaptive layers for the practical brief.",
        softwarePlaceholder: "FL Studio, Ableton Live, Logic Pro...",
    },
};

const buildFallbackBlueprint = (skillKey: string): QuestionnaireBlueprint => {
    const roleLabel =
        SKILL_ROLES.find((role) => role.key === skillKey)?.label ?? skillKey;
    return {
        roleLabel,
        intro: `Show reviewers how you practise, make decisions, and deliver reliable ${roleLabel} work.`,
        practicalPrompt: `Describe a focused, production-ready ${roleLabel} task that demonstrates your strongest skills.`,
        practicalMode: "written",
        fundamentals: `Explain the core principles that define high-quality ${roleLabel} work.`,
        workflow: `Describe your workflow for taking a ${roleLabel} task from brief to reviewed delivery.`,
        contribution: `What does a ${roleLabel} contribute to a development team and its audience?`,
        practical: `Describe how you would complete the practical brief and how reviewers should evaluate the result.`,
        softwarePlaceholder: "List your primary tools, software, and plugins.",
    };
};

export const getSkillRoleQuestionnaire = (skillKey: string): SkillRoleQuestionnaire => {
    const blueprint = BLUEPRINTS[skillKey] ?? buildFallbackBlueprint(skillKey);
    return {
        version: 1,
        skillKey,
        roleLabel: blueprint.roleLabel,
        intro: blueprint.intro,
        practicalPrompt: blueprint.practicalPrompt,
        practicalMode: blueprint.practicalMode,
        questions: buildQuestions(blueprint),
    };
};

const sanitizeText = (value: unknown, maxLength = 2400) =>
    typeof value === "string"
        ? value.trim().replace(/\r\n/g, "\n").slice(0, maxLength)
        : "";

export const normalizeSkillQuestionnaireAnswers = (
    skillKey: string,
    input: unknown
): { answers: SkillQuestionnaireAnswers; error?: string } => {
    const questionnaire = getSkillRoleQuestionnaire(skillKey);
    const submitted =
        input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const answers: SkillQuestionnaireAnswers = {};

    for (const question of questionnaire.questions) {
        if (question.type === "number" || question.type === "rating") {
            const parsed = Number(submitted[question.id]);
            if (!Number.isFinite(parsed)) {
                if (question.required) {
                    return { answers, error: `Answer "${question.label}" before submitting.` };
                }
                continue;
            }
            if (
                (typeof question.min === "number" && parsed < question.min) ||
                (typeof question.max === "number" && parsed > question.max)
            ) {
                return {
                    answers,
                    error: `"${question.label}" must be between ${question.min} and ${question.max}.`,
                };
            }
            answers[question.id] = parsed;
            continue;
        }

        const value = sanitizeText(submitted[question.id]);
        if (question.required && !value) {
            return { answers, error: `Answer "${question.label}" before submitting.` };
        }
        if (question.minLength && value.length < question.minLength) {
            return {
                answers,
                error: `"${question.label}" must be at least ${question.minLength} characters.`,
            };
        }
        if (question.type === "select" && question.options?.length && value) {
            if (!question.options.includes(value)) {
                return { answers, error: `Choose a valid option for "${question.label}".` };
            }
        }
        if (value) answers[question.id] = value;
    }

    return { answers };
};

export const normalizePracticalDrawing = (value: unknown) => {
    if (typeof value !== "string" || !value.length) return null;
    if (value.length > 800_000) return null;
    return /^data:image\/(?:png|webp);base64,[a-z0-9+/=]+$/i.test(value)
        ? value
        : null;
};
