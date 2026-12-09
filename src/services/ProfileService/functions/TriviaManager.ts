// Dependencies
import Cache from "node-cache";
import { Prisma } from "@utils/prisma";
import {
    getQuestions,
    QuestionDifficulties,
    QuestionTypes,
} from "open-trivia-db";

// ID Generator
import { customAlphabet } from "nanoid";
const idAlphabet = customAlphabet("0123456789", 18);

// Trivia Cache
const triviaCache = new Cache({ stdTTL: 60 });

// F: Create Trivia Session
export const createTriviaSession = async function (userid: string) {
    // Generate Trivia Question
    const triviaQuestion = await getQuestions({
        amount: 1,
        difficulty: QuestionDifficulties.Easy,
        type: QuestionTypes.Multiple,
        category: "General Knowledge",
    });

    // Create Data
    const sessionData: TriviaSessionType = {
        session_id: idAlphabet(),
        author_id: userid,

        question_title: triviaQuestion[0].value,

        all_answers: triviaQuestion[0].allAnswers,
        correct_answer: triviaQuestion[0].correctAnswer,
    };

    // Set Session
    triviaCache.set(sessionData.session_id, sessionData);

    // Return Trivia Session
    return sessionData;
};

// F: Fetch Trivia Session
export const fetchTriviaSession = function (sessionid: string) {
    // Fetch Trivia Session
    const triviaSession = triviaCache.get(sessionid) as TriviaSessionType;
    if (!triviaSession) return null;

    // Return Session
    return triviaSession;
};

// T: Trivia Session Object Type
export type TriviaSessionType = {
    session_id: string;
    author_id: string;

    question_title: string;

    all_answers: Array<string>;
    correct_answer: string;
};
