import { describe, expect, it } from "vitest";
import { createGetCache, stableParams } from "../utils/getCache.js";

describe("GET cache", () => {
  it("keys a resource by url and params regardless of key order", () => {
    expect(stableParams({ b: 2, a: 1 })).toBe("a=1&b=2");
    const cache = createGetCache();
    expect(cache.keyFor("/problems", { params: { b: 2, a: 1 } })).toBe(
      "/problems?a=1&b=2",
    );
    expect(cache.keyFor("/problems", { params: { a: 1, b: 2 } })).toBe(
      "/problems?a=1&b=2",
    );
    expect(cache.keyFor("/problems")).toBe("/problems");
  });

  it("keeps a route-session response for the five-minute default", () => {
    let now = 0;
    const cache = createGetCache({ now: () => now });
    const key = cache.keyFor("/problems");
    const response = { status: 200, data: [{ id: "p1" }] };

    cache.write(key, response);
    now = 5 * 60_000 - 1;
    expect(cache.read(key)).toBe(response);
    now += 2;
    expect(cache.read(key)).toBeNull();
  });

  it("serves a cached response for the TTL and then forgets it", () => {
    let now = 1_000;
    const cache = createGetCache({ ttl: 30_000, now: () => now });
    const key = cache.keyFor("/problems");
    const response = { status: 200, data: [{ id: "p1" }] };

    cache.write(key, response);
    expect(cache.read(key)).toBe(response);

    now += 29_999;
    expect(cache.read(key)).toBe(response);

    now += 2;
    expect(cache.read(key)).toBeNull();
    expect(cache.size()).toBe(0);
  });

  it("evicts the least recently read entry once it is over the cap", () => {
    const cache = createGetCache({ max: 2, now: () => 0 });
    cache.write("a", 1);
    cache.write("b", 2);
    cache.read("a"); // a is now the most recent
    cache.write("c", 3);

    expect(cache.read("a")).toBe(1);
    expect(cache.read("b")).toBeNull();
    expect(cache.size()).toBe(2);
  });

  it("coalesces an identical in-flight request and forgets it when settled", async () => {
    const cache = createGetCache();
    const key = cache.keyFor("/problems");
    let resolve;
    const request = new Promise((done) => {
      resolve = done;
    });

    cache.track(key, request);
    expect(cache.pending(key)).toBe(request);

    resolve({ status: 200 });
    await request;
    await new Promise((done) => setTimeout(done, 0));

    expect(cache.pending(key)).toBeNull();
  });

  it("clears every entry when a mutation lands", () => {
    const cache = createGetCache();
    cache.write(cache.keyFor("/problems"), { status: 200 });
    cache.write(cache.keyFor("/exams"), { status: 200 });
    expect(cache.size()).toBe(2);

    cache.clear();
    expect(cache.size()).toBe(0);
    expect(cache.read(cache.keyFor("/problems"))).toBeNull();
  });
});
