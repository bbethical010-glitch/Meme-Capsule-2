import type { Env } from "./d1r2";

type Component = "catalog" | "daily" | "app" | "bots";
type Scope = "curation" | "delivery" | "app";
type Mode = "legacy" | "guarded" | "bypass";

// Together at most 80,000 reads and 800 writes per UTC day across all
// deployments sharing the DB. Leave room for operational reads and privacy actions.
export const limits = {
  catalog: { reads: 40000, writes: 512 },
  daily: { reads: 16000, writes: 128 },
  app: { reads: 24000, writes: 96 },
  bots: { reads: 0, writes: 64 },
} as const;
const retryAfter = new WeakMap<D1Database, number>();
const verified = new WeakSet<D1Database>();

export async function cacheMode(db?: D1Database): Promise<Mode> {
  if (!db) return "legacy";
  if (verified.has(db)) return "guarded";
  if ((retryAfter.get(db) ?? 0) > Date.now()) return "legacy";
  try {
    const { results: revisions } = await db.prepare("PRAGMA table_info(cache_revisions)").all<{ name: string }>();
    if (!revisions.length) {
      retryAfter.set(db, Date.now() + 30000);
      return "legacy";
    }
    const { results: budgets } = await db.prepare("PRAGMA table_info(cache_kv_budget)").all<{ name: string }>();
    if (
      ["scope", "token"].every((k) => revisions.some((r) => r.name === k)) &&
      ["component", "day", "reads", "writes"].every((k) => budgets.some((r) => r.name === k)) &&
      (await db.prepare("SELECT token FROM cache_revisions WHERE scope='ready'").first<{ token: string }>())
        ?.token === "049"
    ) {
      verified.add(db);
      return "guarded";
    }
  } catch {
    // Unverifiable schema: don't trust any existing cache entries.
  }
  console.warn("cache_schema_unavailable");
  return "bypass";
}

// Callers verify migration 049 first. Dirty flags coalesce arbitrarily many
// writes until the next reader, including votes from different isolates.
export async function revision(db: D1Database, scope: Scope): Promise<string | null> {
  try {
    const query = db.prepare("SELECT token FROM cache_revisions WHERE scope=?").bind(scope);
    const row = await query.first<{ token: string | null }>();
    if (!row) return null;
    if (row.token) return row.token;
    const token = crypto.randomUUID();
    const result = await db
      .prepare("UPDATE cache_revisions SET token=? WHERE scope=? AND token IS NULL")
      .bind(token, scope)
      .run();
    if (result.meta.changes === 1) return token;
    return (await query.first<{ token: string | null }>())?.token ?? null;
  } catch {
    console.warn("cache_revision_unavailable", scope);
    return null;
  }
}

type Lease = { day: string; left: number };
const leases = new WeakMap<D1Database, Map<string, Lease>>();
const utcDay = () => new Date().toISOString().slice(0, 10);

// Claim before I/O. Cold isolates may waste unused reads, never overspend.
// SQL serializes competing claims and refuses to roll a newer day back.
async function reserve(db: D1Database, component: Component, op: "reads" | "writes") {
  const day = utcDay();
  const block = op === "reads" ? 16 : 1;
  let local = leases.get(db);
  if (!local) {
    local = new Map();
    leases.set(db, local);
  }
  const id = component + op;
  const lease = local.get(id);
  if (lease?.day === day) {
    if (lease.left < 0) return false;
    if (lease.left > 0) {
      lease.left--;
      return true;
    }
  }
  try {
    const result = await db
      .prepare(
        `UPDATE cache_kv_budget SET
      reads=CASE WHEN day=? THEN reads ELSE 0 END + ?,
      writes=CASE WHEN day=? THEN writes ELSE 0 END + ?,day=?
      WHERE component=? AND (day<? OR (day=? AND ${op}<=?))`,
      )
      .bind(
        day,
        op === "reads" ? block : 0,
        day,
        op === "writes" ? 1 : 0,
        day,
        component,
        day,
        day,
        limits[component][op] - block,
      )
      .run();
    if (result.meta.changes === 0) local.set(id, { day, left: -1 });
    if (result.meta.changes !== 1 || utcDay() !== day) return false;
    if (op === "reads") local.set(id, { day, left: block - 1 });
    return true;
  } catch {
    console.warn("cache_budget_unavailable", component, op);
    return false;
  }
}

