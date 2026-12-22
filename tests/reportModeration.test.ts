import { invalidateCorpusCaches } from "../functions/_shared/corpusCache";
import { recoverModerationJobs, runCleanup } from "../functions/_shared/moderationCleanup";
import { runMaintenance } from "../workers/curationMaintenance";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEPENDENT_CHILD_TABLES, purgeMeme } from "../functions/_shared/corpus";
import { getDailyMeme, getRandomMeme, type Env } from "../functions/_shared/d1r2";
import { computeSha256, intakeMeme, verifyMediaBytes } from "../functions/_shared/intake";
import { onRequestGet as catalog } from "../functions/api/catalog";
import { onRequestPost as submit } from "../functions/api/report";
import { onRequestGet as list, onRequestPatch as moderate } from "../functions/reports";

const migration = readFileSync("d1/migrations/035_report_moderation.sql", "utf8");
const queueMigration = readFileSync("d1/migrations/038_report_queue.sql", "utf8");
const integrity = readFileSync("d1/migrations/036_report_integrity.sql", "utf8");
const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
const canonical = "https://cdn.example.test/one.png";
let sqlite: DatabaseSync;
let env: Env;
const remove = vi.fn(async (_key: string) => {});
const cache = new Map<string, string>();

// Exercise real SQL (including constraints and rollback), with only synthetic data.
function database() {
  return {
    prepare(sql: string) {
      let values: (string | number | null)[] = [];
      return {
        bind(...args: typeof values) {
          values = args;
          return this;
        },
        async first() {
          return sqlite.prepare(sql).get(...values) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...values) };
        },
        async run() {
          const result = sqlite.prepare(sql).run(...values);
          return { success: true, meta: { changes: result.changes, last_row_id: result.lastInsertRowid } };
        }
      };
    },
    async batch(stmts: D1PreparedStatement[]) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const stmt of stmts) results.push(await stmt.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    }
  } as unknown as D1Database;
}

