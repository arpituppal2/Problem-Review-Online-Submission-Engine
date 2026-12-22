import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  InlineCitation,
  InlineCitationCard,
  InlineCitationCardBody,
  InlineCitationCardTrigger,
  InlineCitationSource,
} from '../../components/ai-elements/inline-citation.jsx';
import {
  isExternalSourceHref,
  isSelfReferentialProseGithubUrl,
  safeSourceHref,
  sourceDisplayTitle,
  sourceHostname,
} from '../../lib/sourceLinks.js';
import { isInternalProblemLink } from '../../lib/problemPreviewLinks.js';
import { useProblemPeek } from '../components/ProblemPeek.jsx';
import ScoutCodeBlock from './ScoutCodeBlock.jsx';

const EXCLUDED_TAGS = new Set(['a', 'code', 'kbd', 'pre', 'samp', 'script', 'style']);
const decodeHtml = (value = '') => String(value)
  .replace(/&#39;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/&gt;/g, '>')
  .replace(/&lt;/g, '<')
  .replace(/&amp;/g, '&');
const decodeAttr = decodeHtml;

export const citationLink = safeSourceHref;

const citeKey = (raw) => {
  const href = citationLink(raw);
  return href ? href.replace(/#.*$/, '').replace(/\/+$/, '') : '';
};

/**
 * Turn source citations in rendered Markdown into inline citation slots.
 *
 * A Markdown link that points at a stored source becomes an inline citation,
 * and `[n]` markers outside code, pre and link regions do the same. Each slot
 * is filled with a React Inline Citation portal so source labels and URLs are
 * rendered as escaped props rather than HTML strings.
 */
const CODE_BLOCK_RE = /<pre class="v2-disc-pre"(?: data-lang="([^"]*)")?><code class="v2-disc-code">([\s\S]*?)<\/code><\/pre>/g;

/** Replace rendered code blocks with slots for interactive Scout code blocks. */
export const prepareCodeBlocks = (html) => {
  const codeBlocks = [];
  if (!html) return { html, codeBlocks };
  const output = html.replace(CODE_BLOCK_RE, (match, rawLang, rawCode) => {
    const index = codeBlocks.length;
    codeBlocks.push({
      lang: decodeHtml(rawLang || '').trim(),
      code: decodeHtml(rawCode || ''),
    });
    return `<span data-scout-code="${index}" class="scout-code-slot"></span>`;
  });
  return { html: output, codeBlocks };
};

const FIX_PATH_RE = /^\/problems?\/[^/]+\/fix\/?(?:[?#].*)?$/i;
const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A bare problem code beside its own citation pill reads as a duplicate. */
const dedupeProblemCitationLabels = (html, citations) => {
  let next = html;
  citations.forEach((citation, index) => {
    const href = String(citation?.href || '');
    if (!/^\/problems?\//i.test(href)) return;
    const label = String(citation?.source?.label || '').trim();
    if (!label || label.length > 80) return;
    const slot = `<span data-scout-citation="${index}" class="scout-citation-slot"></span>`;
    const escapedLabel = escapeRegExp(label);
    const labelToken = `(?:<code\\b[^>]*>${escapedLabel}</code>|(?<![A-Za-z0-9-])${escapedLabel}(?![A-Za-z0-9-]))`;
    const before = new RegExp(`(\\s*)(?:${labelToken}\\s*)+${escapeRegExp(slot)}`, 'gi');
    next = next.replace(before, (match, lead) => `${lead}${slot}`);
    const after = new RegExp(`${escapeRegExp(slot)}(\\s*)(?:${labelToken}\\s*)+`, 'gi');
    next = next.replace(after, (match, _lead, offset, whole) => {
      const nextChar = whole[offset + match.length] || '';
      return (!nextChar || /^[\s.,;:!?)\]<]/.test(nextChar)) ? slot : `${slot} `;
    });
  });
  return next;
};

const AGGREGATE_COUNT_RE =
  /\b(?:active|archived|total|published|draft|ready|endorsed|needs review|in review|idea)\s+(?:problems?|count|items?|rows?)\s*[:=—-]?\s*\d+|\b\d+\s+(?:active|archived|published|total)\s+(?:problems?|items?|rows?)\b|\b(?:active|archived|published|total)\s*[:=—-]\s*\d+\b/i;
/** Aggregate workspace totals are not evidence for one problem; drop any pill
 * attached to a count such as `Active Problems: 30` or `Archived Problems: 20`. */
const stripAggregateCountCitations = (html, citations) => {
  if (!html || !Array.isArray(citations) || !citations.length) return { html, citations };
  const segments = html.split(/(<br\s*\/?>|<\/p>|<\/li>|\n)/i);
  let changed = false;
  const cleaned = segments
    .map((segment) => {
      const plainText = segment.replace(/<[^>]*>/g, ' ');
      if (!AGGREGATE_COUNT_RE.test(plainText) || !segment.includes('data-scout-citation')) return segment;
      changed = true;
      return segment.replace(/\s*<span data-scout-citation="\d+" class="scout-citation-slot"><\/span>/g, '');
    })
    .join('');
  if (!changed) return { html, citations };
  const used = new Set();
  for (const match of cleaned.matchAll(/data-scout-citation="(\d+)"/g)) used.add(Number(match[1]));
  const remap = new Map();
  const nextCitations = [];
  citations.forEach((citation, index) => {
    if (!used.has(index)) return;
    remap.set(index, nextCitations.length);
    nextCitations.push(citation);
  });
  const nextHtml = cleaned.replace(/data-scout-citation="(\d+)"/g, (match, raw) => {
    const mapped = remap.get(Number(raw));
    return mapped === undefined ? match : `data-scout-citation="${mapped}"`;
  });
  return { html: nextHtml, citations: nextCitations };
};

export const prepareCitations = (html, sources) => {
  const list = Array.isArray(sources) ? sources : [];
  if (!html || !list.length) return { html, citations: [] };
  const citations = [];
  const pushCitation = (number, source, href) => {
    const index = citations.length;
    citations.push({ number, source, href });
    return `<span data-scout-citation="${index}" class="scout-citation-slot"></span>`;
  };
  const sourceIndex = new Map();
  list.forEach((source, index) => {
    const key = citeKey(source?.path);
    if (key && !sourceIndex.has(key)) sourceIndex.set(key, index);
  });

  let output = html.replace(/<a\b[^>]*href="([^"]*)"[^>]*>[\s\S]*?<\/a>/gi, (match, rawHref) => {
    const decodedHref = decodeAttr(rawHref);
    if (isSelfReferentialProseGithubUrl(decodedHref)) {
      return match.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '');
    }
    // Fix-page links stay real links: they open the editor rather than the preview.
    if (FIX_PATH_RE.test(decodedHref)) return match;
    const index = sourceIndex.get(citeKey(decodedHref));
    if (index === undefined) return match;
    const source = list[index];
    const href = citationLink(source?.path);
    return href ? pushCitation(index + 1, source, href) : match;
  });

  const excludedStack = [];
  output = output.replace(/<[^>]+>|[^<]+/g, (token) => {
    if (token.startsWith('<')) {
      const close = /^<\s*\/\s*([a-zA-Z0-9-]+)/.exec(token);
      const open = /^<\s*([a-zA-Z0-9-]+)/.exec(token);
      const name = (close?.[1] || open?.[1] || '').toLowerCase();
      if (name && EXCLUDED_TAGS.has(name)) {
        if (close) {
          const last = excludedStack.lastIndexOf(name);
          if (last >= 0) excludedStack.splice(last, 1);
        } else if (!/\/\s*>$/.test(token)) {
          excludedStack.push(name);
        }
      }
      return token;
    }
    if (excludedStack.length) return token;
    return token.replace(/\[(\d+)\]/g, (match, rawNumber) => {
      const number = Number(rawNumber);
      const source = list[number - 1];
      const href = citationLink(source?.path);
      if (!source || !href) return match;
      return pushCitation(number, source, href);
    });
  });

  const deduped = dedupeProblemCitationLabels(output, citations);
  const stripped = stripAggregateCountCitations(deduped, citations);
  return { ...stripped, html: addFixLinkPunctuation(stripped.html, stripped.citations) };
};

