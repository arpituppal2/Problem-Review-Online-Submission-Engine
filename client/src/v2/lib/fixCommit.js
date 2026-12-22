/**
 * Build the PUT body for a commit from the Fix desk.
 *
 * Blind review hides the answer and worked solution from an editor who has not
 * reviewed the problem, so those editors get empty textareas. Sending the empty
 * strings back would erase the key; the fields stay out of the payload instead,
 * and the server accepts statement, difficulty and tag changes without them.
 */
export const fixCommitPayload = ({
  problem,
  statement,
  solution,
  answer,
  difficulty,
  topics,
  commitMessage,
  scoutAssisted = false,
}) => {
  const payload = {
    latex: statement,
    difficulty: String(difficulty),
    quality: String(difficulty),
    topics,
    commitMessage,
    ...(scoutAssisted ? { scoutAssisted: true } : {}),
    baseUpdatedAt: problem?.updatedAt,
  };
  if (!problem?.solutionHidden) {
    payload.solution = solution;
    payload.answer = answer;
  }
  return payload;
};
