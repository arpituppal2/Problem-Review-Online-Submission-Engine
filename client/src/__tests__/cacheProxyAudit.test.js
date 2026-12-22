import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createGetCache } from '../utils/getCache.js';
import viteConfig from '../../vite.config.js';

describe('cache binary guard and dev proxy defaults', () => {
  it('does not persist Blob or ArrayBuffer responses into disk storage', async () => {
    const storage = {
      save: vi.fn(),
      load: vi.fn(async () => new Map()),
      remove: vi.fn(),
      clear: vi.fn(),
    };
    const cache = createGetCache({ storage });

    await cache.write('/attachment', { status: 200, data: new Blob(['x']) });
    await cache.write('/buffer', { status: 200, data: new ArrayBuffer(8) });

    expect(storage.save).not.toHaveBeenCalled();
  });

  it('points local dev and preview proxies at localhost instead of production', () => {
    expect(viteConfig.server.proxy['/api'].target).toBe('http://localhost:5000');
    expect(viteConfig.preview.proxy['/api'].target).toBe('http://localhost:5000');
  });

  it('keeps the default API base same-origin with no remote fallback', () => {
    const apiSource = readFileSync(
      new URL('../utils/api.js', import.meta.url),
      'utf8',
    );
    const configSource = readFileSync(
      new URL('../../vite.config.js', import.meta.url),
      'utf8',
    );
    expect(apiSource).toContain("return '/api';");
    expect(apiSource).not.toMatch(/return\s+['"]https?:\/\//);
    expect(configSource).toContain('http://localhost:5000');
  });
});