/** A fix-page citation renders as `Fix CODE`; make sure a sentence that runs
 * straight into it ends with punctuation first (`... 1780 Elo. Fix JL-0004`). */
const addFixLinkPunctuation = (html, citations) => {
  let next = html;
  citations.forEach((citation, index) => {
    const href = String(citation?.href || '');
    if (!FIX_PATH_RE.test(href)) return;
    const slot = `<span data-scout-citation="${index}" class="scout-citation-slot"></span>`;
    const at = next.indexOf(slot);
    if (at < 0) return;
    const visibleBefore = next.slice(0, at).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trimEnd();
    const last = visibleBefore.slice(-1);
    if (!last || !/[A-Za-z0-9\)\]]/.test(last)) return;
    const trimmed = next.slice(0, at).replace(/\s+$/, '');
    next = `${trimmed}. ${next.slice(at)}`;
  });
  return next;
};

const problemPreviewId = (href) => {
  if (!isInternalProblemLink(href)) return '';
  try {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const url = new URL(href, origin);
    const match = url.pathname.match(/^\/problems?\/([^/]+)\/?$/i);
    return match ? decodeURIComponent(match[1]) : '';
  } catch {
    return '';
  }
};

function ScoutCitation({ citation }) {
  const { number, source, href } = citation;
  const peek = useProblemPeek();
  const label = String(source?.label || source?.title || '').trim();
  if (FIX_PATH_RE.test(href)) {
    const fixLabel = /^Fix\b/i.test(label) ? label : `Fix ${label || source?.title || 'problem'}`.trim();
    return <Link to={href} className="scout-fix-link">{fixLabel}</Link>;
  }
  const external = isExternalSourceHref(href);
  const title = sourceDisplayTitle({ title: source?.title, label, href });
  const hostname = external ? sourceHostname(href) : '';
  const triggerName = hostname || label || href;
  const problemToken = problemPreviewId(href);
  const openPreview = problemToken ? (event) => {
    event.preventDefault();
    event.stopPropagation();
    peek.open(problemToken);
  } : undefined;
  const openPreviewByKey = problemToken ? (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    peek.open(problemToken);
  } : undefined;
  return (
    <InlineCitation className="scout-inline-citation">
      <InlineCitationCard>
        <InlineCitationCardTrigger
          sources={[href]}
          label={external ? undefined : (label || undefined)}
          className="scout-citation-trigger"
          aria-label={`Source ${number}: ${triggerName}`}
          aria-haspopup={problemToken ? 'dialog' : undefined}
          data-problem-preview={problemToken || undefined}
          onClick={openPreview}
          onKeyDown={openPreviewByKey}
        />
        <InlineCitationCardBody>
          <InlineCitationSource
            title={title}
            url={href}
            label={external ? undefined : (label || undefined)}
          />
        </InlineCitationCardBody>
      </InlineCitationCard>
    </InlineCitation>
  );
}