function context(path: string, method = "GET", payload?: object, auth = true) {
  const request = new Request("https://app.example.test" + path, {
    method,
    headers: auth ? { "X-Admin-Token": "test" } : { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return { request, env, params: {}, data: {}, next: async () => new Response(), waitUntil: () => {} };
}

const review = async (id = 1) => {
  const res = await list(context("/reports?format=json&review=" + id));
  if (!res.ok) return {};
  const report = sqlite.prepare(`SELECT r.meme_id, r.updated_at, h.id AS hold_id, m.image_url, m.storage_path
    FROM meme_reports r JOIN memes m ON r.meme_id=m.id
    LEFT JOIN moderation_holds h ON h.meme_id=m.id WHERE r.id=?`).get(id)!;
  return {
    meme_id: report.meme_id, expected_updated_at: report.updated_at, expected_hold: report.hold_id,
    preview_url: report.image_url || env.R2_PUBLIC_URL + String(report.storage_path),
    review_revision: res.headers.get("X-Report-Review")
  };
};
const patch = async (action: string, extra: { id?: number; [key: string]: unknown } = {}) => {
  const snapshot = ["archive_meme", "blacklist_meme"].includes(action) ? await review(extra.id) : {};
  return moderate(context("/reports", "PATCH", { id: 1, action, ...snapshot, ...extra }));
};
type DeskResponse = {
  reports: { id: number; updated_at: number; meme_id: string | null; meme_url: string | null }[];
  actions: { action: string }[];
  jobs: { purge_id: number }[];
  cases: {
    id: number;
    meme_id: string | null;
    report_count: number;
    device_count: number;
    pending_count: number;
    reasons: { reason: string; count: number }[];
  }[];
  counts: Record<string, number>;
  backlog?: { oldest_pending_at: number | null; pending_over_24h: number; pending_over_7d: number };
  next_cursor: number | string | null;
  read_only: boolean;
};
const reports = async () => (await (await list(context("/reports?format=json"))).json<DeskResponse>()).reports;
const row = (sql: string) => sqlite.prepare(sql).get();
// Sibling reports come from independent installations. A repeat from one device is idempotent.
let reporter = 0;
const addReport = async (target: string | null = "m1") => {
  const res = await submit(
    context(
      "/api/report",
      "POST",
      {
        meme_id: target,
        meme_url: "https://untrusted.example.test/wrong.png",
        meme_title: "Fake",
        device_id: (++reporter).toString(16).padStart(64, "0"),
        reason: "NSFW",
        author: "example",
        details: "Keep this evidence"
      },
      false
    ) as unknown as Parameters<typeof submit>[0]
  );
  expect(res.status).toBe(200);
};

beforeEach(async () => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("d1/schema.sql", "utf8"));
  sqlite.exec(migration);
  sqlite.exec(integrity);
  sqlite.exec(readFileSync("d1/migrations/037_report_ingestion.sql", "utf8"));
  sqlite.exec(queueMigration);
  sqlite.exec(`
    CREATE TABLE meme_curation (meme_id TEXT, user_id TEXT, corpus_status TEXT, reviewed_at TEXT, updated_at TEXT);
    CREATE TABLE meme_curation_final (meme_id TEXT PRIMARY KEY, corpus_status TEXT);
    CREATE TABLE ingestion_jobs (meme_id TEXT, job_id TEXT, storage_path TEXT, content_hash TEXT, upload_state TEXT, state TEXT);
    INSERT INTO memes (id,title,storage_path,is_active,status,corpus_status)
      VALUES ('m1','Canonical','one.png',1,'active','active');
    INSERT INTO meme_curation_final VALUES ('m1','keep');
  `);
  sqlite.exec(readFileSync("d1/migrations/011_force_removals.sql", "utf8"));
  sqlite.exec(readFileSync("d1/migrations/041_cleanup_guards.sql", "utf8"));
  sqlite.exec(readFileSync("d1/migrations/042_force_history.sql", "utf8"));
  for (const table of DEPENDENT_CHILD_TABLES) {
    sqlite.exec(`CREATE TABLE IF NOT EXISTS ${table} (meme_id TEXT)`);
  }
  sqlite.prepare("UPDATE memes SET content_hash = ?").run(await computeSha256(bytes));
  cache.clear();
  remove.mockClear();
  env = {
    ADMIN_API_TOKEN: "test",
    R2_PUBLIC_URL: "https://cdn.example.test/",
    DB: database(),
    MEMES_BUCKET: { delete: remove, get: vi.fn(async () => ({ version: "initial", body: bytes })), head: vi.fn(async () => ({ version: "initial" })) } as unknown as R2Bucket,
    ANALYTICS_KV: {
      get: async (key: string) => cache.get(key) ?? null,
      put: async (key: string, value: string) => {
        cache.set(key, value);
      },
      delete: async (key: string) => {
        cache.delete(key);
      }
    } as unknown as KVNamespace
  };
  await addReport();
});
afterEach(() => sqlite.close());

describe("report desk", () => {
  it("preserves pre-existing submissions when migration 035 is reapplied", () => {
    sqlite.exec(migration);
    expect(row("SELECT count(*) n FROM meme_reports")).toEqual({ n: 1 });
  });
  it("protects reads and writes and serves a parseable desk script", async () => {
    expect((await list(context("/reports?format=json", "GET", undefined, false))).status).toBe(401);
    expect((await moderate(context("/reports", "PATCH", { id: 1, action: "archive_meme" }, false))).status).toBe(401);
    const html = await (await list(context("/reports"))).text();
    const script = html.split(/<script nonce="[a-f0-9]+">/)[1].split("</script>")[0];
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain("Permanently Remove");
    expect(remove).not.toHaveBeenCalled();
  });
  it("renders media controls only for verified targets and sends the displayed URL", async () => {
    const html = await (await list(context("/reports"))).text();
    const script = html.split(/<script nonce="[a-f0-9]+">/)[1].split("</script>")[0];
    const node = () => ({
      value: "",
      innerHTML: "",
      style: {},
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {}
    });
    const cards = node(),
      history = node(),
      view = node();
    const fetch = vi.fn(async (_path: string, _options: RequestInit) => Response.json({ reports: [] }));
    const sandbox = createContext({
      document: {
        getElementById: (id: string) =>
          id === "reports" ? cards : id === "history-1" ? history : id === "view" ? view : node(),
        querySelectorAll: () => [],
        addEventListener() {}
      },
      URL,
      sessionStorage: { getItem() {} },
      window: { addEventListener() {}, confirm: () => true },
      setTimeout() {},
      clearTimeout() {},
      fetch
    });
    runInContext(script, sandbox);
    const [target] = await reports();
    const render = (changes: object) => {
      sandbox.item = { ...target, ...changes };
      runInContext("state.reports=[item];render()", sandbox);
      return cards.innerHTML;
    };
    expect(render({ meme_url: null })).not.toMatch(/data-action="(archive_meme|blacklist_meme|mark_nsfw)"|<img /);
    expect(render({ hold_id: 123 })).toContain('data-action="restore"');
    expect(render({})).toContain('data-action="quarantine"');
    expect(render({})).toContain('data-history="1"');
    expect(render({ media_type: "video" })).toContain("<video controls");
    const markup = render({});
    for (const name of ["archive_meme", "blacklist_meme", "mark_nsfw", "resolved", "dismissed"]) {
      expect(markup).toContain(`data-action="${name}"`);
    }
    fetch.mockResolvedValueOnce(new Response(bytes, { headers: { "X-Report-Review": "revision" } }));
    const decision = { ...node(), showModal() {}, addEventListener(_event: string, done: () => void) {
      Object.assign(this, { returnValue: "confirmed" });
      done();
    }};
    const confirm = node();
    const lookup = sandbox.document.getElementById;
    sandbox.document.getElementById = (id: string) => id === "decision" ? decision :
      id === "decision-confirm" ? confirm : id === "decision-media" ? { replaceChildren() {} } : lookup(id);
    sandbox.document.createElement = () => ({ addEventListener(_event: string, loaded: () => void) { loaded(); }, removeAttribute() {} });
    await runInContext('updateReport({dataset:{action:"archive_meme",id:"1",memeId:"m1"}})', sandbox);
    expect(fetch.mock.calls[0][0]).toContain("review=1");
    expect(JSON.parse(String(fetch.mock.calls[1][1].body))).toMatchObject({
      review_revision: "revision",
      preview_url: canonical,
      meme_id: "m1",
      expected_hold: null,
      expected_updated_at: target.updated_at
    });
    expect(fetch.mock.calls[2][0]).toContain("/reports?format=json");
    fetch.mockResolvedValueOnce(
      Response.json({
        actions: [
          { action: "quarantine", actor: "admin_api_token", report_id: 1, created_at: 123, note: "<img src=x>" }
        ]
      })
    );
    await runInContext("historyFor('1')", sandbox);
    expect(history.innerHTML).toContain("&lt;img src=x&gt;");
    expect(history.innerHTML).not.toContain("<img");
    view.value = "cleanup";
    fetch.mockResolvedValueOnce(
      Response.json({ jobs: [{ purge_id: 42, status: "blocked", report_id: 1, attempts: 1, meme_id: "<bad>" }] })
    );
    await runInContext("load()", sandbox);
    expect(cards.innerHTML).toContain('data-action="retry_cleanup" data-id="42"');
    expect(cards.innerHTML).toContain("&lt;bad&gt;");
    view.value = "";
    fetch.mockResolvedValueOnce(Response.json({ reports: [target], read_only: true }));
    await runInContext("load()", sandbox);
    expect(cards.innerHTML).not.toContain("data-action=");
  });
  it("uses catalog metadata and rejects stale previews and inconsistent targets", async () => {
    const items = await reports();
    expect(items[0]).toMatchObject({ meme_url: canonical, meme_title: "Canonical" });
    expect(JSON.stringify(items)).not.toContain("untrusted");
    expect((await patch("archive_meme", { meme_id: "wrong" })).status).toBe(409);
    sqlite.exec("UPDATE memes SET storage_path = 'changed.png'");
    expect((await patch("blacklist_meme", { preview_url: canonical })).status).toBe(409);
    expect(remove).not.toHaveBeenCalled();
    expect(row("SELECT * FROM content_blacklist")).toBeUndefined();
  });
  it("does not fall back to the supplied preview for missing or unlinked targets", async () => {
    await addReport(null);
    await addReport("missing");
    expect(
      (await reports())
        .filter((r: { meme_id: string }) => r.meme_id !== "m1")
        .every((r: { meme_url: string }) => !r.meme_url)
    ).toBe(true);
    expect((await patch("archive_meme", { id: 2 })).status).toBe(400);
    expect((await patch("mark_nsfw", { id: 3 })).status).toBe(404);
    expect((await patch("dismissed", { id: 3 })).status).toBe(200);
  });
  it("resolves pending siblings, preserves prior dismissals, and records cleanup once", async () => {
    await addReport();
    await addReport();
    await patch("dismissed", { id: 3 });
    const res = await patch("archive_meme", { preview_url: canonical });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "resolved", cleanup_pending: false });
    expect(sqlite.prepare("SELECT status FROM meme_reports ORDER BY id").all()).toEqual([
      { status: "resolved" },
      { status: "resolved" },
      { status: "dismissed" }
    ]);
    expect(row("SELECT details FROM meme_reports")).toEqual({ details: "Keep this evidence" });
    expect(row("SELECT * FROM memes")).toBeUndefined();
    expect(row("SELECT * FROM meme_curation_final")).toBeUndefined();
    expect(row("SELECT r2_deleted,actor FROM meme_purge_log")).toEqual({ r2_deleted: 1, actor: "moderation_report" });
    expect((await reports())[0].meme_url).toBeNull();
    expect((await patch("archive_meme")).status).toBe(404);
    expect(remove).toHaveBeenCalledExactlyOnceWith("one.png");
  });
  it("retains reports even when another workflow purges the target", async () => {
    await purgeMeme(env, "m1", { actor: "test", reason: "unanimous_exclude" });
    expect(row("SELECT meme_id FROM meme_reports")).toEqual({ meme_id: "m1" });
  });
  it("blocks identical bytes on reupload and preserves prior ban records", async () => {
    sqlite.exec("INSERT INTO content_blacklist(type,value,reason,banned_at) VALUES('meme_id','m1','earlier',1)");
    expect((await patch("blacklist_meme")).status).toBe(200);
    expect(row("SELECT reason FROM content_blacklist WHERE value='m1'")).toEqual({ reason: "earlier" });
    expect(row("SELECT value FROM content_blacklist WHERE type='content_hash'")).toEqual({
      value: await computeSha256(bytes)
    });
    expect(await verifyMediaBytes(env, "renamed.png", bytes)).toMatchObject({
      ok: false,
      rejectReason: "blacklisted"
    });
    expect((await verifyMediaBytes(env, "other.png", new Uint8Array([...bytes, 1]))).ok).toBe(true);
  });
  it("does not derive bucket deletion keys from external image URLs", async () => {
    sqlite.exec(
      "UPDATE memes SET storage_path=NULL, image_url='https://external.example.test/one.png', content_hash=NULL"
    );
    expect((await patch("blacklist_meme")).status).toBe(200);
    expect(remove).not.toHaveBeenCalled();
    expect(row("SELECT type,value FROM content_blacklist")).toEqual({ type: "meme_id", value: "m1" });
  });
  it("refuses non-media URLs and still permits status-only resolution", async () => {
    sqlite.exec("UPDATE memes SET storage_path=NULL, image_url='data:text/plain,example'");
    expect((await reports())[0].meme_url).toBeNull();
    expect((await patch("archive_meme")).status).toBe(409);
    expect((await patch("resolved")).status).toBe(200);
    expect(remove).not.toHaveBeenCalled();
  });
  it("resolves only the selected NSFW report and keeps other concerns open", async () => {
    await addReport();
    const result = await patch("mark_nsfw", { preview_url: canonical });
    expect(result.status).toBe(200);
    expect(row("SELECT status FROM meme_reports WHERE id = 2")).toEqual({ status: "pending" });
    expect(remove).not.toHaveBeenCalled();
  });
  it("fails safely with an incompatible blacklist schema", async () => {
    sqlite.exec("DROP TABLE content_blacklist; CREATE TABLE content_blacklist (id INTEGER PRIMARY KEY)");
    expect((await patch("blacklist_meme")).status).toBe(503);
    expect(row("SELECT status FROM meme_reports")).toEqual({ status: "pending" });
    expect(remove).not.toHaveBeenCalled();
  });
  it("rolls back the ban, report and purge before R2 deletion on database failure", async () => {
    sqlite.exec("CREATE TRIGGER fail BEFORE DELETE ON memes BEGIN SELECT RAISE(ABORT,'failed'); END");
    expect((await patch("blacklist_meme")).status).toBe(500);
    expect(row("SELECT * FROM content_blacklist")).toBeUndefined();
    expect(row("SELECT * FROM meme_purge_log")).toBeUndefined();
    expect(row("SELECT status FROM meme_reports")).toEqual({ status: "pending" });
    expect(row("SELECT id FROM memes")).toEqual({ id: "m1" });
    expect(row("SELECT meme_id FROM meme_curation_final")).toEqual({ meme_id: "m1" });
    expect(remove).not.toHaveBeenCalled();
  });
  it("reports an incomplete storage cleanup without undoing the database decision", async () => {
    remove.mockRejectedValueOnce(new Error("R2 unavailable"));
    const res = await patch("archive_meme");
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ cleanup_pending: true });
    expect(row("SELECT r2_deleted,storage_path FROM meme_purge_log")).toEqual({
      r2_deleted: 0,
      storage_path: "one.png"
    });
    expect(row("SELECT status FROM meme_reports")).toEqual({ status: "resolved" });
    expect(await getRandomMeme(env)).toBeNull();
  });
  it("does not resurrect a pending R2 deletion in storage sync", async () => {
    sqlite.exec("UPDATE memes SET content_hash=NULL");
    remove.mockRejectedValueOnce(new Error("R2 unavailable"));
    expect((await patch("archive_meme")).status).toBe(202);
    const sync = await intakeMeme(env, { storagePath: "one.png", source: "r2_sync", actor: "test" });
    expect(sync).toEqual({ ok: false, rejectReason: "moderation_cleanup_pending" });
  });
  it("evicts public caches directly when KV refuses the epoch update", async () => {
    await getDailyMeme(env);
    await catalog(context("/api/catalog"));
    vi.spyOn(env.ANALYTICS_KV!, "put").mockRejectedValueOnce(new Error("rate limited"));
    expect((await patch("mark_nsfw")).status).toBe(200);
    expect(await getDailyMeme(env)).toBeNull();
    expect((await (await catalog(context("/api/catalog"))).json<{ total: number }>()).total).toBe(0);
  });
  it("rejects a target replaced between preview validation and the purge batch", async () => {
    const batch = env.DB.batch.bind(env.DB);
    vi.spyOn(env.DB, "batch").mockImplementationOnce((stmts) => {
      sqlite.exec("UPDATE memes SET content_hash='replacement'");
      return batch(stmts);
    });
    expect((await patch("archive_meme")).status).toBe(409);
    expect(row("SELECT content_hash FROM memes")).toEqual({ content_hash: "replacement" });
    expect(row("SELECT * FROM meme_purge_log")).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });
  it("rolls back the flag when report resolution fails", async () => {
    sqlite.exec("CREATE TRIGGER fail BEFORE UPDATE ON meme_reports BEGIN SELECT RAISE(ABORT,'failed'); END");
    expect((await patch("mark_nsfw")).status).toBe(500);
    expect(row("SELECT is_nsfw FROM memes")).toEqual({ is_nsfw: 0 });
  });
  it("still evicts the same public keys when another flag writer hits a KV rate limit", async () => {
    await getDailyMeme(env);
    await catalog(context("/api/catalog"));
    sqlite.exec("UPDATE memes SET is_nsfw=1");
    vi.spyOn(env.ANALYTICS_KV!, "put").mockRejectedValueOnce(new Error("rate limited"));
    await invalidateCorpusCaches(env, { moderation: true });
    expect(await getDailyMeme(env)).toBeNull();
    expect((await (await catalog(context("/api/catalog"))).json<{ total: number }>()).total).toBe(0);
  });
  it("evicts warm daily and catalog results and isolates explicit NSFW requests", async () => {
    expect((await getDailyMeme(env))?.id).toBe("m1");
    const old = await catalog(context("/api/catalog"));
    expect((await old.json<{ total: number }>()).total).toBe(1);
    expect((await patch("mark_nsfw")).status).toBe(200);
    expect(row("SELECT is_nsfw,nsfw_flagged_by FROM memes")).toEqual({ is_nsfw: 1, nsfw_flagged_by: "report" });
    expect(await getDailyMeme(env)).toBeNull();
    expect(await getRandomMeme(env)).toBeNull();
    expect((await getRandomMeme(env, { nsfw: true }))?.id).toBe("m1");
    expect((await getDailyMeme(env, { nsfw: true }))?.id).toBe("m1");
    expect((await (await catalog(context("/api/catalog?nsfw=1"))).json<{ total: number }>()).total).toBe(1);
    const safe = context("/api/catalog");
    safe.request.headers.set("If-None-Match", old.headers.get("ETag")!);
    const fresh = await catalog(safe);
    expect(fresh.status).toBe(200);
    expect((await fresh.json<{ total: number }>()).total).toBe(0);
    expect(fresh.headers.get("Cache-Control")).toContain("must-revalidate");
  });
});

