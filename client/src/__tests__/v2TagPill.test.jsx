// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../utils/ConfigContext.jsx', () => ({
  useOptionalConfig: () => ({
    organization: { tagGroups: { tagColors: { Geometry: 'proof' } } },
  }),
}));

import TagPill from '../v2/components/TagPill.jsx';

afterEach(cleanup);

describe('TagPill', () => {
  it('uses the workspace colour and the one canonical chip shape', () => {
    render(<TagPill tag="Geometry" />);
    const chip = screen.getByText('Geometry');

    expect(chip.classList.contains('v2-tag-pill')).toBe(true);
    expect(chip.style.getPropertyValue('--tag-ink')).toBe('#4338ca');
    expect(chip.style.getPropertyValue('--tag-bg')).toBe('rgba(79, 70, 229, 0.09)');

    const css = readFileSync('src/v2/components/TagPill.css', 'utf8');
    expect(css).toMatch(/height:\s*20px;/);
    expect(css).toMatch(/border-radius:\s*5px;/);
    expect(css).toMatch(/font-size:\s*11px;/);
  });

  it('renders a custom hex with its own swatch and readable ink', () => {
    render(<TagPill tag="Geometry" color="#2f6bff" />);
    const chip = screen.getByText('Geometry');

    expect(chip.style.getPropertyValue('--tag-swatch')).toBe('#2f6bff');
    expect(chip.style.getPropertyValue('--tag-bg')).toBe('rgba(47, 107, 255, 0.1)');
    expect(chip.style.getPropertyValue('--tag-ink')).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('lets Settings preview an unsaved colour without changing the shape', () => {
    render(
      <TagPill tag="Geometry" color="combinatorics" className="v2-set-tag-preview">
        Geometry
      </TagPill>
    );
    const chip = screen.getByText('Geometry');

    expect(chip.classList.contains('v2-tag-pill')).toBe(true);
    expect(chip.classList.contains('v2-set-tag-preview')).toBe(true);
    expect(chip.style.getPropertyValue('--tag-ink')).toBe('#a85805');
  });

  it('does not let page stylesheets restyle or reshape tag chips', () => {
    const surfaces = [
      ['v2/pages/ProblemDetail.css', ['.v2-pd-tag']],
      ['v2/pages/Inbox.css', ['.v2-inbox-tag']],
      ['v2/pages/Review.css', ['.v2-review-tag', '.v2-tagselect__chip']],
      ['v2/pages/Drafts.css', ['.v2-draft-tag']],
      ['v2/pages/Profile.css', ['.v2-prof-review-tag']],
      ['v2/pages/Discussions.css', ['.v2-disc-tag']],
      ['v2/pages/Inventory.css', ['.v2-invx-topic-badge', '.v2-invx-tagchip']],
      ['v2/pages/Exams.css', ['.v2-exam-balance__chip']],
      ['v2/pages/Settings.css', ['.v2-set-tag-preview']],
      ['v2/styles/editor.css', ['.v2-tags__chip']],
    ];
    const visual = /(^|;)\s*(background|border|border-radius|color|font-size|height|padding)\s*:/;

    for (const [file, selectors] of surfaces) {
      const css = readFileSync(`src/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const selector of selectors) {
        const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const rules = css.matchAll(new RegExp(`(^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'g'));
        for (const [, , body] of rules) {
          expect(body, `${selector} in ${file} must use TagPill for its style`).not.toMatch(
            visual
          );
        }
      }
    }
  });
});
