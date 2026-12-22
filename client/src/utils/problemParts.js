export const PART_LABELS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export const newProblemPart = (index = 0) => ({
  label: PART_LABELS[index] || String(index + 1),
  statement: '',
  solution: '',
  answer: '',
});

export const resizeProblemParts = (parts = [], count = 2) => {
  const safeCount = Math.min(20, Math.max(1, Number.parseInt(count, 10) || 1));
  return Array.from({ length: safeCount }, (_, index) => ({
    ...newProblemPart(index),
    ...(parts[index] || {}),
    label: PART_LABELS[index] || String(index + 1),
  }));
};

export const normalizeProblemParts = (parts = []) =>
  parts
    .map((part, index) => ({
      label: String(part.label || PART_LABELS[index] || index + 1).trim(),
      statement: String(part.statement || '').trim(),
      solution: String(part.solution || '').trim(),
      answer: String(part.answer || '').trim(),
    }))
    .filter((part) => part.statement || part.solution || part.answer);

export const isValidMultipart = (parts = []) => {
  const clean = normalizeProblemParts(parts);
  const labels = clean.map((part) => part.label.toLowerCase());
  return (
    clean.length >= 2 &&
    labels.length === new Set(labels).size &&
    clean.every((part) => part.statement && part.solution && part.answer)
  );
};

export const formatMultipartField = (parts = [], key, preamble = '') => {
  const clean = normalizeProblemParts(parts);
  const body = clean.map((part) => `[Part ${part.label}]\n${part[key] || ''}`.trim()).join('\n\n');
  return [String(preamble || '').trim(), body].filter(Boolean).join('\n\n');
};

export const parseMultipartField = (content = '') => {
  const str = String(content || '');
  const marker = /^\[Part\s+([^\]]+)\]\s*$/gim;
  const matches = [...str.matchAll(marker)];
  if (matches.length < 2) return { preamble: str.trim(), parts: [] };

  const preamble = str.slice(0, matches[0].index).trim();
  const parts = matches.map((match, index) => {
    const start = match.index + match[0].length;
    const end = matches[index + 1]?.index ?? str.length;
    return {
      label: match[1].trim(),
      content: str.slice(start, end).trim(),
    };
  });
  return { preamble, parts };
};

export const parseProblemParts = (problem = {}) => {
  const statement = parseMultipartField(problem.latex);
  if (statement.parts.length < 2) return null;
  const solution = parseMultipartField(problem.solution);
  const answer = parseMultipartField(problem.answer);

  const findPart = (list, label, index) =>
    list.find((part) => part.label.toLowerCase() === label.toLowerCase()) || list[index] || {};

  return {
    preamble: statement.preamble,
    solutionParts: solution.parts.length
      ? solution.parts.map((part) => ({
          label: part.label,
          solution: part.content,
        }))
      : solution.preamble
        ? [{ label: PART_LABELS[0], solution: solution.preamble }]
        : [],
    parts: statement.parts.map((part, index) => ({
      label: part.label,
      statement: part.content,
      solution: findPart(solution.parts, part.label, index).content || '',
      answer: findPart(answer.parts, part.label, index).content || '',
    })),
  };
};

export const formatReviewPartAnswers = (parts = [], answers = {}) =>
  parts.map((part) => `[Part ${part.label}]\n${String(answers[part.label] || '').trim()}`).join('\n\n');
