/**
 * Deterministic & AI review grading (V2 §8.5).
 *
 * Compares the reviewer's answer with the problem's recorded answer,
 * detects mathematical equivalence, distinguishes minor arithmetic calculation slips
 * from conceptual/way-off errors, and rejects placeholders.
 */
import { compareAnswers } from './answerCheck.js';

const stripMath = (value) =>
  String(value ?? '')
    .replace(/\\left|\\right/g, '')
    .replace(/\\[,;:!]/g, '')
    .replace(/\\text\s*\{([^}]*)\}/g, '$1')
    .replace(/\\mathrm\s*\{([^}]*)\}/g, '$1')
    .replace(/[${}]/g, '')
    .replace(/\\dfrac|\\frac/g, '/')
    .replace(/\\cdot|\\times/g, '*')
    .replace(/\s+/g, ' ')
    .trim();

export const normalizeAnswer = (value) =>
  stripMath(value)
    .toLowerCase()
    .replace(/\s*([=*/+-])\s*/g, '$1')
    .replace(/[.,;]+$/g, '')
    .trim();

/**
 * Detects whether a submitted answer represents an arithmetic calculation error
 * rather than being fundamentally way off.
 */
export const detectArithmeticError = (submittedRaw, officialRaw) => {
  const subStr = normalizeAnswer(submittedRaw);
  const offStr = normalizeAnswer(officialRaw);

  if (!subStr || !offStr) return null;

  // Placeholder check: "test", "asdf", "skip", etc. are NOT arithmetic errors
  if (/^(test|testing|asdf|skip|none|foo|bar|check|idk|\?+)$/i.test(subStr)) {
    return null;
  }

  const parseNum = (str) => {
    if (!str) return NaN;
    if (str.includes('/')) {
      const parts = str.split('/');
      if (parts.length === 2) {
        const n = Number(parts[0]);
        const d = Number(parts[1]);
        if (d && !Number.isNaN(n) && !Number.isNaN(d)) return n / d;
      }
    }
    const n = Number(str);
    return Number.isFinite(n) ? n : NaN;
  };

  const subNum = parseNum(subStr);
  const offNum = parseNum(offStr);

  if (!Number.isNaN(subNum) && !Number.isNaN(offNum)) {
    // 1. Sign error: e.g. -14 vs 14
    if (subNum !== 0 && subNum === -offNum) {
      return {
        isArithmetic: true,
        score: 0.7,
        verdict: 'arithmetic_error',
        summary: 'Minor sign error — magnitude matches the recorded answer.',
      };
    }

    // 2. Small integer calculation slip: off by 1 or 2 (e.g. 15 vs 14, 13 vs 14)
    const diff = Math.abs(subNum - offNum);
    if (Number.isInteger(subNum) && Number.isInteger(offNum) && (diff === 1 || diff === 2)) {
      return {
        isArithmetic: true,
        score: 0.7,
        verdict: 'arithmetic_error',
        summary: `Minor arithmetic error — off by ${diff} from the recorded answer.`,
      };
    }

    // 3. Small relative calculation error (within 5%)
    if (offNum !== 0 && diff / Math.abs(offNum) <= 0.05) {
      return {
        isArithmetic: true,
        score: 0.7,
        verdict: 'arithmetic_error',
        summary: 'Minor calculation error — close to the recorded answer.',
      };
    }

    // 4. Inverted fraction: e.g. 4/3 vs 3/4
    if (subNum !== 0 && Math.abs(subNum - (1 / offNum)) < 1e-6) {
      return {
        isArithmetic: true,
        score: 0.7,
        verdict: 'arithmetic_error',
        summary: 'Reciprocal error — inverted fraction.',
      };
    }

    // 5. Factor of 2 slip
    if (offNum !== 0 && (Math.abs(subNum - 2 * offNum) < 1e-6 || Math.abs(subNum - offNum / 2) < 1e-6)) {
      return {
        isArithmetic: true,
        score: 0.7,
        verdict: 'arithmetic_error',
        summary: 'Factor of 2 arithmetic error.',
      };
    }

    // 6. Complementary angle or probability slip (1-p, 90-x, 180-x, 360-x)
    for (const total of [1, 90, 180, 360]) {
      if (Math.abs(subNum + offNum - total) < 1e-6) {
        return {
          isArithmetic: true,
          score: 0.7,
          verdict: 'arithmetic_error',
          summary: `Complementary arithmetic slip (sum is ${total}).`,
        };
      }
    }

    // 7. Digit transposition (e.g. 14 vs 41, 134 vs 143)
    const subDigits = String(Math.abs(subNum)).split('').sort().join('');
    const offDigits = String(Math.abs(offNum)).split('').sort().join('');
    if (subDigits.length >= 2 && subDigits === offDigits && String(subNum) !== String(offNum)) {
      return {
        isArithmetic: true,
        score: 0.7,
        verdict: 'arithmetic_error',
        summary: 'Digit transposition error.',
      };
    }
  }

  return null;
};

/**
 * @param {object} args
 * @param {string} args.answer           the reviewer's submitted answer
 * @param {string} args.officialAnswer   the problem's recorded answer
 * @param {boolean} [args.appealed]      true on the single re-grade
 * @param {boolean} [args.detectArithmetic] whether to detect arithmetic errors
 * @param {string} [args.work]           the reviewer's work
 * @returns {{ score: number|null, summary: string, status: 'graded'|'failed', verdict?: string, isArithmeticError?: boolean, isPlaceholder?: boolean }}
 */
