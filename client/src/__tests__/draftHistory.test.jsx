// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  DRAFT_HISTORY_LIMIT,
  draftSnapshot,
  normalizeDraftHistory,
} from '../v2/lib/drafts.js';
import { DraftHistory } from '../v2/components/DraftHistory.jsx';

afterEach(cleanup);

describe('Draft history snapshots', () => {
  it('strips embedded base64 attachments and keeps the readable text', () => {
    const snapshot = draftSnapshot({
      name: 'Circle draft',
      content: 'Find the radius.\n<img src="data:image/png;base64,QUJDREVGR0hJSktMTU5PUA==" />\nThen prove it.',
      problem: {
        solution: 'Use $r = 3$.\n![fig](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)',
        answer: '3',
        notes: '',
        difficulty: 5,
      },
    });
    expect(snapshot.content).toContain('Find the radius.');
    expect(snapshot.content).toContain('[attachment]');
    expect(snapshot.content).not.toContain('QUJDREVGR0hJSktMTU5PUA');
    expect(snapshot.problem.solution).toContain('[attachment]');
    expect(snapshot.problem.solution).not.toContain('PHN2Zz48L3N2Zz4');
  });

  it('caps the total history payload per draft', () => {
    const entries = Array.from({ length: DRAFT_HISTORY_LIMIT }, (_, index) => ({
      id: `v-${index}`,
      version: index + 1,
      savedAt: 1_700_000_000_000 - index * 1000,
      name: 'Big draft',
      content: 'x'.repeat(11_000),
      tags: [],
      problem: null,
    }));
    const normalized = normalizeDraftHistory(entries);
    expect(normalized.length).toBeGreaterThan(0);
    expect(normalized.length).toBeLessThan(DRAFT_HISTORY_LIMIT);
    expect(normalized.reduce((sum, entry) => sum + JSON.stringify(entry).length, 0)).toBeLessThanOrEqual(120_000);
    expect(normalized[0].version).toBe(1);
  });

  it('shows a rename as a Title change in the diff', () => {
    render(
      <DraftHistory
        history={[
          {
            id: 'v2', version: 2, savedAt: 1_700_000_002_000, name: 'New title',
            content: 'Same body', tags: [], problem: null,
          },
          {
            id: 'v1', version: 1, savedAt: 1_700_000_001_000, name: 'Old title',
            content: 'Same body', tags: [], problem: null,
          },
        ]}
      />
    );
    expect(screen.getByText('Title')).toBeTruthy();
    expect(screen.getByText(/Old title → New title/)).toBeTruthy();
  });
});
