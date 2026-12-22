// SSE source_url frames from a tool output.
//
// web_search returns rows with `url`; search_external_problems returns rows
// with `sourceUrl` (and contest metadata instead of a title). Both routes
// share this helper so every returned external sourceUrl emits a frame and
// inline citation cards can resolve it.

export function sourceUrlRows(output) {
  const results = Array.isArray(output?.results)
    ? output.results
    : Array.isArray(output?.matches)
      ? output.matches
      : [];
  return results
    .map((row) => {
      const url = String(row?.sourceUrl || row?.url || '').trim();
      if (!url) return null;
      let title = String(row?.title || '').trim();
      if (!title && row?.contest) {
        const number = row.slot != null ? row.slot : row.problemNumber;
        const meta = [row.contest, row.year, row.round, number != null ? `#${number}` : '']
          .filter((part) => part !== undefined && part !== null && String(part).trim() !== '')
          .join(' ');
        title = `${meta}${row.keyMechanism ? ` — ${row.keyMechanism}` : ''}`;
      }
      return { url, title: String(title || url).slice(0, 160) };
    })
    .filter(Boolean);
}

export function sourceUrlFrames(output, toolCallId = 'source') {
  const id = toolCallId || 'source';
  return sourceUrlRows(output).map((row, index) => ({
    type: 'source_url',
    sourceId: `${id}:${index}`,
    title: row.title,
    url: row.url,
  }));
}

/**
 * External URLs (web references and corpus sourceUrl rows) go first so inline
 * [1], [2] markers limit the citation cards to those rows even when an earlier
 * workspace tool returned internal problem links in the same turn.
 */
export function prioritizeExternalSources(sources = []) {
  const corpus = [];
  const external = [];
  const internal = [];
  for (const source of Array.isArray(sources) ? sources : []) {
    if (!source) continue;
    const href = String(source.path || source.url || '').trim();
    if (source.sourceKind === 'external_corpus') corpus.push(source);
    else if (/^https?:\/\//i.test(href)) external.push(source);
    else internal.push(source);
  }
  return [...corpus, ...external, ...internal];
}

export default { sourceUrlRows, sourceUrlFrames, prioritizeExternalSources };
