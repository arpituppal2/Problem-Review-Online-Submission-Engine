import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createEncryptedStore, createIndexedDbBackend } from '../utils/offlineCache.js';
import { createGetCache } from '../utils/getCache.js';

const memoryBackend = () => {
  const stores = new Map();
  const bucket = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  return {
    stores,
    read: async (store, key) => bucket(store).get(key) ?? null,
    readAll: async (store) => [...bucket(store).values()],
    write: async (store, key, value) => {
      bucket(store).set(key, value);
    },
    remove: async (store, key) => {
      bucket(store).delete(key);
    },
    clear: async (store) => {
      bucket(store).clear();
    },
    count: (store) => bucket(store).size,
  };
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('encrypted read cache', () => {
  it('round-trips a response and leaves no plaintext on disk', async () => {
    const backend = memoryBackend();
    const store = createEncryptedStore({ backend, cryptoImpl: webcrypto });

    await store.save('/problems', { status: 200, data: [{ title: 'Chocolate wording' }] });

    const rows = [...backend.stores.get('entries').values()];
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('Chocolate wording');

    const loaded = await store.load();
    expect(loaded.get('/problems').value.data[0].title).toBe('Chocolate wording');
  });

  it('keeps the same key across store instances and clears only entries', async () => {
    const backend = memoryBackend();
    await createEncryptedStore({ backend, cryptoImpl: webcrypto }).save('/inbox', {
      status: 200,
      data: [1],
    });
    await tick();

    const second = createEncryptedStore({ backend, cryptoImpl: webcrypto });
    expect((await second.load()).get('/inbox').value.data).toEqual([1]);

    await second.clear();
    expect(backend.count('entries')).toBe(0);
    expect(backend.count('keys')).toBe(1);
  });

  it('is a no-op without a backend instead of throwing', async () => {
    const store = createEncryptedStore({ backend: null, cryptoImpl: webcrypto });
    await expect(store.save('/x', { data: 1 })).resolves.toBeUndefined();
    expect((await store.load()).size).toBe(0);
    expect(createIndexedDbBackend({ factory: null })).toBeNull();
  });

  it('seeds memory from disk, marks the entry, and clears disk with the cache', async () => {
    const backend = memoryBackend();
    const writer = createGetCache({
      storage: createEncryptedStore({ backend, cryptoImpl: webcrypto }),
    });
    await writer.write('/discussions/posts', { status: 200, data: [{ id: 'p1' }] });
    await tick();

    const reader = createGetCache({
      storage: createEncryptedStore({ backend, cryptoImpl: webcrypto }),
    });
    expect(reader.read('/discussions/posts')).toBeNull();

    expect(await reader.hydrate()).toBe(1);
    const entry = reader.entry('/discussions/posts');
    expect(entry.seeded).toBe(true);
    expect(entry.value.data).toEqual([{ id: 'p1' }]);
    expect(entry.value.status).toBe(200);

    reader.clear();
    await tick();
    expect((await createEncryptedStore({ backend, cryptoImpl: webcrypto }).load()).size).toBe(0);
  });

  it('drops disk rows past the cache lifetime', async () => {
    const backend = memoryBackend();
    const writer = createGetCache({
      storage: createEncryptedStore({ backend, cryptoImpl: webcrypto }),
    });
    await writer.write('/old', { status: 200, data: [] });
    await tick();

    const reader = createGetCache({
      ttl: 1,
      now: () => Date.now() + 60_000,
      storage: createEncryptedStore({ backend, cryptoImpl: webcrypto }),
    });
    expect(await reader.hydrate()).toBe(0);
    expect(reader.read('/old')).toBeNull();
  });
});
