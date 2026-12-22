// Same math delimiters as the shared Markdown renderer. Skip code spans and
// ordinary code fences; explicitly tagged TeX fences remain copyable as source.
const SOURCE = /```([\w-]*)[^\S\n]*\n?([\s\S]*?)```|`[^`\n]+`|(?<!\\)\$\$((?:\\[\s\S]|(?!\$\$)[\s\S])+?)\$\$|(?<!\\)\\\[([\s\S]+?)\\\]|(?<!\\)\$((?:\\[\s\S]|[^$\n])+?)\$|(?<!\\)\\\(([\s\S]+?)\\\)/g;

export function extractLatex(text = '') {
  return [...text.matchAll(SOURCE)].flatMap(([full, lang, code, ...math]) => {
    if (lang !== undefined) return /^(?:tex|latex)$/i.test(lang) ? [code.trim()] : [];
    return math.some((value) => value !== undefined) ? [full] : [];
  }).filter(Boolean).join('\n\n');
}

export async function copyScoutText(text) {
  if (!text || !navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
  await navigator.clipboard.writeText(text);
}