// Keep the existing zero-D1 paused ping path. Only rewarming or changing
// flags requires a write claim. Bot leases always consult bot_schedules.
export async function allowBotCacheWrite(db: D1Database) {
  const mode = await cacheMode(db);
  return mode === "legacy" || (mode === "guarded" && (await reserve(db, "bots", "writes")));
}

type Entry = { version: string; until: number; json: string };
const memory = new WeakMap<D1Database, Map<string, Entry>>();
const flights = new WeakMap<D1Database, Map<string, Promise<unknown>>>();
const MAX_CHARS = 2_000_000;
function remember(db: D1Database, key: string, entry: Entry) {
  if (entry.json.length > MAX_CHARS) return;
  let map = memory.get(db);
  if (!map) {
    map = new Map();
    memory.set(db, map);
  }
  map.delete(key);
  let size = entry.json.length;
  for (const row of map.values()) size += row.json.length;
  while (map.size && (map.size >= 64 || size > MAX_CHARS)) {
    const first = map.keys().next().value!;
    size -= map.get(first)!.json.length;
    map.delete(first);
  }
  map.set(key, entry);
}

// Private, authenticated results never enter the shared KV namespace.
// Always check D1 before serving an isolate hit. The moderation revision is
// independently included for public reads, even when the epoch has not moved.
export async function guardedRead<T>(
  env: Partial<Env>,
  key: string,
  ttl: number,
  fresh: boolean,
  load: () => Promise<T>,
  moderation?: number | null,
): Promise<T> {
  const db = env.DB!;
  const component: Component | null = key.startsWith("public:catalog:")
    ? "catalog"
    : key.startsWith("public:daily:")
      ? "daily"
      : key === "public:app_config:v1"
        ? "app"
        : null;
  const scope = component === "app" ? "app" : component ? "delivery" : "curation";
  const token = await revision(db, scope);
  if (!token) return load();
  const version = token + ":" + (moderation ?? "");
  const kv = env.ANALYTICS_KV;
  const kvKey = "guarded:v1:" + key;
  const flightKey = key + "|" + version;
  let active = flights.get(db);
  if (!active) {
    active = new Map();
    flights.set(db, active);
  }
  if (!fresh) {
    const hit = memory.get(db)?.get(key);
    if (hit && hit.version === version && hit.until > Date.now()) return JSON.parse(hit.json) as T;
    const running = active.get(flightKey);
    if (running) return running as Promise<T>;
  }

  async function lookup() {
    const canRead = component && kv && !fresh && (await reserve(db, component, "reads"));
    if (canRead) {
      try {
        const row = await kv.get<Entry>(kvKey, "json");
        if (row?.version === version && row.until > Date.now() && typeof row.json === "string") {
          const value = JSON.parse(row.json) as T;
          remember(db, key, row);
          return value;
        }
      } catch {
        console.warn("cache_get_failed", component);
      }
    }
    const data = await load();
    if (data == null || (await revision(db, scope)) !== token) return data;
    try {
      const seconds = component ? 3600 : ttl;
      const row = { version, until: Date.now() + seconds * 1000, json: JSON.stringify(data) };
      remember(db, key, row);
      if (canRead && (await reserve(db, component, "writes"))) {
        await kv.put(kvKey, JSON.stringify(row), { expirationTtl: seconds });
      }
    } catch {
      console.warn("cache_store_failed", scope);
    }
    return data;
  }
  if (fresh) return lookup();
  const work = lookup().finally(() => active!.delete(flightKey));
  active.set(flightKey, work);
  return work;
}
