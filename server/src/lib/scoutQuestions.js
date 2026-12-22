/**
 * Structured multiple-choice questions for Scout.
 *
 * A turn can ask the member up to five questions in one card. Every question
 * has two to six short options and the client adds an Other choice with a
 * free-text answer automatically. Nothing here stores state: the tool result
 * carries a proposal, the route saves its bounded payload, and the member's
 * answers come back as the next normal chat message.
 */

export const MAX_SCOUT_QUESTIONS = 5;
export const MAX_SCOUT_QUESTION_OPTIONS = 6;
export const MAX_SCOUT_QUESTION_CHARS = 300;
export const MAX_SCOUT_OPTION_CHARS = 120;
export const MAX_SCOUT_ANSWER_CHARS = 300;

const cleanText = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const questionsError = () => ({
  ok: false,
  code: 'INVALID_QUESTIONS',
  message: 'Ask 1 to 5 questions in one call, each with 2 to 6 options. Do not include an Other option; the card adds it.',
});

/** Normalise and bound the model's question list. Extra questions past five are dropped. */
export function normalizeScoutQuestions(rawQuestions) {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) return questionsError();
  const picked = rawQuestions.slice(0, MAX_SCOUT_QUESTIONS);
  const questions = [];
  for (let index = 0; index < picked.length; index += 1) {
    const item = picked[index];
    if (!item || typeof item !== 'object' || Array.isArray(item)) return questionsError();
    const question = cleanText(item.question, MAX_SCOUT_QUESTION_CHARS);
    if (!question) return questionsError();
    const rawOptions = Array.isArray(item.options) ? item.options : [];
    const seen = new Set();
    const options = [];
    for (const rawOption of rawOptions) {
      const option = cleanText(rawOption, MAX_SCOUT_OPTION_CHARS);
      if (!option) continue;
      const key = option.toLowerCase();
      // The card renders its own Other text answer, so an option literally
      // named Other would duplicate it. Repeated labels add no information.
      if (key === 'other' || seen.has(key)) continue;
      seen.add(key);
      options.push(option);
      if (options.length >= MAX_SCOUT_QUESTION_OPTIONS) break;
    }
    if (options.length < 2) return questionsError();
    questions.push({ id: `q${index + 1}`, question, options });
  }
  return { ok: true, questions };
}

/** Tool result and proposal shared by live Scout and the demo workspace. */
export function askQuestionsToolResult(args = {}) {
  const normalized = normalizeScoutQuestions(args?.questions);
  if (!normalized.ok) {
    return {
      payload: {
        error: normalized.code,
        message: normalized.message,
        count: 0,
      },
    };
  }
  return {
    payload: {
      asked: true,
      count: normalized.questions.length,
      questions: normalized.questions,
      message:
        'The question card is now shown to the member. Their answers will arrive in their next message. Keep your reply to one short sentence pointing to the card; do not repeat the questions or options as a list.',
    },
    proposal: {
      type: 'questions',
      questions: normalized.questions,
    },
  };
}

/**
 * Validate answers against the stored question card. Every question must have
 * a listed option or a non-empty Other answer; answers are stored in card
 * order so a reload renders the same summary.
 */
export function normalizeScoutAnswers(rawAnswers, rawQuestions = []) {
  const expected = Array.isArray(rawQuestions) ? rawQuestions.slice(0, MAX_SCOUT_QUESTIONS) : [];
  const invalid = {
    ok: false,
    code: 'INVALID_ANSWERS',
    message: 'Answer every question with a listed option or an Other text answer.',
  };
  if (!expected.length) return invalid;
  if (!Array.isArray(rawAnswers) || rawAnswers.length !== expected.length) return invalid;
  const answers = [];
  for (let index = 0; index < expected.length; index += 1) {
    const question = expected[index];
    const given = rawAnswers[index];
    if (!question || typeof question !== 'object' || !given || typeof given !== 'object' || Array.isArray(given)) return invalid;
    const questionId = String(question.id || `q${index + 1}`);
    if (given.questionId != null && String(given.questionId) !== questionId) return invalid;
    if (typeof given.answer !== 'string') return invalid;
    const answer = cleanText(given.answer, MAX_SCOUT_ANSWER_CHARS);
    if (!answer) return invalid;
    const other = given.other === true;
    const options = Array.isArray(question.options) ? question.options.map((option) => String(option)) : [];
    if (!other && !options.includes(answer)) return invalid;
    answers.push({
      questionId,
      question: cleanText(question.question, MAX_SCOUT_QUESTION_CHARS),
      answer,
      other,
    });
  }
  return { ok: true, answers };
}
