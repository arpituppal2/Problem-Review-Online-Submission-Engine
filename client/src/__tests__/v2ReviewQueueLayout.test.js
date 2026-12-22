import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { browseExcerpt, browseText } from '../v2/lib/browseExcerpt.js';

const css = readFileSync(new URL('../v2/pages/Review.css', import.meta.url), 'utf8');
const jsx = readFileSync(new URL('../v2/pages/Review.jsx', import.meta.url), 'utf8');
const ratingFields = readFileSync(
  new URL('../v2/components/ReviewRatingFields.jsx', import.meta.url),
  'utf8',
);
const base = readFileSync(new URL('../v2/styles/base.css', import.meta.url), 'utf8');
const editor = readFileSync(new URL('../v2/styles/editor.css', import.meta.url), 'utf8');
const sidebar = readFileSync(new URL('../v2/shell/Sidebar.jsx', import.meta.url), 'utf8');

describe('Review desk layout', () => {
  it('has no queue table or queue landing surface', () => {
    expect(jsx).not.toContain('v2-review-tr');
    expect(jsx).not.toContain('Open first in queue');
    expect(jsx).not.toContain('Sort review problems');
  });

  it('draws endpoint-safe stop dots for both rail scales', () => {
    const rule = editor.match(/\.v2-range::after\s*\{[^}]*background-image[^}]*\}/s)?.[0] || '';
    expect(rule).toContain('inset-inline: 0');
    expect(rule).toContain('background-size: calc((100% - 16px) / var(--v2-range-stops)) 100%');
    expect(rule).toContain(
      'background-position: calc(8px - (100% - 16px) / (2 * var(--v2-range-stops))) center',
    );
    expect(rule).not.toContain('mask-image');
    expect(rule).toContain('var(--on-accent) 0 1.6px');
    expect(rule).toContain('transparent 1.6px');
    expect(editor).toMatch(/\.v2-range--nine\s*\{[^}]*--v2-range-stops:\s*9/s);
  });

  it('lays the three evidence ratings out as draggable bars with help', () => {
    const row = css.match(/^\.v2-rating-row\s*\{[^}]*\}/ms)?.[0] || '';
    expect(row).toContain('display: grid');
    expect(css).toMatch(/\.v2-rating-row__slider input\[type="range"\]\s*\{[^}]*flex:\s*1/s);
    expect(css).toMatch(/\.v2-rating-row__help-btn\s*\{/);
    expect(css).not.toMatch(/\.v2-rating-row__scale/);
    expect(ratingFields).toContain('type="range"');
    expect(ratingFields).toContain('className="v2-range"');
    expect(ratingFields).toContain('<Tooltip label={row.help}>');
    expect(ratingFields).not.toContain('row.low');
  });

  it('uses a resize-safe difficulty stepper and keeps range labels fixed', () => {
    const difficultyValue = editor.match(/\.v2-difficulty__value\s*\{[^}]*\}/s)?.[0] || '';
    expect(difficultyValue).toContain('font-variant-numeric: tabular-nums');
    expect(difficultyValue).toContain('white-space: nowrap');
    expect(editor).toContain('.v2-difficulty__badge');
    expect(editor).not.toContain('.v2-write__slider');

    const ratingValue = css.match(/\.v2-rating-row__slider b\s*\{[^}]*\}/s)?.[0] || '';
    expect(ratingValue).toContain('flex: 0 0 52px');
    expect(ratingValue).toContain('width: 52px');

    expect(editor).toMatch(/\.v2-range::after\s*\{[^}]*var\(--on-accent\)/s);
    expect(editor).not.toMatch(/\.v2-range::after\s*\{[^}]*var\(--panel\)/s);
    expect(editor).not.toContain('opacity: 0.7');
  });

  it('anchors the evidence help tip inside the rating row', () => {
    const row = css.match(/^\.v2-rating-row\s*\{[^}]*\}/ms)?.[0] || '';
    expect(row).toContain('position: relative');
    expect(editor).toMatch(/\.v2-range::after\s*\{[^}]*radial-gradient/s);
    expect(editor).not.toMatch(/\.v2-range::after\s*\{[^}]*repeating-linear-gradient/s);

    const help = css.match(/\.v2-rating-row__help,\s*\.v2-rating-row__help \.v2-tooltip-wrap\s*\{[^}]*\}/s)?.[0] || '';
    expect(help).toContain('position: static');

    const tip = css.match(/\.v2-rating-row__help \.v2-tooltip\s*\{[^}]*\}/s)?.[0] || '';
    expect(tip).toContain('left: 0');
    expect(tip).toContain('transform: none');
    expect(tip).not.toContain('translateX');
    expect(tip).toContain('max-width: 100%');
  });

  it('clips a long browse row instead of painting into the topic column', () => {
    const rule = css.match(/\.v2-review-browse__row \.stmt\s*\{[^}]*\}/s)?.[0] || '';
    expect(rule).toContain('overflow: hidden');
    expect(rule).toContain('text-overflow: ellipsis');
    expect(rule).toContain('white-space: nowrap');
  });

  it('spans one card around a problem/work split and animated filters', () => {
    const surface = css.match(/\.v2-review-surface\s*\{[^}]*\}/s)?.[0] || '';
    expect(surface).toContain('width: 100%');
    expect(surface).toContain('height: 100%');
    expect(surface).toContain('display: flex');
    expect(surface).not.toContain('max-width');
    expect(css).toMatch(/\.v2-review-split\s*\{[^}]*grid-template-columns:/s);
    expect(css).toMatch(/\.v2-review-preview\s*\{/);
    expect(css).toMatch(/\.v2-review-modal\s*\{[^}]*animation:\s*v2-scrim-in\s+var\(--motion-duration-scrim\)/s);
    expect((jsx.match(/createPortal\(dialog, document\.body\)/g) || []).length).toBe(2);
    expect(css).not.toMatch(/\.v2-review-work\.solving\s*\{[^}]*316px/s);
    expect(jsx).not.toContain('v2-review-work-main');
    expect(jsx).not.toContain('Review preferences');
    expect(jsx).not.toContain('The solution, answer key, and verdict controls unlock');
  });

  it('scrolls the problem and work columns independently', () => {
    const page = css.match(/\.v2-review-page\s*\{[^}]*\}/s)?.[0] || '';
    expect(page).toContain('overflow: hidden');
    expect(page).not.toContain('overflow-y: auto');

    const panes = css.match(
      /\.v2-review-problem-pane,\s*\.v2-review-work-pane,\s*\.v2-review-compose-pane,\s*\.v2-review-preview-pane\s*\{([^}]*)\}/s
    )?.[1] || '';
    expect(panes).toContain('overflow-y: auto');
    expect(panes).toContain('overflow-x: hidden');

    // Each column is a real scroll container, so it belongs in the global
    // quiet-scrollbar group; the old inner wrapper still does not.
    const scrollGroup = base.match(/:where\(([\s\S]*?)\)\s*\{\s*overflow-y:\s*auto/)?.[1] || '';
    expect(scrollGroup).toContain('.v2-page');
    expect(scrollGroup).toContain('.v2-review-problem-pane');
    expect(scrollGroup).toContain('.v2-review-compose-pane');
    expect(scrollGroup).toContain('.v2-review-preview-pane');
    expect(scrollGroup).toContain('.v2-review-solve-foot');
    expect(scrollGroup).not.toContain('.v2-review-main');
    expect(scrollGroup).not.toContain('.v2-review-stmtbig');

    expect(css).toMatch(/\.v2-review-main\s*\{[^}]*overflow:\s*hidden/s);
  });

  it('scrolls inside the review card on tablet instead of the page', () => {
    const tablet = css.slice(
      css.indexOf('@media (max-width: 980px)'),
      css.indexOf('@media (max-width: 760px)')
    );
    expect(tablet).toMatch(/\.v2-review-page\s*\{[^}]*overflow:\s*hidden/s);
    expect(tablet).toMatch(/\.v2-review-split\s*\{[^}]*overflow-y:\s*auto/s);
    expect(tablet).not.toMatch(/\.v2-review-surface\s*\{[^}]*height:\s*auto/s);
  });

  it('stacks work over preview inside the right column', () => {
    const workPane = jsx.slice(
      jsx.indexOf('v2-review-work-pane'),
      jsx.indexOf('className="v2-review-submitrow"')
    );
    expect(workPane).toContain('v2-review-stack');
    expect(workPane).toContain('v2-review-compose-pane');
    expect(workPane).toContain('v2-review-hresizer');
    expect(workPane).toContain('v2-review-preview-pane');
    expect(workPane).toContain('v2-review-preview');
  });

  it('keeps the problem/work desk after the attempt is graded', () => {
    const problemPane = jsx.indexOf('v2-review-problem-pane');
    const workPane = jsx.indexOf('v2-review-work-pane');
    const solvePhase = jsx.indexOf("phase === 'solve' || phase === 'grading'");
    const verdict = jsx.indexOf('className="v2-verdict-solution"');

    expect(problemPane).toBeGreaterThan(-1);
    expect(problemPane).toBeLessThan(workPane);
    expect(workPane).toBeLessThan(solvePhase);
    expect(solvePhase).toBeLessThan(verdict);
  });

  it('shows work and answer as two equal cards with an editable automatic grade', () => {
    expect(jsx).toContain('aria-label="Your work"');
    expect(jsx).toContain('aria-label="Your answer"');
    expect(jsx).toContain('aria-label="Grade this attempt; the automatic grade is selected, change it if it is wrong"');
    expect(jsx).toContain('aria-pressed={autoCorrect}');
    expect(jsx).toContain('aria-pressed={autoIncorrect}');
    expect(jsx).toContain('onClick={() => applyGrade(true)}');
    expect(jsx).toContain('onClick={() => applyGrade(false)}');
    expect(jsx).not.toContain('v2-review-result');
    expect(css).toMatch(/\.v2-review-submissions\s*\{[^}]*align-items:\s*stretch/s);
    expect(css).toMatch(/\.v2-review-work-pane\.is-verdict\s*\{[^}]*overflow:\s*hidden/s);
    expect(css).toMatch(/\.v2-review-verdict-foot\s*\{[^}]*flex:\s*none/s);
  });

  it('does not render a detached result card', () => {
    expect(jsx).not.toContain('v2-review-result');
    expect(jsx).not.toContain('Self-graded');
  });

  it('sizes work and preview from a second draggable horizontal divider', () => {
    const stack = css.match(/\.v2-review-stack\s*\{[^}]*\}/s)?.[0] || '';
    expect(stack).toContain('grid-template-rows');
    expect(stack).toContain('var(--review-work-height, 52%)');
    expect(css).toMatch(/\.v2-review-hresizer\s*\{[^}]*cursor:\s*row-resize/s);
    expect(css).toMatch(/\.v2-review-hresizer::after\s*\{[^}]*background:\s*var\(--line\)/s);

    expect(jsx).toContain('className="v2-review-hresizer"');
    expect(jsx).toContain('aria-orientation="horizontal"');
    expect(jsx).toContain('aria-label="Resize work and preview"');
    expect(jsx).toContain('aria-valuenow={Math.round(workHeight)}');
    expect(jsx).toContain('onPointerDown={beginWorkDrag}');
    expect(jsx).toContain('onKeyDown={onWorkHeightKeyDown}');
    expect(jsx).toContain('prose_review_work_height');
    expect(jsx).toContain('window.localStorage.setItem(WORK_HEIGHT_KEY');
    expect(jsx).toContain('onDoubleClick={() => rememberWorkHeight(WORK_HEIGHT_DEFAULT)}');
  });

  it('sizes the work column from a draggable, keyboard-accessible divider', () => {
    const split = css.match(/\.v2-review-split\s*\{[^}]*\}/s)?.[0] || '';
    expect(split).toContain('--review-preview-width');
    expect(split).toContain('minmax(0, 1fr) 25px');
    expect(split).toContain('minmax(300px, var(--review-preview-width))');
    expect(css).toMatch(/\.v2-review-resizer\s*\{[^}]*cursor:\s*col-resize/s);
    expect(css).toMatch(/\.v2-review-resizer::after\s*\{[^}]*background:\s*var\(--line\)/s);

    expect(jsx).toContain('aria-label="Resize problem and work"');
    expect(jsx).toContain('role="separator"');
    expect(jsx).toContain('aria-valuenow={Math.round(previewSplit)}');
    expect(jsx).toContain('onPointerDown={beginPreviewDrag}');
    expect(jsx).toContain('onKeyDown={onPreviewSplitKeyDown}');
    expect(jsx).toContain('prose_review_preview_split');
    expect(jsx).toContain('window.localStorage.setItem(PREVIEW_SPLIT_KEY');
    expect(jsx).toContain('onDoubleClick={() => rememberPreviewSplit(PREVIEW_SPLIT_DEFAULT)}');
    // The drag keeps fractional percentages and persists only on release, so
    // the divider moves with the pointer instead of stepping whole percents.
    expect(jsx).toContain('* 100) / 100');
    expect(jsx).toContain('setResizingSplit(true)');
    expect(jsx).toContain('setResizingSplit(false)');
    expect(jsx).toContain('persistPreviewSplit(latest)');
    expect(jsx).toContain("className={`v2-review-resizer${resizingSplit ? ' is-resizing' : ''}`}");
    expect(css).toMatch(
      /\.v2-review-resizer:hover::before,\s*\n\.v2-review-resizer:focus-visible::before,\s*\n\.v2-review-resizer\.is-resizing::before\s*\{[^}]*background:\s*var\(--sidebar-hover-bg, var\(--hover\)\)/s
    );
    expect(css).toMatch(/\.v2-review-resizer::before\s*\{[^}]*height:\s*28px;/s);
  });

  it('renders Submit work as a quiet Write Problem action, not a raised footer button', () => {
    const row = css.match(/^\.v2-review-submitrow\s*\{[^}]*\}/ms)?.[0] || '';
    expect(row).toContain('border-top: 0');
    expect(row).toContain('padding: 2px 0 10px');

    const button = css.match(/\.v2-review-submitrow \.btn,\s*\n\.v2-review-submitrow \.btn\.secondary\s*\{([^}]*)\}/s)?.[1] || '';
    expect(button).toContain('height: 30px');
    expect(button).toContain('padding: 0 6px');
    expect(button).toContain('border: 0');
    expect(button).toContain('background: transparent');
    expect(button).toContain('box-shadow: none');
    expect(button).toContain('font-size: var(--fs-meta)');
    expect(button).toContain('font-weight: 500');
  });

  it('keeps the rail free of a review count and errors beside their action', () => {
    // The badge still decides whether a "Show when badged" item appears,
    // but the queue size is never printed on the rail.
    expect(sidebar).toContain('badge === "review"');
    expect(sidebar).not.toContain('countFor');
    expect(sidebar).not.toMatch(/\bcount=\{/);

    expect(jsx).toContain('onPrevious');
    expect(jsx).toContain('skipWithoutSaving');
    expect(jsx).not.toContain('onRandom');
    expect(jsx).not.toContain('aria-label="Random"');
    expect(jsx).toMatch(/v2-review-submitrow[\s\S]{0,240}v2-review-action-error/);
    // No page-level alert above the statement any more.
    expect(jsx).not.toMatch(/<div className="v2-review-main">\s*\{error \?/);
  });

  it('edits filters as a draft and applies them only on save', () => {
    expect(jsx).not.toContain('TokenToggle');
    expect(jsx).not.toContain('onPrefsChange');
    expect(jsx).toContain('onPrefsSave={applyPrefs}');
    expect(jsx).toContain('const applyPrefs');
    expect(jsx).toContain("onSave({ ...draft, level: '' })");
    expect(jsx).toContain('aria-label="Level mode"');
    expect(jsx).toContain('aria-label="Lowest Elo"');
    expect(jsx).toContain('aria-label="Highest Elo"');
    expect(jsx).toContain('<i aria-hidden="true" /> You ·');
    expect(jsx).toContain("{ id: 'easier', label: 'Easier' }");
    expect(jsx).toContain("{ id: 'about', label: 'About your level' }");
    expect(jsx).toContain("{ id: 'harder', label: 'Harder' }");
    expect(css).toMatch(/\.v2-level__track\s*\{[^}]*position:\s*relative/s);
    expect(jsx).toContain('disabled={!dirty}');
    expect(jsx).toContain('onClick={resetDraft}');
    // Saving starts a new problem in the new scope instead of swapping in place.
    expect(jsx).toContain('nextScope.find((p) => (p.problemId || p.id) !== currentId)');
  });

  it('keeps tags in searchable multi-select dropdowns, not a chip cloud', () => {
    expect(jsx).toContain('function TagSelect(');
    expect(jsx).toContain('role="listbox"');
    expect(jsx).toContain('aria-multiselectable="true"');
    expect(jsx).toContain('placeholder="Search tags"');
    expect(jsx).toContain('placeholder="Search tags to skip"');
    expect(jsx).toContain('Search ${label.toLowerCase()}');
    expect(jsx).not.toContain('v2-review-prefs__cloud');
    expect(jsx).not.toContain('v2-review-token');
    expect(jsx).not.toContain('All ${topics.length} tags');
    expect(jsx).not.toContain('Nothing excluded');
    expect(jsx).not.toContain('Only draw from these tags');
    expect(css).toMatch(/\.v2-tagselect__list\s*\{[^}]*max-height:\s*204px/s);
    expect(css).toMatch(/\.v2-tagselect__list\s*\{[^}]*overflow-y:\s*auto/s);
    expect(css).toMatch(/\.v2-review-prefs__body\s*\{[^}]*overflow-y:\s*auto/s);
    expect(css).toMatch(/\.v2-review-prefs__foot\s*\{[^}]*border-top/s);
    expect(css).toMatch(/\.v2-review-prefs\s*\.seg\s*\{[^}]*width:\s*100%/s);
  });

  it('walks the trail back after the queue loops, so Previous never dies at the first problem', () => {
    expect(jsx).toContain('const [history, setHistory] = useState([])');
    expect(jsx).toContain('const rememberStep');
    expect(jsx).toContain('history.slice(0, -1)');
    expect(jsx).toContain('canPrevious={history.length > 0 || Boolean(previousProblem)}');
    expect((jsx.match(/rememberStep\(\);/g) || []).length).toBeGreaterThanOrEqual(4);
    // Skip advances to the next problem in order and only wraps at the end.
    expect(jsx).toContain('(index + 1) % scoped.length');
    expect(jsx).not.toContain('const remaining = scoped.filter');
  });

  it('never removes work from the queue because of its stage', () => {
    const prefsFilter = jsx.slice(
      jsx.indexOf('export function matchesPreferences'),
      jsx.indexOf('export function pickBestProblem')
    );
    // Endorsed work is still reviewable: the queue is ordered, not trimmed by
    // stage. Only the caller's preferences and the API decide what draws.
    expect(prefsFilter).not.toMatch(/stage/i);
    expect(jsx).toContain("title={canPrevious ? 'Go back to the previous problem you opened'");
  });

  it('browses without typesetting figures, on a screen-sized panel', () => {
    expect(jsx).toContain('previewStatement(row.latex || row.title)');
    expect(jsx).not.toContain('<KatexRenderer latex={firstLine(row)}');
    expect(jsx).toContain('aria-label="Filter by tag"');
    expect(jsx).toContain('aria-label="Filter by stage"');
    expect(jsx).toContain('aria-label="Filter by difficulty"');
    expect(jsx).toContain('ELO {formatRating(elo)}');

    expect(css).toMatch(/\.v2-review-browse__panel\s*\{[^}]*width:\s*min\(1160px, 100%\)/s);
    expect(css).toMatch(/\.v2-review-browse__panel\s*\{[^}]*height:\s*min\(88vh, 940px\)/s);
    expect(css).toMatch(/\.v2-review-browse__list\s*\{[^}]*flex:\s*1/s);
    expect(css).toMatch(/\.v2-review-browse__filters\s*\{[^}]*border-bottom/s);
  });
});

