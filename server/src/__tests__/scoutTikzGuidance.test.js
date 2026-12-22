import { describe, expect, it } from 'vitest';
import { buildScoutChatMessages } from '../lib/scoutSkills.js';

describe('Scout TikZ reply guidance', () => {
  it('tells the unified chat to return a bare TikZ snippet and that the chat renders it', () => {
    const messages = buildScoutChatMessages({ message: 'can you draw a tikz trefoil' });
    const system = messages.find((entry) => entry.role === 'system')?.content || '';
    expect(system).toContain('\\begin{tikzpicture}...\\end{tikzpicture}');
    expect(system).toContain('no \\documentclass');
    expect(system).toContain('The chat renders that block as a diagram automatically');
    expect(system).toContain('Do not say you cannot create or display images');
    expect(system).toContain('do not claim you lack a TikZ tool');
  });
});
