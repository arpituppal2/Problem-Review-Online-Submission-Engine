import { describe, expect, it, vi } from 'vitest';

// The shared teardown imports the default Prisma client to clean fixtures.
// This unit test never touches a database, so it must still supply the export
// (as null) instead of leaving the teardown to throw on a missing default.
vi.mock('../lib/db.js', () => ({ privilegedDb: null, default: null }));

import { ensureOrganizationTopics } from '../lib/organization.js';

const COLORS = ['algebra', 'geometry', 'number-theory', 'combinatorics', 'proof', 'puzzle'];

describe('ensureOrganizationTopics tag colors', () => {
  it('assigns a palette color to a newly invented tag', async () => {
    const update = vi.fn(async ({ data }) => ({ id: 'org-1', ...data }));
    const organization = {
      id: 'org-1',
      topics: ['Algebra'],
      tagGroups: { subject: ['Algebra'], tagColors: { Algebra: 'geometry' } },
    };

    await ensureOrganizationTopics({ organization: { update } }, organization, ['Probability']);

    expect(update).toHaveBeenCalledTimes(1);
    const data = update.mock.calls[0][0].data;
    expect(data.topics).toEqual(['Algebra', 'Probability']);
    expect(data.tagGroups.subject).toEqual(['Algebra', 'Probability']);
    expect(COLORS).toContain(data.tagGroups.tagColors.Probability);
    // Matches the client's name-hash fallback, so the chip does not change
    // colour when the refreshed config arrives.
    expect(data.tagGroups.tagColors.Probability).toBe('algebra');
    expect(data.tagGroups.tagColors.Algebra).toBe('geometry');
  });

  it('does not rewrite the catalog when every tag already exists', async () => {
    const update = vi.fn();
    const organization = {
      id: 'org-1',
      topics: ['Algebra'],
      tagGroups: { subject: ['Algebra'] },
    };

    const result = await ensureOrganizationTopics(
      { organization: { update } },
      organization,
      ['algebra']
    );

    expect(result).toBe(organization);
    expect(update).not.toHaveBeenCalled();
  });
});