export function ProseHtml({ html, sources = null, className = '', bare = false }) {
  const prepared = useMemo(() => {
    const withCode = prepareCodeBlocks(html);
    const withCitations = prepareCitations(withCode.html, sources);
    return { ...withCitations, codeBlocks: withCode.codeBlocks };
  }, [html, sources]);
  const hostRef = useRef(null);
  const versionRef = useRef(0);
  const [portals, setPortals] = useState([]);
  const hasSlots = prepared.citations.length > 0 || prepared.codeBlocks.length > 0;
  useLayoutEffect(() => {
    if (!hasSlots) {
      setPortals((previous) => (previous.length ? [] : previous));
      return;
    }
    const host = hostRef.current;
    if (!host) return;
    versionRef.current += 1;
    const next = [];
    host.querySelectorAll('[data-scout-citation], [data-scout-code]').forEach((slot) => {
      if (slot.hasAttribute('data-scout-code')) {
        const index = Number(slot.getAttribute('data-scout-code'));
        const block = prepared.codeBlocks[index];
        if (!block) return;
        next.push({
          slot,
          key: `code-${versionRef.current}-${index}`,
          node: <ScoutCodeBlock code={block.code} lang={block.lang} />,
        });
        return;
      }
      const index = Number(slot.getAttribute('data-scout-citation'));
      const citation = prepared.citations[index];
      if (!citation) return;
      next.push({
        slot,
        key: `cite-${versionRef.current}-${index}`,
        node: <ScoutCitation citation={citation} />,
      });
    });
    setPortals(next);
  }, [prepared, hasSlots]);
  const wrapperClass = bare ? (className || undefined) : `scout-prose msg${className ? ` ${className}` : ''}`;
  const renderedPortals = portals.map(({ slot, node, key }) => createPortal(node, slot, key));
  if (!hasSlots) {
    return <div ref={hostRef} className={wrapperClass} dangerouslySetInnerHTML={{ __html: prepared.html }} />;
  }
  if (bare) {
    return (
      <>
        <div ref={hostRef} dangerouslySetInnerHTML={{ __html: prepared.html }} />
        {renderedPortals}
      </>
    );
  }
  return (
    <div className={wrapperClass}>
      <div ref={hostRef} className="scout-prose__html" dangerouslySetInnerHTML={{ __html: prepared.html }} />
      {renderedPortals}
    </div>
  );
}
