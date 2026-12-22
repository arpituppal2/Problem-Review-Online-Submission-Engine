// CH-853 replaced the Slack-style #channel rail with the Threads feed. Guard
// against reintroducing the dead rail and Create Channel dialog styles.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../v2/pages/Discussions.css', import.meta.url), 'utf8');
const jsx = readFileSync(new URL('../v2/pages/Discussions.jsx', import.meta.url), 'utf8');

describe('Discussions legacy channel cleanup', () => {
  it('does not ship the dead #channel rail or Create Channel dialog', () => {
    expect(css).not.toMatch(/\.v2-disc-channel-btn\b/);
    expect(css).not.toMatch(/\.v2-disc-channel-icon\b/);
    expect(css).not.toMatch(/\.v2-disc-channel-dialog\b/);
    expect(css).not.toMatch(/\.v2-disc-channel-link\b/);
    expect(jsx).not.toContain('Create Channel');
    expect(jsx).not.toContain('channelOpen');
  });
});
