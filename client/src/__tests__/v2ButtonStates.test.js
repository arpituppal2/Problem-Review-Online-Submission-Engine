import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('shared button states', () => {
  it('eases filled and secondary buttons instead of snapping between states', () => {
    const primitives = read('../v2/styles/primitives.css');
    const ui = read('../v2/ui/ui.css');

    expect(primitives).toMatch(
      /\.btn\s*\{[^}]*transition:[^}]*background-color[^}]*border-color[^}]*color[^}]*transform/s,
    );
    expect(primitives).toMatch(
      /\.btn\.primary:not\(:disabled\):hover\s*\{[^}]*background:\s*color-mix/s,
    );
    expect(primitives).toMatch(
      /\.btn\.secondary:not\(:disabled\):hover\s*\{[^}]*background:\s*var\(--hover\)/s,
    );
    expect(ui).toMatch(
      /\.v2-btn--primary:not\(:disabled\):hover\s*\{[^}]*background:\s*color-mix/s,
    );
  });
});
