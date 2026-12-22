// Included in npm test. Run directly with node --import tsx --test scripts/report-release.test.mjs.
// These local safety checks must pass before enabling destructive report actions.
// Synthetic fixtures only. No Wrangler configuration or external services.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { DEPENDENT_CHILD_TABLES } from "../functions/_shared/corpus.ts";
import { onRequestGet as catalog } from "../functions/api/catalog.ts";
import { onRequestGet, onRequestPatch } from "../functions/reports.ts";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

function fixture(t, action) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec(read("d1/schema.sql"));
  sql.exec("CREATE TABLE cat_users(id TEXT PRIMARY KEY)");
  sql.exec(read("d1/migrations/011_force_removals.sql"));
  for (const name of ["035_report_moderation", "036_report_integrity", "037_report_ingestion", "038_report_queue", "041_cleanup_guards", "042_force_history"]) {
    sql.exec(read("d1/migrations/" + name + ".sql"));
  }
  // Minimal unrelated dependencies for reproducing decisions. Check deployed
  // table shapes separately with report-schema-preflight.sql.
  sql.exec("CREATE TABLE meme_curation_final(meme_id TEXT PRIMARY KEY, corpus_status TEXT)");
  for (const table of DEPENDENT_CHILD_TABLES) {
    sql.exec("CREATE TABLE IF NOT EXISTS " + table + " (meme_id TEXT)");
  }
  sql.exec(`
    INSERT INTO memes(id,title,status,corpus_status,is_active,storage_path)
    VALUES ('m1','Fixture','active','active',1,'review.png');
    INSERT INTO meme_curation_final VALUES ('m1','keep');
    INSERT INTO meme_reports(meme_id,meme_url,meme_title,author,source,reason,device_id,created_at,updated_at)
    VALUES ('m1','https://media.invalid/review.png','Fixture','fixture','test','Other','anonymous',1,1);
  `);
  const DB = {
    prepare(query) {
      const stmt = sql.prepare(query);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async first() { return stmt.get(...args) ?? null; },
        async all() { return { results: stmt.all(...args) }; },
        async run() {
          const { changes, lastInsertRowid } = stmt.run(...args);
          return { success: true, meta: { changes, last_row_id: lastInsertRowid } };
        }
      };
    },
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const results = [];
        for (const stmt of statements) results.push(await stmt.run());
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    }
  };
  const objects = new Map([["review.png", { version: "original" }]]);
  const env = {
    DB, ADMIN_API_TOKEN: "local-fixture", R2_PUBLIC_URL: "https://media.invalid",
    MEMES_BUCKET: {
      async get(key) {
        const object = objects.get(key);
        return object ? { ...object, body: object.version } : null;
      },
      async head(key) { return objects.get(key) ?? null; },
      async delete(key) { objects.delete(key); }
    }
  };
  const ctx = (path, payload) => ({
    env, request: new Request("https://desk.invalid" + path, {
      method: payload ? "PATCH" : "GET",
      headers: { Authorization: "Bearer local-fixture", "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
  });
  const review = async (expected = 200) => {
    const response = await onRequestGet(ctx("/reports?format=json&view=reports"));
    assert.equal(response.status, 200);
    const report = (await response.json()).reports[0];
    const preview = await onRequestGet(ctx("/reports?format=json&review=" + report.id));
    assert.equal(preview.status, expected);
    const review_revision = preview.headers.get("X-Report-Review");
    if (expected === 200) {
      assert.match(review_revision, /^[a-f0-9]{64}$/);
      assert.equal(await preview.text(), "original");
    } else {
      assert.equal(review_revision, null);
    }
    return { ...report, review_revision };
  };
  const remove = report => onRequestPatch(ctx("/reports", {
    id: report.id, action, meme_id: report.meme_id,
    review_revision: report.review_revision, preview_url: report.meme_url, expected_updated_at: report.updated_at, expected_hold: report.hold_id
  }));
  return { sql, objects, review, remove, ctx, env };
}

function assertUnchanged(sql) {
  assert.equal(sql.prepare("SELECT status FROM meme_reports").get().status, "pending");
  assert.equal(sql.prepare("SELECT id FROM memes WHERE id='m1'").get().id, "m1");
  for (const table of ["moderation_jobs", "content_blacklist", "meme_purge_log", "moderation_actions"]) {
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM " + table).get().n, 0, table);
  }
}

for (const action of ["archive_meme", "blacklist_meme"]) {
  test(action + " — control: a normal report removal retains evidence and acknowledges storage", async t => {
    const { review, remove, sql, objects } = fixture(t, action);
    const result = await remove(await review());
    assert.equal(result.status, 200);
    assert.equal(sql.prepare("SELECT status FROM meme_reports").get().status, "resolved");
    assert.equal(sql.prepare("SELECT r2_deleted FROM meme_purge_log").get().r2_deleted, 1);
    assert.equal(objects.size, 0);
  });

  test(action + " — report removal must never erase a prior judge force-removal record", async t => {
    const { review, remove, sql, objects } = fixture(t, action);
    const reviewed = await review();
    sql.exec(`
      INSERT INTO cat_users VALUES ('judge-fixture');
      INSERT INTO meme_force_removals(meme_id, removed_by, reason)
      VALUES ('m1', 'judge-fixture', 'prior decision');
    `);
    const result = await remove(reviewed);
    assert.equal(result.status, 409);
    assertUnchanged(sql);
    assert.equal(objects.get("review.png")?.version, "original");
    const prior = sql.prepare("SELECT removed_by,reason FROM meme_force_removals WHERE meme_id='m1'").get();
    assert.equal(prior?.removed_by, "judge-fixture", "Original judge attribution was lost");
    assert.equal(prior.reason, "prior decision");
  });

  test(action + " — replacing an object after review must preserve the replacement", async t => {
    const { review, remove, objects, sql } = fixture(t, action);
    const reviewed = await review();
    objects.set("review.png", { version: "replacement" });
    const response = await remove(reviewed);
    assert.equal(objects.get("review.png")?.version, "replacement", "Deleted unreviewed bytes");
    assert.equal(response.status, 409);
    assertUnchanged(sql);
  });

  test(action + " — report preview must agree with the public catalog or fail closed", async t => {
    const { sql, review, ctx, remove, objects } = fixture(t, action);
    sql.exec("UPDATE memes SET image_url='https://cdn.invalid/different.png' WHERE id='m1'");
    const response = await catalog(ctx("/api/catalog?fresh=1"));
    assert.equal(response.status, 200);
    const publicItem = (await response.json()).memes.find(item => item.id === "m1");
    const target = await review(409);
    assert.ok(publicItem);
    assert.equal(target.meme_url, publicItem.image_url);
    const decision = await remove(target);
    assert.equal(decision.status, 409,
      "Accepted ambiguous target: public " + publicItem.image_url + ", desk " + target.meme_url);
    assert.equal(objects.get("review.png")?.version, "original");
    assertUnchanged(sql);
  });

  for (const configured of [true, false]) {
    test(action + " — retain URL-only shared media with public base " + (configured ? "set" : "unset"), async t => {
      const { sql, review, remove, objects, env } = fixture(t, action);
      sql.exec(`
        UPDATE memes SET image_url='https://media.invalid/review.png' WHERE id='m1';
        INSERT INTO memes(id,title,status,corpus_status,is_active,image_url)
        VALUES ('m2','Shared','active','active',1,'https://media.invalid/review.png');
      `);
      const reviewed = await review();
      if (!configured) {
        delete env.R2_PUBLIC_URL;
        await review(409);
      }
      const response = await remove(reviewed);
      assert.equal(objects.get("review.png")?.version, "original", "Removed media still referenced by m2");
      assert.equal(response.status, configured ? 202 : 409);
      if (!configured) assertUnchanged(sql);
      assert.equal(sql.prepare("SELECT image_url FROM memes WHERE id='m2'").get().image_url,
        "https://media.invalid/review.png");
    });
  }
}
