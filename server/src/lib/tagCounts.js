// Counts the active problem bank per tag. Keys are lower-cased so older
// problems that stored a tag with different casing still roll up under the
// catalog entry. A problem with the same tag twice counts once.
export const countProblemsByTag = (problems = []) => {
  const list = Array.isArray(problems) ? problems : [];
  const counts = {};
  let taggedProblems = 0;

  for (const problem of list) {
    const seen = new Set();
    for (const raw of problem?.topics || []) {
      const key = String(raw || '').trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      counts[key] = (counts[key] || 0) + 1;
    }
    if (seen.size) taggedProblems += 1;
  }

  return { counts, totalProblems: list.length, taggedProblems };
};