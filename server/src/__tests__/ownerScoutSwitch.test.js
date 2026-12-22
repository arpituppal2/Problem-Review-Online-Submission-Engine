// The owner workspace Scout switch is gone. Scout is on by default for every
// member; the member account preference is the only off switch.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scoutAccountOptedIn } from '../lib/v2/capabilities.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const proseOwner = fs.readFileSync(path.resolve(here, '../routes/proseOwner.js'), 'utf8');

describe('owner workspace Scout switch is retired', () => {
  it('no longer declares a platform or workspace Scout switch route', () => {
    expect(proseOwner).not.toMatch(/workspaces\/:id\/scout/);
    expect(proseOwner).not.toContain('owner.workspace.scout');
  });

  it('defaults Scout on for every account and turns it off only for an explicit false', () => {
    expect(scoutAccountOptedIn(undefined)).toBe(true);
    expect(scoutAccountOptedIn({})).toBe(true);
    expect(scoutAccountOptedIn({ scoutEnabled: true })).toBe(true);
    expect(scoutAccountOptedIn({ scoutEnabled: 'false' })).toBe(true);
    expect(scoutAccountOptedIn({ scoutEnabled: false })).toBe(false);
  });
});
