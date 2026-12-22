/**
 * Line diff for version history. Revisions are field deltas, not patches, so
 * the client compares the two values it already has. That keeps the comparison
 * exact without a second server shape.
 *
 * The LCS table is bounded: a huge statement falls back to "all removed, then
 * all added" rather than allocating a table that could freeze the page.
 */
const MAX_CELLS = 400000;

const split = (value) => {
  const text = String(value ?? '').replace(/\r\n/g, '\n');
  return text === '' ? [] : text.split('\n');
};

export function diffLines(before, after) {
  const a = split(before);
  const b = split(after);

  if (a.length * b.length > MAX_CELLS) {
    return [
      ...a.map((text) => ({ type: 'del', text })),
      ...b.map((text) => ({ type: 'add', text })),
    ];
  }

  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i][j] =
        a[i] === b[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const rows = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      rows.push({ type: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      rows.push({ type: 'del', text: a[i] });
      i += 1;
    } else {
      rows.push({ type: 'add', text: b[j] });
      j += 1;
    }
  }
  while (i < a.length) rows.push({ type: 'del', text: a[i++] });
  while (j < b.length) rows.push({ type: 'add', text: b[j++] });
  return rows;
}
