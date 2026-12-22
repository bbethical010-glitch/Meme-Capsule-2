export type FeedPage<T> = {
  items: T[];
  cursor?: number | null;
  reset?: boolean;
  has_more?: boolean;
};

// Fetch at most three 100-row deltas per poll. Publish the cursor and items
// together only after the whole poll succeeds so retries cannot skip a page.
export async function readFeedBurst<T extends { id: number }>(
  start: number | null,
  fetchPage: (cursor: number | null) => Promise<FeedPage<T>>,
  signal: AbortSignal,
) {
  let cursor = start;
  const items: T[] = [];
  for (let page = 0; page < 3; page++) {
    signal.throwIfAborted();
    const result = await fetchPage(cursor);
    signal.throwIfAborted();
    if (result.reset) return { reset: true, cursor: null, items: [], pending: false };
    if (!result.items.length) {
      if (result.has_more) throw new Error("Empty LIVE page with more results");
      // An initially empty feed must request deltas from zero on the next
      // poll. Another unpositioned request would return only the newest 50.
      return { reset: false, cursor: cursor ?? 0, items, pending: false };
    }
    const next = result.cursor;
    if (typeof next !== "number" || !Number.isSafeInteger(next) || next <= (cursor ?? 0)
        || next !== Math.max(...result.items.map(item => item.id))) {
      throw new Error("Invalid LIVE feed cursor");
    }
    cursor = next;
    items.push(...result.items);
    if (!result.has_more) return { reset: false, cursor, items, pending: false };
  }
  return { reset: false, cursor, items, pending: true };
}

export function mergeFeed<T extends { id: number }>(current: T[], incoming: T[]): T[] {
  const rows = new Map(current.map(item => [item.id, item]));
  for (const item of incoming) rows.set(item.id, item);
  return [...rows.values()].sort((a, b) => b.id - a.id).slice(0, 200);
}
