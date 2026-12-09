const PROFANITY_WORDS = [
    "asshole",
    "bastard",
    "bitch",
    "bullshit",
    "cock",
    "cunt",
    "dick",
    "fag",
    "faggot",
    "fuck",
    "fuckass",
    "motherfucker",
    "nigga",
    "nigger",
    "pussy",
    "rape",
    "retard",
    "shit",
    "slut",
    "whore",
];

const PROFANITY_REGEX = new RegExp(`\\b(${PROFANITY_WORDS.join("|")})\\b`, "gi");

export const maskProfanity = (value: string) =>
    value.replace(PROFANITY_REGEX, (match) => "*".repeat(match.length));

export const sanitizeUserText = (value: string) =>
    maskProfanity(String(value ?? "")).trim();

export const sanitizeOptionalText = (value?: string | null) =>
    typeof value === "string" && value.trim().length
        ? sanitizeUserText(value)
        : null;

export const sanitizeTextList = (values: string[]) =>
    values.map((value) => sanitizeUserText(value)).filter(Boolean);

export const sanitizeDisplayName = (value?: string | null) =>
    typeof value === "string" && value.trim().length
        ? maskProfanity(value.trim())
        : "";
