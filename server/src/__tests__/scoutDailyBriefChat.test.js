import { describe, expect, it } from 'vitest';
import { buildScoutChatMessages } from '../lib/scoutSkills.js';

const brief = {
  generatedAt: '2026-12-21T12:00:00.000Z',
  greeting: 'Hey Ada, here is what today has in store',
  sections: [
    {
      label: 'I believe I found an error on the following problems:',
      items: [
        {
          title: '[P-0202]:',
          detail: 'The stated answer should be 2.',
          more: 'Subtracting 1 from both sides gives x = 2, not 3.',
          category: 'answer',
          to: '/problem/p-audit',
        },
        {
          title: '[P-0303]:',
          detail: 'The stated answer should be 3.',
          more: 'Dividing by 2 gives x = 3, not 4.',
          category: 'answer',
          to: '/problem/p-other',
        },
      ],
    },
  ],
};

describe('Daily Brief chat prompt', () => {
  it('embeds the server brief as untrusted data and requires separate problems', () => {
    const messages = buildScoutChatMessages({
      message: 'What is wrong with P-0202?',
      context: { page: '/', dailyBrief: brief },
    });
    const system = messages[0];
    const user = messages[messages.length - 1];

    expect(system.role).toBe('system');
    expect(system.content).toContain('source="daily_brief"');
    expect(system.content).toMatch(/belongs ONLY to that problem/);
    expect(system.content).toMatch(/never attach, copy or move an error/i);
    expect(user.content).toContain('<untrusted_workspace_data source="daily_brief">');
    expect(user.content).toContain('[P-0202]:');
    expect(user.content).toContain('[P-0303]:');
    expect(user.content).toContain('/problem/p-audit');
  });

  it('does not include a brief block without brief chat context', () => {
    const messages = buildScoutChatMessages({
      message: 'Hello',
      context: { page: '/' },
    });
    const user = messages[messages.length - 1];
    expect(user.content).not.toContain('daily_brief');
    expect(messages[0].content).not.toContain('private Daily Brief');
  });
});