export const gradeAnswer = ({
  answer,
  officialAnswer,
  appealed = false,
  detectArithmetic = false,
  work = '',
}) => {
  const submitted = normalizeAnswer(answer);
  const official = normalizeAnswer(officialAnswer);

  if (!submitted) {
    return {
      score: 0,
      summary: 'No answer was submitted, so the attempt could not earn credit.',
      status: 'graded',
      verdict: 'empty',
    };
  }
  if (!official) {
    return {
      score: null,
      summary: 'This problem has no recorded answer yet, so the attempt needs a human grade.',
      status: 'failed',
      verdict: 'unknown',
    };
  }
  if (submitted === official) {
    return {
      score: 1,
      summary: appealed
        ? 'Re-grade: the submitted answer still matches the recorded answer.'
        : 'Correct answer.',
      status: 'graded',
      verdict: 'correct',
    };
  }

  const equivalence = compareAnswers(officialAnswer, answer);
  if (equivalence.equivalent) {
    return {
      score: 1,
      summary: appealed
        ? `Re-grade: the submitted answer is still mathematically equivalent (${equivalence.note.replace(/\.$/, '')}).`
        : `Correct answer — mathematically equivalent (${equivalence.note.replace(/\.$/, '')}).`,
      status: 'graded',
      verdict: 'correct',
    };
  }

  // Placeholder check: "test", "asdf"
  if (/^(test|testing|asdf|skip|none|foo|bar|check|idk|\?+)$/i.test(submitted)) {
    return {
      score: 0,
      summary: 'Placeholder answer submitted — no credit earned.',
      status: 'graded',
      verdict: 'way_off',
      isPlaceholder: true,
    };
  }

  if (detectArithmetic) {
    const arith = detectArithmeticError(answer, officialAnswer);
    if (arith) {
      return {
        score: arith.score,
        summary: appealed ? `Re-grade: ${arith.summary}` : arith.summary,
        status: 'graded',
        verdict: arith.verdict,
        isArithmeticError: true,
      };
    }
  }

  return {
    score: 0,
    summary: appealed
      ? 'Re-grade: the submitted answer still does not match the recorded answer.'
      : 'The submitted answer does not match the recorded answer.',
    status: 'graded',
    verdict: 'way_off',
  };
};

/**
 * Grades an attempt using deterministic matching, arithmetic error detection,
 * and AI reasoning when configured.
 */
export const gradeAnswerWithAi = async ({
  answer,
  officialAnswer,
  work = '',
  solution = '',
  appealed = false,
}) => {
  const base = gradeAnswer({
    answer,
    officialAnswer,
    work,
    appealed,
    detectArithmetic: true,
  });

  if (base.score === 1 || base.isPlaceholder) {
    return base;
  }

  const hasAiKey = Boolean(process.env.NVIDIA_NIM_API_KEY);
  if (hasAiKey && String(work).trim().length >= 10 && String(solution).trim().length >= 10) {
    try {
      const { callNvidiaNim } = await import('./nvidiaNimClient.js');
      const messages = [
        {
          role: 'system',
          content: `You are an Olympiad math tournament judge. Evaluate the student's work and answer against the official solution and answer.
Determine if the attempt is:
1. "correct" (score: 1.0): mathematically correct or equivalent.
2. "arithmetic_error" (score: 0.7): valid reasoning and method, but calculation slip, sign error, or minor arithmetic error.
3. "way_off" (score: 0.0): incorrect approach, guessing, placeholder, or fundamentally flawed.

Respond with ONLY valid JSON:
{"verdict": "correct"|"arithmetic_error"|"way_off", "score": 1.0|0.7|0.0, "reason": "brief 1-sentence reason"}`,
        },
        {
          role: 'user',
          content: `Problem Official Answer: ${officialAnswer}\nProblem Official Solution: ${solution}\n\nStudent Work: ${work}\nStudent Answer: ${answer}`,
        },
      ];

      const res = await callNvidiaNim({ messages, maxTokens: 180, temperature: 0.1 });
      const rawText = res?.choices?.[0]?.message?.content || '';
      const match = rawText.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        if (parsed.verdict === 'arithmetic_error' || (typeof parsed.score === 'number' && parsed.score >= 0.5 && parsed.score < 0.95)) {
          return {
            score: 0.7,
            status: 'graded',
            verdict: 'arithmetic_error',
            isArithmeticError: true,
            summary: parsed.reason || 'AI Grader: Minor arithmetic error — underlying reasoning is sound.',
          };
        }
        if (parsed.verdict === 'correct' || parsed.score >= 0.95) {
          return {
            score: 1.0,
            status: 'graded',
            verdict: 'correct',
            summary: parsed.reason || 'AI Grader: Valid solution.',
          };
        }
        if (parsed.verdict === 'way_off' || parsed.score === 0) {
          return {
            score: 0.0,
            status: 'graded',
            verdict: 'way_off',
            summary: parsed.reason || 'AI Grader: The submitted work does not match the solution.',
          };
        }
      }
    } catch {
      // Fall through to deterministic base
    }
  }

  return base;
};
