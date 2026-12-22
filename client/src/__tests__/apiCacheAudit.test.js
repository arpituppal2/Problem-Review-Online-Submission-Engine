// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockInstance = vi.hoisted(() => {
  const instance = vi.fn();
  instance.defaults = { baseURL: '/api' };
  instance.interceptors = {
    request: { use: vi.fn() },
    response: { use: vi.fn() },
  };
  instance.get = vi.fn();
  instance.rawGet = instance.get;
  instance.post = vi.fn(() => Promise.resolve({ data: {} }));
  instance.put = vi.fn(() => Promise.resolve({ data: {} }));
  instance.patch = vi.fn(() => Promise.resolve({ data: {} }));
  instance.delete = vi.fn(() => Promise.resolve({ data: {} }));
  return instance;
});

vi.mock('axios', () => ({
  default: { create: vi.fn(() => mockInstance) },
}));

import api, { defaultApiBase, peekCachedGet } from '../utils/api.js';

const ok = (data) => ({ status: 200, data, headers: {} });

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
});

describe('API cache audit fixes', () => {
  it('uses same-origin /api on custom hosts instead of production', () => {
    expect(defaultApiBase()).toBe('/api');
    expect(api.defaults.baseURL).toBe('/api');
  });

  it('peek returns the cached value and still refreshes it from the network', async () => {
    mockInstance.rawGet
      .mockResolvedValueOnce(ok([{ id: 'cached' }]))
      .mockResolvedValueOnce(ok([{ id: 'live' }]));

    const config = { params: { audit: 'peek-refresh' } };
    const first = await api.get('/problems', config);
    expect(first.data).toEqual([{ id: 'cached' }]);

    const peeked = peekCachedGet('/problems', config);
    expect(peeked.data).toEqual([{ id: 'cached' }]);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockInstance.rawGet).toHaveBeenCalledTimes(2);
    expect(mockInstance.rawGet).toHaveBeenLastCalledWith('/problems', config);
  });

  it('never caches binary responses', async () => {
    mockInstance.rawGet.mockResolvedValue(ok({}));
    const config = { responseType: 'blob' };

    await api.get('/discussions/attachments/1/2', config);
    await api.get('/discussions/attachments/1/2', config);

    expect(mockInstance.rawGet).toHaveBeenCalledTimes(2);
    expect(peekCachedGet('/discussions/attachments/1/2', config)).toBeNull();
  });
});