describe('Browse excerpts', () => {
  it('drops a TikZ figure instead of painting it into a row', () => {
    const text = browseExcerpt(
      'In $\\triangle ABC$, $AB = 13$. \\begin{tikzpicture}\\draw (0,0) -- (2,2);\\end{tikzpicture} Find $ED$.'
    );
    expect(text).toContain('AB = 13');
    expect(text).toContain('Find');
    expect(text).not.toContain('tikzpicture');
    expect(text).not.toContain('draw');
  });

  it('drops Asymptote, line breaks and included graphics', () => {
    const text = browseText(
      'Let $ABC$ be acute.\\\\[2mm]\\begin{asy}draw((0,0)--(1,1));\\end{asy}\\includegraphics[width=2in]{fig.png} Find the angle.'
    );
    expect(text).toContain('be acute.');
    expect(text).toContain('Find the angle.');
    expect(text).not.toContain('asy');
    expect(text).not.toContain('includegraphics');
    expect(text).not.toContain('[2mm]');
  });

  it('never ends an excerpt inside math', () => {
    const text = browseExcerpt(
      'Find $x$ where $x + y = 10$ and the perimeter of the shape is large enough that the sentence runs past the limit',
      60
    );
    expect(text.endsWith('…')).toBe(true);
    expect((text.match(/(^|[^\\])\$/g) || []).length % 2).toBe(0);
    expect(text).not.toMatch(/\$\s*$/);
  });

  it('keeps bracket and paren math instead of treating the delimiters as spacing', () => {
    const text = browseText(String.raw`Let \(x\) and \[y^2\].`);
    expect(text).toContain(String.raw`\(x\)`);
    expect(text).toContain(String.raw`\[y^2\]`);
  });

  it('returns nothing for a diagram-only statement so the row can say so', () => {
    expect(browseExcerpt('\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}')).toBe('');
  });
});