const desk = async (query: string) => (await list(context("/reports?format=json&" + query))).json<DeskResponse>();
const jobRow = () => row("SELECT status, attempts, last_error FROM moderation_jobs");
const pendingCleanup = async () => {
  remove.mockRejectedValueOnce(new Error("sensitive storage error"));
  expect((await patch("archive_meme")).status).toBe(202);
};

describe("audited moderation", () => {
  it("is read-only before 036 and rechecks after a rolling migration", async () => {
    sqlite.exec("DROP TABLE moderation_jobs; DROP TABLE moderation_actions; DROP TABLE moderation_holds");
    expect((await desk("")).read_only).toBe(true);
    expect((await patch("resolved")).status).toBe(503);
    expect((await patch("archive_meme")).status).toBe(503);
    expect((await getDailyMeme(env))?.id).toBe("m1");
    expect((await recoverModerationJobs(env)).attempted).toBe(0);
    sqlite.exec(integrity);
    expect((await patch("quarantine")).status).toBe(200);
    expect(await getDailyMeme(env)).toBeNull();
  });

  it("rejects incomplete schemas and never falls back to unaudited writes", async () => {
    sqlite.exec("DROP TABLE moderation_jobs; CREATE TABLE moderation_jobs (purge_id INTEGER)");
    expect((await patch("blacklist_meme")).status).toBe(503);
    expect(row("SELECT id FROM memes")).toEqual({ id: "m1" });
    expect(remove).not.toHaveBeenCalled();
  });

  it("keeps notes private, bounded, server-attributed and append-only across a permanent purge", async () => {
    expect((await patch("dismissed", { note: "a".repeat(501) })).status).toBe(400);
    expect((await patch("dismissed", { note: "  first  ", actor: "spoof" })).status).toBe(200);
    await patch("pending");
    await addReport();
    await patch("blacklist_meme");
    const { actions } = await desk("history=1");
    expect(actions.map((a: { action: string }) => a.action)).toEqual([
      "linked_resolution",
      "blacklist_meme",
      "pending",
      "dismissed"
    ]);
    expect(actions[0]).toMatchObject({
      report_id: 2,
      actor: "system",
      previous_status: "pending",
      next_status: "resolved"
    });
    expect(actions[3]).toMatchObject({
      actor: "admin_api_token",
      note: "first",
      previous_status: "pending",
      next_status: "dismissed"
    });
    for (const { device_id } of sqlite.prepare("SELECT device_id FROM meme_reports").all()) {
      expect(JSON.stringify(actions)).not.toContain(String(device_id));
    }
    for (const query of ["history=1", "view=cleanup", "view=quarantine"]) {
      expect((await list(context("/reports?format=json&" + query, "GET", undefined, false))).status).toBe(401);
    }
    expect(() => sqlite.exec("DELETE FROM moderation_actions")).toThrow(/append only/);
    expect(() => sqlite.exec("UPDATE moderation_actions SET note='overwrite'")).toThrow(/append only/);
  });

  it.each(["quarantine", "dismissed", "mark_nsfw", "blacklist_meme"])(
    "rolls back %s when history cannot be written",
    async (action) => {
      sqlite.exec("CREATE TRIGGER fail BEFORE INSERT ON moderation_actions BEGIN SELECT RAISE(ABORT,'failed'); END");
      expect((await patch(action)).status).toBe(500);
      for (const table of [
        "moderation_actions",
        "moderation_holds",
        "moderation_jobs",
        "meme_purge_log",
        "content_blacklist"
      ]) {
        expect(row("SELECT * FROM " + table)).toBeUndefined();
      }
      expect(row("SELECT status FROM meme_reports")).toEqual({ status: "pending" });
      expect(row("SELECT is_nsfw FROM memes")).toEqual({ is_nsfw: 0 });
      expect(remove).not.toHaveBeenCalled();
    }
  );

  it("isolates stale decisions on the same and sibling reports", async () => {
    await addReport();
    const original = row("SELECT updated_at FROM meme_reports WHERE id=1")!;
    await patch("quarantine");
    expect((await patch("dismissed", { expected_updated_at: original.updated_at })).status).toBe(409);
    expect((await patch("archive_meme", { id: 2, expected_hold: null })).status).toBe(409);
    expect((await patch("quarantine", { id: 2 })).status).toBe(409);
    const oldHold = row("SELECT id FROM moderation_holds")!.id;
    await patch("restore");
    await patch("quarantine");
    expect((await patch("restore", { id: 2, expected_hold: oldHold })).status).toBe(409);
    expect((await desk("history=2")).actions).toHaveLength(3);
    expect(remove).not.toHaveBeenCalled();
  });

  it("checks report versions again inside the purge transaction", async () => {
    const batch = env.DB.batch.bind(env.DB);
    vi.spyOn(env.DB, "batch").mockImplementationOnce((stmts) => {
      sqlite.exec("UPDATE meme_reports SET updated_at=updated_at+1, status='dismissed'");
      return batch(stmts);
    });
    expect((await patch("archive_meme")).status).toBe(409);
    expect(row("SELECT status FROM meme_reports")).toEqual({ status: "dismissed" });
    expect(row("SELECT * FROM moderation_jobs")).toBeUndefined();
    expect(row("SELECT * FROM meme_purge_log")).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("reversible report holds", () => {
  it("hides every delivery variant despite stale KV, preserving votes, approval and media", async () => {
    sqlite.exec("INSERT INTO meme_curation(meme_id,user_id,corpus_status) VALUES('m1','user-judge1','keep')");
    await addReport();
    for (const nsfw of [false, true]) {
      expect((await getDailyMeme(env, { nsfw }))?.id).toBe("m1");
      await catalog(context("/api/catalog?nsfw=" + Number(nsfw)));
    }
    const stale = new Map(cache);
    expect((await patch("quarantine")).status).toBe(200);
    for (const [key, value] of stale) cache.set(key, value);
    cache.delete("corpus:epoch:v1");
    for (const nsfw of [false, true]) {
      expect(await getDailyMeme(env, { nsfw })).toBeNull();
      expect(await getRandomMeme(env, { nsfw })).toBeNull();
      expect(
        (await (await catalog(context("/api/catalog?nsfw=" + Number(nsfw)))).json<{ total: number }>()).total
      ).toBe(0);
    }
    expect(row("SELECT is_active,corpus_status,status FROM memes")).toEqual({
      is_active: 1,
      corpus_status: "active",
      status: "active"
    });
    expect(row("SELECT user_id FROM meme_curation")).toEqual({ user_id: "user-judge1" });
    expect(row("SELECT corpus_status FROM meme_curation_final")).toEqual({ corpus_status: "keep" });
    await patch("dismissed");
    expect((await desk("view=quarantine")).reports).toHaveLength(1);
    expect((await patch("restore", { id: 2 })).status).toBe(200);
    expect((await desk("view=quarantine")).reports).toHaveLength(0);
    expect((await getDailyMeme(env))?.id).toBe("m1");
    expect(row("SELECT status FROM meme_reports WHERE id=1")).toEqual({ status: "dismissed" });
    expect(remove).not.toHaveBeenCalled();
  });

  it("pages holds independently of newer reports and tracks one entry per meme", async () => {
    await patch("quarantine");
    sqlite.exec("INSERT INTO memes(id,title,storage_path) VALUES ('m2','second','two.png')");
    await addReport("m2");
    await patch("quarantine", { id: 2 });
    await addReport("m2");
    const page = await desk("view=quarantine&limit=1");
    expect(page.reports.map((r: any) => r.id)).toEqual([2]);
    const next = await desk("view=quarantine&limit=1&before=" + page.next_cursor);
    expect(next.reports.map((r: any) => r.id)).toEqual([1]);
    expect(next.next_cursor).toBeNull();
  });

  it("never restores approval or clears NSFW when lifting a hold", async () => {
    await patch("quarantine");
    await patch("mark_nsfw");
    expect(await getRandomMeme(env, { nsfw: true })).toBeNull();
    await patch("restore");
    expect(await getRandomMeme(env)).toBeNull();
    expect((await getRandomMeme(env, { nsfw: true }))?.id).toBe("m1");
    await patch("quarantine");
    sqlite.exec("DELETE FROM meme_curation_final");
    await patch("restore");
    expect(await getRandomMeme(env, { nsfw: true })).toBeNull();
  });

  it("removes the hold on purge and retains both decisions", async () => {
    await patch("quarantine");
    expect((await patch("archive_meme")).status).toBe(200);
    expect(row("SELECT * FROM moderation_holds")).toBeUndefined();
    expect((await desk("history=1")).actions).toHaveLength(2);
  });
});

describe("reviewed media identity", () => {
  const decide = (fields: object) => moderate(context("/reports", "PATCH", { id: 1, action: "blacklist_meme", ...fields }));

  it("streams the exact stored bytes only for an authenticated individual review", async () => {
    await desk("view=reports");
    await desk("view=cases");
    expect((await list(context("/reports?format=json&review=1", "GET", undefined, false))).status).toBe(401);
    expect((await list(context("/reports?format=json&review=abc"))).status).toBe(400);
    expect(env.MEMES_BUCKET.get).not.toHaveBeenCalled();
    const response = await list(context("/reports?format=json&review=1"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(response.headers.get("X-Report-Review")).toMatch(/^[a-f0-9]{64}$/);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(env.MEMES_BUCKET.get).toHaveBeenCalledExactlyOnceWith("one.png");
  });

  it("requires the preview, version, hold, report and exact reviewed revision", async () => {
    const selected = await review();
    for (const field of ["review_revision", "preview_url", "expected_updated_at", "expected_hold", "meme_id"]) {
      expect((await decide({ ...selected, [field]: undefined })).status).toBe(409);
    }
    expect((await decide({ ...selected, review_revision: "0".repeat(64) })).status).toBe(409);
    await addReport();
    expect((await decide({ ...selected, id: 2, expected_updated_at: row("SELECT updated_at FROM meme_reports WHERE id=2")!.updated_at })).status).toBe(409);
    sqlite.exec("UPDATE memes SET content_hash='different'");
    expect((await decide(selected)).status).toBe(409);
    expect(row("SELECT * FROM content_blacklist")).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });

  it("leaves the decision pending if storage cannot prove identity", async () => {
    const selected = await review();
    vi.mocked(env.MEMES_BUCKET.get).mockRejectedValueOnce(new Error("offline"));
    expect((await list(context("/reports?format=json&review=1"))).status).toBe(503);
    vi.mocked(env.MEMES_BUCKET.head).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(null);
    expect((await decide(selected)).status).toBe(503);
    expect((await decide(selected)).status).toBe(503);
    expect(row("SELECT status FROM meme_reports")).toEqual({ status: "pending" });
    expect(row("SELECT * FROM moderation_jobs")).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });

  it("preserves a judge record inserted just before the D1 batch", async () => {
    const batch = env.DB.batch.bind(env.DB);
    vi.spyOn(env.DB, "batch").mockImplementationOnce((statements) => {
      sqlite.exec("INSERT INTO meme_force_removals(meme_id,removed_by) VALUES('m1','judge1')");
      return batch(statements);
    });
    expect((await patch("blacklist_meme")).status).toBe(409);
    expect(row("SELECT meme_id FROM meme_force_removals")).toEqual({ meme_id: "m1" });
    expect(row("SELECT * FROM content_blacklist")).toBeUndefined();
    expect(row("SELECT * FROM meme_purge_log")).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });

  it("blocks cleanup if the object changes during the D1 commit", async () => {
    const batch = env.DB.batch.bind(env.DB);
    vi.spyOn(env.DB, "batch").mockImplementationOnce((statements) => {
      vi.mocked(env.MEMES_BUCKET.head).mockResolvedValue({ version: "new" } as R2Object);
      return batch(statements);
    });
    expect((await patch("archive_meme")).status).toBe(202);
    expect(row("SELECT object_version, status FROM moderation_jobs")).toEqual({ object_version: "initial", status: "blocked" });
    expect(remove).not.toHaveBeenCalled();
  });

  it.each(["../other.png", "one.png?size=2", "folder%2Fone.png", "one.png#fragment"])(
    "refuses ambiguous storage path %s", async key => {
      sqlite.prepare("UPDATE memes SET storage_path=?").run(key);
      expect((await list(context("/reports?format=json&review=1"))).status).toBe(409);
      expect(env.MEMES_BUCKET.get).not.toHaveBeenCalled();
    }
  );

  it("maps an encoded URL-only object under a configured base path", async () => {
    env.R2_PUBLIC_URL = "https://cdn.example.test/assets/";
    sqlite.exec("UPDATE memes SET storage_path=NULL, image_url='https://cdn.example.test/assets/one%20two.png'");
    expect((await patch("archive_meme")).status).toBe(200);
    expect(remove).toHaveBeenCalledExactlyOnceWith("one two.png");
  });
});

describe("durable R2 recovery", () => {
  it.each(["missing URL", "missing base", "changed base"])("blocks automatic and manual retries for %s", async mode => {
    await pendingCleanup();
    sqlite.exec("UPDATE moderation_jobs SET next_attempt_at=0");
    if (mode === "missing URL") sqlite.exec("UPDATE moderation_jobs SET public_url=NULL");
    if (mode === "missing base") delete env.R2_PUBLIC_URL;
    if (mode === "changed base") env.R2_PUBLIC_URL = "https://new.example.test";
    expect((await recoverModerationJobs(env)).blocked).toBe(1);
    expect((await patch("retry_cleanup")).status).toBe(202);
    expect(jobRow()).toMatchObject({ status: "blocked", last_error: "Public storage URL missing or changed" });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(row("SELECT r2_deleted FROM meme_purge_log")).toEqual({ r2_deleted: 0 });
  });

  it("backs off, reclaims expired leases and tolerates repeated triggers", async () => {
    await pendingCleanup();
    expect(jobRow()).toMatchObject({ status: "pending", attempts: 1 });
    expect(JSON.stringify(await desk("view=cleanup"))).not.toContain("sensitive");
    expect((await recoverModerationJobs(env)).attempted).toBe(0);
    sqlite.exec("UPDATE moderation_jobs SET status='running'");
    expect((await patch("retry_cleanup")).status).toBe(409);
    sqlite.exec("UPDATE moderation_jobs SET next_attempt_at=0");
    expect(await recoverModerationJobs(env)).toEqual({ attempted: 1, completed: 1, blocked: 0 });
    expect(jobRow()).toMatchObject({ status: "completed", attempts: 2 });
    expect(row("SELECT r2_deleted FROM meme_purge_log")).toEqual({ r2_deleted: 1 });
    expect((await desk("view=cleanup")).jobs).toHaveLength(0);
    expect((await patch("retry_cleanup")).status).toBe(409);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("excludes a competing worker while a manual retry owns the lease", async () => {
    await pendingCleanup();
    remove.mockImplementationOnce(async () => {
      expect(await runCleanup(env, 1, true)).toBe("unavailable");
    });
    expect((await patch("retry_cleanup")).status).toBe(200);
    expect((await desk("history=1")).actions.map((a: any) => a.action)).toEqual(["retry_cleanup", "archive_meme"]);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("stops automatic retries after five attempts", async () => {
    await pendingCleanup();
    for (let n = 2; n <= 5; n++) {
      sqlite.exec("UPDATE moderation_jobs SET next_attempt_at=0");
      remove.mockRejectedValueOnce(new Error("offline"));
      await recoverModerationJobs(env);
    }
    expect(jobRow()).toMatchObject({ status: "blocked", attempts: 5 });
    sqlite.exec("UPDATE moderation_jobs SET next_attempt_at=0");
    expect((await recoverModerationJobs(env)).attempted).toBe(0);
    expect((await patch("retry_cleanup")).status).toBe(200);
  });

  it("never deletes a replacement version, including on explicit retry", async () => {
    await pendingCleanup();
    vi.mocked(env.MEMES_BUCKET.head).mockResolvedValue({ version: "replacement" } as R2Object);
    expect((await patch("retry_cleanup")).status).toBe(202);
    expect(jobRow()).toMatchObject({ status: "blocked" });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(row("SELECT r2_deleted FROM meme_purge_log")).toEqual({ r2_deleted: 0 });
  });

  it.each([
    ["/one.png", null],
    [null, canonical],
    [null, canonical + "?v=2"],
    [null, canonical + "#fragment"]
  ])("protects a referenced object at %s or %s", async (storage, url) => {
    sqlite.prepare("INSERT INTO memes(id,storage_path,image_url) VALUES('shared',?,?)").run(storage, url);
    expect((await patch("archive_meme")).status).toBe(202);
    expect(jobRow()).toMatchObject({ status: "blocked", last_error: "Storage key is in use" });
    expect(remove).not.toHaveBeenCalled();
  });

  it("acknowledges a missing object after a failed receipt write without deleting twice", async () => {
    sqlite.exec("CREATE TRIGGER fail BEFORE UPDATE ON meme_purge_log BEGIN SELECT RAISE(ABORT,'failed'); END");
    expect((await patch("archive_meme")).status).toBe(202);
    expect(jobRow()).toMatchObject({ status: "pending" });
    sqlite.exec("DROP TRIGGER fail");
    vi.mocked(env.MEMES_BUCKET.head).mockResolvedValue(null);
    expect((await patch("retry_cleanup")).status).toBe(200);
    expect(row("SELECT r2_deleted FROM meme_purge_log")).toEqual({ r2_deleted: 1 });
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("keeps older blocked jobs reachable after a full page", async () => {
    sqlite.exec(`WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<101)
      INSERT INTO meme_purge_log(meme_id,reason,storage_path,actor) SELECT 'old','report',n||'.png','moderation_report' FROM numbers`);
    sqlite.exec(integrity);
    const page = await desk("view=cleanup");
    expect(page.jobs).toHaveLength(100);
    const next = await desk("view=cleanup&before=" + page.next_cursor);
    expect(next.jobs).toHaveLength(1);
    expect(next.jobs[0].purge_id).toBe(1);
  });

  it("migrates old receipts once, bounds each run and never deletes unverified objects", async () => {
    for (let i = 0; i < 4; i++) {
      sqlite
        .prepare(
          "INSERT INTO meme_purge_log (meme_id,reason,storage_path,actor,detail) VALUES('old','report',?,'moderation_report',?)"
        )
        .run(i + ".png", i === 0 ? "invalid" : JSON.stringify({ report_id: 1 }));
    }
    sqlite.exec(integrity);
    sqlite.exec(integrity);
    expect((await desk("view=cleanup")).jobs).toHaveLength(4);
    expect(await recoverModerationJobs(env)).toEqual({ attempted: 3, completed: 0, blocked: 3 });
    expect(remove).not.toHaveBeenCalled();
    vi.mocked(env.MEMES_BUCKET.head).mockResolvedValue(null);
    expect((await recoverModerationJobs(env)).completed).toBe(1);
  });

  it("keeps overdue pending receipts through maintenance then prunes completed ones without losing history", async () => {
    await pendingCleanup();
    sqlite.exec("UPDATE meme_purge_log SET purged_at='2020-01-01'");
    const first = await runMaintenance(env);
    expect(first.errors).toEqual([]);
    expect(first.pruned_logs).toBe(0);
    expect(jobRow()).toMatchObject({ status: "pending" });
    sqlite.exec("UPDATE moderation_jobs SET next_attempt_at=0");
    const second = await runMaintenance(env);
    expect(second.moderation_cleanup.completed).toBe(1);
    expect(second.pruned_logs).toBe(1);
    expect(jobRow()).toBeUndefined();
    expect((await desk("history=1")).actions).toHaveLength(1);
  });
});

describe("Phase 4 report queue", () => {
  it("groups and filters the Android violence label alongside its canonical spelling", async () => {
    await addReport();
    await addReport();
    sqlite.exec("UPDATE meme_reports SET reason='VIOLENT OR DANGEROUS CONTENT' WHERE id=2");
    sqlite.exec("UPDATE meme_reports SET reason='Violent or Dangerous Content' WHERE id=3");
    const { cases } = await desk("view=cases&reason=Violent%20or%20Dangerous%20Content");
    expect(cases).toHaveLength(1);
    expect(cases[0].reasons).toEqual([{ reason: "Violent or Dangerous Content", count: 2 }]);
  });

  function seed(n: number) {
    sqlite
      .prepare(
        `WITH RECURSIVE series(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM series WHERE n<?)
      INSERT INTO meme_reports(meme_id,meme_url,meme_title,author,source,reason,device_id,created_at,updated_at,details)
      SELECT 'case-'||n,'https://submitted.invalid/'||n,'Fake','writer','mobile','Harassment','reporter-'||n,
        1000+n%4,1000+n%4,CASE WHEN n=1 THEN 'needle %_ here' END FROM series`
      )
      .run(n);
  }

  it("groups across the full result set and never exposes reporter URLs, comments or device IDs in summaries", async () => {
    await addReport();
    await addReport();
    sqlite.exec("UPDATE meme_reports SET reason='INAPPROPRIATE / NSFW CONTENT' WHERE id=2");
    sqlite.exec(
      "UPDATE meme_reports SET device_id=(SELECT device_id FROM meme_reports WHERE id=1),reason='Copyright',status='dismissed' WHERE id=3"
    );
    const { cases, counts } = await desk("view=cases&summary=1");
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({
      meme_id: "m1",
      meme_url: canonical,
      report_count: 3,
      device_count: 2,
      pending_count: 2,
      reasons: [
        { reason: "NSFW", count: 2 },
        { reason: "Copyright", count: 1 }
      ]
    });
    expect(counts).toEqual({ total: 3, pending: 2, dismissed: 1, resolved: 0 });
    expect(JSON.stringify(cases)).not.toMatch(/untrusted|device_id|Keep this evidence|Fake/);
    const matched = await desk("view=cases&status=pending&reason=NSFW");
    expect(matched.cases[0].report_count).toBe(2);
    const review = await desk("view=reports&case_id=" + matched.cases[0].id);
    expect(review.reports).toHaveLength(3);
    expect(review.reports[0]).toHaveProperty("device_suffix");
    expect(review.reports[0]).not.toHaveProperty("device_id");
  });

  it("keeps unrelated missing IDs separate, including an ID matching the unlinked report number", async () => {
    await addReport(null);
    await addReport(null);
    await addReport("2");
    const result = await desk("view=cases");
    expect(result.cases).toHaveLength(4);
    for (const id of [2, 3, 4]) {
      const detail = await desk("view=reports&case_id=" + id);
      expect(detail.reports.map((r) => r.id)).toEqual([id]);
      expect(detail.reports[0].meme_url).toBeNull();
    }
  });

  it.each(["cases", "reports", ""])(
    "pages beyond 250 tied timestamps in %s with no repeats or later arrivals",
    async (view) => {
      seed(320);
      const prefix = "view=" + view + "&limit=83";
      let page = await desk(prefix + "&summary=1");
      expect(page.counts.total).toBe(321);
      await addReport("new arrival");
      await addReport("case-4");
      const seen: number[] = [];
      for (let i = 0; i < 6; i++) {
        const items = view === "cases" ? page.cases : page.reports;
        seen.push(...items.map((item) => item.id));
        if (!page.next_cursor) break;
        page = await desk(prefix + "&before=" + page.next_cursor);
      }
      expect(seen).toHaveLength(321);
      expect(new Set(seen).size).toBe(321);
      expect(Math.max(...seen)).toBe(321);
      expect((await desk(prefix + "&summary=1")).counts.total).toBe(323);
    }
  );

  it.each(["oldest", "newest", "priority"])("orders grouped pages by %s with deterministic ties", async (sort) => {
    await addReport("m2");
    await addReport("m2");
    await addReport("m3");
    sqlite.exec(
      "UPDATE meme_reports SET created_at=CASE id WHEN 1 THEN 30 WHEN 2 THEN 10 WHEN 3 THEN 20 ELSE 10 END"
    );
    const url = "view=cases&limit=1&sort=" + sort;
    const first = await desk(url);
    const second = await desk(url + "&before=" + first.next_cursor);
    const third = await desk(url + "&before=" + second.next_cursor);
    expect([first, second, third].map((p) => p.cases[0].meme_id)).toEqual(
      sort === "oldest" ? ["m2", "m3", "m1"] : sort === "newest" ? ["m1", "m2", "m3"] : ["m2", "m1", "m3"]
    );
    expect(third.next_cursor).toBeNull();
  });

  it("searches older pages, treats wildcards literally and counts across statuses", async () => {
    seed(380);
    sqlite.exec("UPDATE meme_reports SET status='resolved' WHERE id=2");
    expect((await desk("view=cases&q=%25_")).cases.map((r) => r.meme_id)).toEqual(["case-1"]);
    expect((await desk("view=reports&q=NEEDLE")).reports.map((r) => r.id)).toEqual([2]);
    expect((await desk("view=cases&q=%232")).cases.map((r) => r.meme_id)).toEqual(["case-1"]);
    const filtered = await desk("view=reports&summary=1&status=pending&reason=Harassment&sort=oldest&limit=1");
    expect(filtered.counts).toEqual({ total: 380, pending: 379, resolved: 1, dismissed: 0 });
    expect(filtered.reports[0].id).toBe(5);
    expect((await desk("view=cases&q=Canonical")).cases[0].meme_id).toBe("m1");
    expect((await desk("view=cases&q=Fake")).cases).toHaveLength(0);
  });

  it("refreshes group statistics after an individual decision, quarantine and purge", async () => {
    await addReport();
    await patch("dismissed");
    await patch("quarantine", { id: 2 });
    const held = await desk("view=cases&status=pending&summary=1");
    expect(held.cases[0]).toMatchObject({ report_count: 1, hold_id: 1 });
    expect(held.counts.dismissed).toBe(1);
    await patch("archive_meme", { id: 2 });
    expect((await desk("view=cases&status=pending")).cases).toEqual([]);
    expect((await desk("view=cases")).cases[0]).toMatchObject({
      meme_url: null,
      report_count: 2,
      pending_count: 0,
      hold_id: null
    });
  });

  it("rereads both queues without enabling actions before migration 036", async () => {
    sqlite.exec("DROP TABLE moderation_jobs; DROP TABLE moderation_actions; DROP TABLE moderation_holds");
    const grouped = await desk("view=cases");
    expect(grouped.read_only).toBe(true);
    expect(grouped.cases).toHaveLength(1);
    expect((await desk("view=reports&case_id=1")).read_only).toBe(true);
  });

  it("renders one safe preview for multiple submissions and ignores a superseded search", async () => {
    await addReport();
    sqlite.exec("UPDATE meme_reports SET reason='<img src=x>' WHERE id=1");
    const html = await (await list(context("/reports"))).text();
    const script = html.split(/<script nonce="[a-f0-9]+">/)[1].split("</script>")[0];
    const nodes = new Map();
    const getElementById = (name: string) => {
      if (!nodes.has(name))
        nodes.set(name, {
          value: "",
          innerHTML: "",
          classList: { toggle() {}, add() {}, remove() {} },
          addEventListener() {}
        });
      return nodes.get(name);
    };
    let complete: (response: Response) => void;
    const slow = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const fetch = vi.fn((path: string) => list(context(path))).mockReturnValueOnce(slow);
    const sandbox = createContext({
      document: { getElementById, querySelectorAll: () => [], addEventListener() {} },
      URL,
      sessionStorage: { getItem() {} },
      window: { addEventListener() {}, scrollTo() {} },
      clearTimeout() {},
      setTimeout() {},
      fetch
    });
    runInContext(script, sandbox);
    const cards = getElementById("reports");
    getElementById("view").value = "cases";
    getElementById("search").value = "old search";
    const old = runInContext("load()", sandbox);
    getElementById("search").value = "Canonical";
    await runInContext("load()", sandbox);
    complete!(Response.json({ cases: [] }));
    await old;
    expect(cards.innerHTML).toContain("2 reports");
    expect(cards.innerHTML).toContain("&lt;img src=x&gt;");
    expect(cards.innerHTML).not.toContain("data-action=");
    expect(fetch.mock.calls[1][0]).toContain("q=Canonical");
    getElementById("view").value = "reports";
    await runInContext("state.caseId='1';load()", sandbox);
    expect(cards.innerHTML.match(/class="preview-button"/g)).toHaveLength(1);
    expect(cards.innerHTML.match(/data-action="resolved"/g)).toHaveLength(2);
    expect(cards.innerHTML).not.toContain("untrusted");
    expect(cards.innerHTML).not.toContain("<img src=x>");
  });

  it("protects grouped data and rejects bad or incompatible cursor parameters", async () => {
    for (const query of ["view=cases", "view=reports&case_id=1", "view=cases&summary=1"]) {
      expect((await list(context("/reports?format=json&" + query, "GET", undefined, false))).status).toBe(401);
    }
    for (const query of [
      "status=unknown",
      "reason=nope",
      "sort=other",
      "view=reports&before=1",
      "view=cases&before=reports-newest:1:1:1",
      "view=cases&before=cases-newest:1:x:1",
      "case_id=0",
      "q=" + "x".repeat(151)
    ]) {
      expect((await list(context("/reports?format=json&" + query))).status).toBe(400);
    }
    expect((await list(context("/reports?format=json&view=reports&case_id=999"))).status).toBe(404);
  });

  it("replays migration 038 without data changes and uses both queue indexes", () => {
    sqlite.exec(queueMigration);
    expect(row("SELECT COUNT(*) AS n FROM meme_reports")).toEqual({ n: 1 });
    for (const [field, index] of [
      ["status", "idx_reports_status_time"],
      ["meme_id", "idx_reports_meme_time"]
    ]) {
      const plan = sqlite
        .prepare(
          "EXPLAIN QUERY PLAN SELECT * FROM meme_reports WHERE " +
            field +
            "=? ORDER BY created_at DESC,id DESC LIMIT 26"
        )
        .all("pending");
      expect(JSON.stringify(plan)).toContain(index);
    }
  });
});

describe("Phase 6 report privacy and operations", () => {
  const day = 86_400_000;
  const closed = (status = "dismissed", age = 2 * day) => {
    const version = Date.now() - age;
    sqlite.prepare("UPDATE meme_reports SET status=?,created_at=?,updated_at=?,moderator_notes='private' WHERE id=1")
      .run(status, version, version);
    return { confirm_redaction: true, expected_updated_at: version };
  };

  it("uses fresh nonces, blocks framing and never persists the supplied token", async () => {
    const page = await list(context("/reports"));
    const csp = page.headers.get("Content-Security-Policy")!;
    const html = await page.text();
    const nonce = html.match(/<script nonce="([a-f0-9]+)">/)![1];
    expect(nonce).toHaveLength(32);
    expect(csp).toContain("script-src 'nonce-" + nonce + "'");
    expect(csp).toContain("style-src 'nonce-" + nonce + "'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(page.headers.get("Cache-Control")).toBe("no-store");
    expect(page.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(html).not.toMatch(/Storage\.(getItem|setItem)| style=| onclick=/);
    expect(html).toContain('sessionStorage.removeItem("meme-capsule-report-token")');
    expect(await (await list(context("/reports"))).text()).not.toContain(nonce);
  });

  it("locks a suspended tab on activity before it can renew or reuse old credentials", async () => {
    const html = await (await list(context("/reports"))).text();
    const script = html.split(/<script nonce="[a-f0-9]+">/)[1].split("</script>")[0];
    let now = 1000;
    const fetch = vi.fn();
    const node = () => ({
      classList: { toggle() {}, add() {} }, addEventListener() {}, removeAttribute() {},
      value: "", innerHTML: "", textContent: ""
    });
    const fields = new Map<string, ReturnType<typeof node>>();
    const getElementById = (name: string) => {
      if (!fields.has(name)) fields.set(name, node());
      return fields.get(name)!;
    };
    const sandbox = createContext({
      Date: { now: () => now }, window: { addEventListener() {} },
      document: { getElementById, addEventListener() {} },
      sessionStorage: { removeItem() {} }, setTimeout() {}, clearTimeout() {}, fetch
    });
    runInContext(script, sandbox);
    runInContext('state.token="private";state.reports=[{id:1}];touchSession()', sandbox);
    now += 899999;
    runInContext("touchSession()", sandbox);
    expect(runInContext("state.token", sandbox)).toBe("private");
    now += 900001;
    runInContext("touchSession()", sandbox);
    expect(runInContext("state.token", sandbox)).toBe("");
    expect(runInContext("state.reports.length", sandbox)).toBe(0);
    expect(getElementById("login-error").textContent).toContain("inactivity");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("enforces the exact 24-hour boundary and keeps review pagination separate from ordinary reports", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const confirm = closed("resolved", day - 1);
      expect((await patch("redact", confirm)).status).toBe(409);
      clock.mockReturnValue(now + 1);
      await addReport();
      sqlite.prepare("UPDATE meme_reports SET status='dismissed',created_at=1,updated_at=1 WHERE id=2").run();
      const page = await desk("view=privacy&limit=1&summary=1");
      expect(page.counts.total).toBe(2);
      expect(page.reports[0].id).toBe(1);
      expect((await desk("view=privacy&limit=1&before=" + page.next_cursor)).reports[0].id).toBe(2);
      expect((await list(context("/reports?format=json&view=reports&before=" + page.next_cursor))).status).toBe(400);
      expect((await patch("redact", confirm)).status).toBe(200);
    } finally {
      clock.mockRestore();
    }
  });

  it("requires admin, explicit confirmation, a current version and no free-text note", async () => {
    const confirm = closed();
    expect((await list(context("/reports?format=json&view=privacy", "GET", undefined, false))).status).toBe(401);
    expect((await moderate(context("/reports", "PATCH", { id: 1, action: "redact", ...confirm }, false))).status).toBe(401);
    expect((await patch("redact", { confirm_redaction: true })).status).toBe(400);
    expect((await patch("redact", { ...confirm, confirm_redaction: "true" })).status).toBe(400);
    expect((await patch("redact", { ...confirm, note: "copy of evidence" })).status).toBe(400);
    expect((await patch("redact", { ...confirm, expected_updated_at: 1 })).status).toBe(409);
    expect(row("SELECT count(*) n FROM moderation_actions")).toEqual({ n: 0 });
    expect(row("SELECT details FROM meme_reports")).toEqual({ details: "Keep this evidence" });
  });

  it.each(["resolved", "dismissed"])("redacts one %s row once without changing the catalog, siblings or history", async status => {
    await addReport();
    await patch(status, { note: "Original decision" });
    const confirm = closed(status);
    const [eligible] = (await desk("view=privacy")).reports;
    expect(eligible.id).toBe(1);
    expect(eligible).not.toHaveProperty("device_id");
    expect((await patch("redact", confirm)).status).toBe(200);
    expect(await (await patch("redact", confirm)).json()).toMatchObject({ already_redacted: true });
    expect(row("SELECT * FROM meme_reports WHERE id=1")).toMatchObject({
      device_id: "", meme_title: "", meme_url: "", author: "", source: "", details: null, moderator_notes: null,
      status, meme_id: "m1", reason: "NSFW"
    });
    expect(row("SELECT details FROM meme_reports WHERE id=2")).toEqual({ details: "Keep this evidence" });
    expect((await desk("history=1")).actions).toMatchObject([
      { action: "redact", note: null, previous_status: status, next_status: status },
      { action: status, note: "Original decision" }
    ]);
    expect((await desk("view=privacy")).reports).toHaveLength(0);
    expect((await desk("view=cases")).cases[0]).toMatchObject({ report_count: 2, device_count: 1 });
    expect((await desk("view=reports&status=" + status)).reports[0]).toMatchObject({
      redacted: 1, device_suffix: null, meme_url: canonical
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it("excludes open, recently closed and held evidence even if the hold is on a sibling", async () => {
    const pending = closed("pending");
    expect((await patch("redact", pending)).status).toBe(409);
    const recent = closed("resolved", 1000);
    expect((await patch("redact", recent)).status).toBe(409);
    expect((await desk("view=privacy")).reports).toHaveLength(0);
    const old = closed();
    await addReport();
    expect((await patch("quarantine", { id: 2 })).status).toBe(200);
    expect((await desk("view=privacy")).reports).toHaveLength(0);
    expect((await patch("redact", old)).status).toBe(409);
    expect((await patch("restore", { id: 2 })).status).toBe(200);
    expect((await desk("view=privacy")).reports).toHaveLength(1);
    await patch("pending");
    expect((await patch("redact", old)).status).toBe(409);
  });

  it("retains evidence if the metadata schema is missing", async () => {
    const confirm = closed();
    sqlite.exec("ALTER TABLE meme_reports DROP COLUMN moderator_notes");
    expect((await patch("redact", confirm)).status).toBe(503);
    expect(row("SELECT count(*) n FROM moderation_actions")).toEqual({ n: 0 });
  });

  it.each(["UPDATE ON meme_reports", "INSERT ON moderation_actions"])("rolls back on failed %s", async clause => {
    const confirm = closed();
    sqlite.exec("CREATE TRIGGER fail BEFORE " + clause + " BEGIN SELECT RAISE(ABORT,'private failure'); END");
    const response = await patch("redact", confirm);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private failure");
    expect(row("SELECT count(*) n FROM moderation_actions")).toEqual({ n: 0 });
    expect(row("SELECT moderator_notes FROM meme_reports")).toEqual({ moderator_notes: "private" });
  });

  it("limits privacy lookups to an exact header hash and suppresses legacy free text on redaction", async () => {
    const confirm = closed();
    const hash = "bc".repeat(32);
    sqlite.prepare("UPDATE meme_reports SET device_id=?,reason='private legacy text',meme_id=NULL").run(hash);
    const lookup = (value: string, view = "privacy") => {
      const ctx = context("/reports?format=json&view=" + view);
      ctx.request.headers.set("X-Report-Device-Hash", value);
      return list(ctx);
    };
    expect((await desk("q=" + hash)).reports).toEqual([]);
    expect((await lookup("bc")).status).toBe(400);
    expect((await lookup(hash, "reports")).status).toBe(400);
    expect((await (await lookup("a".repeat(64))).json<DeskResponse>()).reports).toEqual([]);
    const found = await (await lookup(hash.toUpperCase())).json<DeskResponse>();
    expect(found.reports).toHaveLength(1);
    expect(JSON.stringify(found)).not.toContain(hash);
    expect((await patch("redact", confirm)).status).toBe(200);
    expect(row("SELECT reason FROM meme_reports")).toEqual({ reason: "Other" });
    expect((await (await lookup(hash)).json<DeskResponse>()).reports).toEqual([]);
    expect((await desk("view=cases&sort=priority")).cases[0].device_count).toBe(0);
  });

  it("counts pending ages across pages and limits the summary to the selected search", async () => {
    await addReport();
    await addReport();
    const oldest = Date.now() - 8 * day;
    sqlite.prepare("UPDATE meme_reports SET created_at=? WHERE id=1").run(oldest);
    sqlite.prepare("UPDATE meme_reports SET created_at=? WHERE id=2").run(Date.now() - 2 * day);
    const first = await desk("view=reports&summary=1&limit=1");
    expect(first.backlog).toEqual({ oldest_pending_at: oldest, pending_over_24h: 2, pending_over_7d: 1 });
    expect((await desk("view=cases&summary=1&q=%233")).backlog).toMatchObject({ pending_over_24h: 0 });
    expect((await desk("view=reports&summary=1&q=absent")).backlog).toEqual({
      oldest_pending_at: null, pending_over_24h: 0, pending_over_7d: 0
    });
    expect(await desk("view=reports")).not.toHaveProperty("backlog");
  });

  it("logs only a fixed outcome and status for moderation decisions and conflicts", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      await patch("dismissed", { note: "confidential" });
      await patch("resolved", { expected_updated_at: 0 });
      expect(log.mock.calls).toEqual([
        [{ event: "report_moderation", outcome: "completed", status: 200 }],
        [{ event: "report_moderation", outcome: "conflict", status: 409 }]
      ]);
    } finally {
      log.mockRestore();
    }
  });
});
