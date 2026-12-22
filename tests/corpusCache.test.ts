import { afterEach, describe, expect, it, vi } from "vitest";
import {
  catalogCacheKey, dailyCacheKey, CORPUS_EPOCH_KV_KEY, invalidateCorpusCaches,
  readThroughCorpusCache, withCorpusInvalidationBatch,
} from "../functions/_shared/corpusCache";

function setup() {
  const store = new Map<string,string>();
  const get = vi.fn(async (key: string) => store.get(key) ?? null);
  const put = vi.fn(async (key: string, value: string, options?: { expirationTtl: number }) => {
    if (options && options.expirationTtl < 60) throw Error("invalid expiration");
    store.set(key, value);
  });
  const remove = vi.fn(async (key: string) => { store.delete(key); });
  const env = { ANALYTICS_KV: { get, put, delete: remove } as unknown as KVNamespace };
  return { store, env, get, put, remove };
}

afterEach(() => { vi.useRealTimers(); });

describe("P1 delivery and curation cache separation", () => {
  it("retains both public variants on private updates but respects delivery revisions and global epochs", async () => {
    const { env } = setup();
    const keys = [catalogCacheKey(), catalogCacheKey(true), dailyCacheKey("day"), dailyCacheKey("day",true)];
    const read = (key: string, revision: number, value: number) =>
      readThroughCorpusCache(env, key, 300, false, async () => value, revision);
    for (const key of [...keys,"curate:stats:v1"]) expect(await read(key, 5, 1)).toBe(1);
    await invalidateCorpusCaches(env, { privateOnly: true });
    expect(await read("curate:stats:v1",5,2)).toBe(2);
    for (const key of keys) {
      expect(await read(key, 5, 2)).toBe(1);
      expect(await read(key, 6, 3)).toBe(3);
    }
    await invalidateCorpusCaches(env);
    for (const key of [...keys,"curate:stats:v1"]) expect(await read(key, 6, 4)).toBe(4);
  });

  it("uses a supported KV expiry with a 30-second freshness window and bypasses on epoch failure", async () => {
    vi.useFakeTimers();
    const { env, get, put } = setup();
    const load = vi.fn(async () => "data");
    const read = () => readThroughCorpusCache(env,"batches",30,false,load);
    await read();
    expect(put.mock.calls[0][2]).toEqual({expirationTtl:60});
    vi.advanceTimersByTime(29999);
    await read();
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await read();
    get.mockRejectedValueOnce(Error("offline"));
    await read();
    expect(load).toHaveBeenCalledTimes(3);
    expect(put).toHaveBeenCalledTimes(2);
  });

  it("flushes the strongest pending mutation on failure and isolates overlapping requests", async () => {
    const { env, put } = setup();
    await expect(withCorpusInvalidationBatch(env, async scoped => {
      await invalidateCorpusCaches(scoped, { privateOnly: true });
      await withCorpusInvalidationBatch(scoped, async nested => invalidateCorpusCaches(nested));
      await invalidateCorpusCaches(scoped, { privateOnly: true });
      expect(put).not.toHaveBeenCalled();
      await withCorpusInvalidationBatch(env, async other => invalidateCorpusCaches(other, { privateOnly: true }));
      expect(put).toHaveBeenCalledTimes(1);
      throw Error("partial");
    })).rejects.toThrow("partial");
    expect(put.mock.calls.map(c => c[0])).toEqual(["curation:epoch:v1",CORPUS_EPOCH_KV_KEY]);
  });

  it("never defers moderation evictions and skips publication after a concurrent private vote", async () => {
    const { env, put, remove, store } = setup();
    await withCorpusInvalidationBatch(env, async scoped => {
      put.mockRejectedValueOnce(Error("rate limited"));
      await invalidateCorpusCaches(scoped, { moderation: true });
      expect(remove).toHaveBeenCalledTimes(4);
    });
    await readThroughCorpusCache(env, "curate:stats:v1", 60, false, async () => {
      await invalidateCorpusCaches(env, { privateOnly: true });
      return "stale";
    });
    expect(store.has("curate:stats:v1")).toBe(false);
  });
});
