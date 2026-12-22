// Run against a local Wrangler Pages Functions build after npm run build.
// node scripts/verify-analytics-retirement.mjs /path/to/pages.js
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const bundle = readFileSync(process.argv[2], "utf8");
// Wrangler may wrap the generated module in multipart metadata.
const source = bundle.startsWith("--")
  ? bundle.split(bundle.split(/\r?\n/)[0]).find(part => /Content-Type: application\/javascript\+module/i.test(part))?.split(/\r?\n\r?\n/).slice(1).join("\n\n")
  : bundle;
assert(source, "Pages module missing");
assert.doesNotMatch(source, /INSERT\s+(OR IGNORE\s+)?INTO\s+(android_analytics_events|meme_events|android_live_minute|meme_analytics)\b/i);
assert.doesNotMatch(source, /ANALYTICS_APP_TOKEN|android_live_hourly|archive\/analytics/);

const { default: pages } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const dependencies = [];
const env = new Proxy({}, { get(_, name) { dependencies.push(name); throw Error("Unexpected binding " + String(name)); } });
const ctx = { waitUntil() { throw Error("Unexpected background work"); } };
async function request(path, method, status) {
  const res = await pages.fetch(new Request("https://example.test" + path, {
    method, ...(method === "POST" ? { body: '{"events":[{"event_id":"private"}]}' } : {}),
  }), env, ctx);
  assert.equal(res.status, status, method + " " + path);
  return res.json();
}
for (const path of ["/api/events", "/api/analytics/events"]) {
  for (let i = 0; i < 100; i++) {
    const result = await request(path, "POST", 200);
    assert.equal(result.disabled, true);
    assert.equal(result.accepted ?? result.inserted, 0);
  }
}
for (const suffix of ["overview","trends","retention","funnel","content","audience","ai-insights","live/summary","live/feed?cursor=3","live/health","live/insights"]) {
  await request("/api/analytics/" + suffix, "GET", 410);
}
for (const suffix of ["overview","rankings","trends","insights","meme/abc"]) {
  await request("/api/admin/analytics/" + suffix, "GET", 410);
}
for (const path of ["/api/analytics/live/rebuild","/api/admin/analytics/reset","/api/admin/analytics/recalculate"]) {
  await request(path, "POST", 410);
}
for (const method of ["POST", "GET"]) await request("/api/analytics/deletion", method, 401);
for (const path of ["overview", "memes", "confirm"]) {
  await request("/api/cat/analytics/" + path, path === "confirm" ? "POST" : "GET", 401);
}
assert.deepEqual(dependencies, []);
const files = readdirSync("dist/assets").filter(name => name.endsWith(".js"));
assert(files.length);
for (const name of files) {
  const js = readFileSync("dist/assets/" + name, "utf8");
  assert.doesNotMatch(js, /\/api\/(admin\/)?analytics\/|\/api\/events\b|\/curate\/analytics|analytics_auto_refresh|LIVE ANDROID FEED|AI ANALYTICS|MASTER ANALYTICS/);
}
console.log("Passed compiled routes, 200 ignored uploads, 19 retired endpoints, privacy and category authorization, and UI bundle checks.");
