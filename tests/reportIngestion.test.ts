import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMemoryRateLimitsForTest } from "../functions/_shared/rateLimitMemory";
import { onRequestOptions, onRequestPost } from "../functions/api/report";

const migration = readFileSync("d1/migrations/037_report_ingestion.sql", "utf8");
const endpoint = "https://example.test/api/report";
const now = 1_800_000_000_000;
const hour = 3600_000;
const payload = {
  meme_id: "m-1",
  meme_url: "https://cdn.example.test/one.png",
  author: "Test author",
  reason: "NSFW",
  device_id: "a".repeat(64)
};
let sqlite: DatabaseSync;
const plans: string[] = [];
const prepare = vi.fn((sql: string) => ({
  bind: (...values: (string | number | null)[]) => ({
    async first() {
      const plan = sqlite.prepare("EXPLAIN QUERY PLAN " + sql).all(...values);
      plans.push(...plan.map((row) => String(row.detail)));
      return sqlite.prepare(sql).get(...values) ?? null;
    }
  })
}));
const env = { DB: { prepare } as unknown as D1Database };
const context = (request: Request) => ({
  request,
  env,
  params: {},
  data: {},
  next: async () => new Response(),
  waitUntil: () => {}
});
const raw = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  onRequestPost(
    context(
      new Request(endpoint, {
        method: "POST",
        body,
        headers: { "Content-Type": "application/json; charset=UTF-8", ...headers },
        duplex: "half"
      } as RequestInit)
    )
  );
const send = (changes: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  raw(JSON.stringify({ ...payload, ...changes }), headers);
const all = () => sqlite.prepare("SELECT * FROM meme_reports ORDER BY id").all();

beforeEach(() => {
  resetMemoryRateLimitsForTest();
  prepare.mockClear();
  plans.length = 0;
  vi.spyOn(Date, "now").mockReturnValue(now);
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("d1/schema.sql", "utf8"));
  sqlite.exec(readFileSync("d1/migrations/035_report_moderation.sql", "utf8"));
  sqlite.exec(migration);
});
afterEach(() => {
  sqlite.close();
  vi.restoreAllMocks();
  resetMemoryRateLimitsForTest();
});

describe("public report contract", () => {
  it("retains preflight support without accessing D1", async () => {
    const response = await onRequestOptions(context(new Request(endpoint, { method: "OPTIONS" })));
    expect(response.ok).toBe(true);
    expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(response.headers.get("Access-Control-Expose-Headers")).toContain("Retry-After");
    expect(prepare).not.toHaveBeenCalled();
  });

  it("stores normalized fields, a pending status and server time only", async () => {
    const response = await send({
      status: "dismissed",
      moderator_notes: "spoof",
      author: "  O'Brien ",
      reason: " nsFw ",
      source: "  ",
      details: "  line one\nline two  ",
      device_id: "A".repeat(64),
      timestamp: now + 365 * 24 * hour,
      updated_at: 1
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, report_id: 1, duplicate: false });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(all()[0]).toMatchObject({
      ...payload,
      author: "O'Brien",
      source: "Meme Capsule",
      meme_title: "UNTITLED",
      details: "line one\nline two",
      status: "pending",
      moderator_notes: null,
      created_at: now,
      updated_at: now
    });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(plans.filter((p) => p.includes("idx_reports_device_created"))).toHaveLength(2);
    expect(plans.some((p) => p.includes("SCAN meme_reports"))).toBe(false);
    sqlite.exec(migration);
    expect(all()).toHaveLength(1);
  });

  it.each([
    ["Hate Speech", "Hate Speech"],
    ["HATE SPEECH / HARASSMENT", "Hate Speech / Harassment"],
    ["VIOLENT OR DANGEROUS CONTENT", "Violent or Dangerous Content"],
    ["harassment", "Harassment"],
    ["Copyright", "Copyright"],
    ["COPYRIGHT INFRINGEMENT", "Copyright"],
    ["INAPPROPRIATE / NSFW CONTENT", "NSFW"],
    ["OFFENSIVE AUTHOR / USERNAME", "Offensive Author / Username"],
    ["OTHER VIOLATION", "Other"]
  ])("accepts %s", async (reason, expected) => {
    expect((await send({ reason, timestamp: 0 })).status).toBe(200);
    expect(all()[0]).toMatchObject({ reason: expected, created_at: now });
  });

  it("hashes legacy UUIDs before binding and shares the same duplicate window with upgraded clients", async () => {
    const uuid = "12345678-aaaa-4aaa-baaa-123456789abc";
    const hash = createHash("sha256").update(uuid).digest("hex");
    await send({ device_id: uuid });
    expect(all()[0].device_id).toBe(hash);
    expect(JSON.stringify(all())).not.toContain(uuid);
    expect(await (await send({ device_id: hash })).json()).toMatchObject({ duplicate: true, report_id: 1 });
  });

  it.each(["", "{", "null", "[]", "42", '"string"'])("rejects invalid body %j before D1", async (body) => {
    expect((await raw(body)).status).toBe(400);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("rejects wrong media types, malformed lengths, missing bodies and invalid UTF-8", async () => {
    expect((await raw("{}", { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await raw("{}", { "Content-Length": "1e4" })).status).toBe(400);
    expect((await raw(null)).status).toBe(400);
    expect((await raw(new Uint8Array([0xff]))).status).toBe(400);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("caps both declared bytes and streamed UTF-8, even with understated Content-Length", async () => {
    expect((await raw("{}", { "Content-Length": "8193" })).status).toBe(413);
    const cancel = vi.fn();
    const stream = new ReadableStream({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode("😂".repeat(1025)));
      },
      cancel
    });
    expect((await raw(stream, { "Content-Length": "2" })).status).toBe(413);
    expect(cancel).toHaveBeenCalledOnce();
    expect(prepare).not.toHaveBeenCalled();
    const exact = JSON.stringify(payload).padEnd(8192);
    expect((await raw(exact + " ")).status).toBe(413);
    expect((await raw(exact)).status).toBe(200);
  });

  it.each([
    ["device_id", "raw identifier"],
    ["device_id", "g".repeat(64)],
    ["device_id", null],
    ["device_id", ["a".repeat(64)]],
    ["reason", "unknown"],
    ["reason", true],
    ["reason", "   "],
    ["author", " \n "],
    ["author", "a".repeat(101)],
    ["meme_title", {}],
    ["meme_title", "m".repeat(151)],
    ["source", false],
    ["source", "a".repeat(51)],
    ["meme_id", 1],
    ["meme_id", "a".repeat(129)],
    ["meme_id", "one\nanother"],
    ["details", ["text"]],
    ["details", "a".repeat(301)],
    ["details", "a\0b"],
    ["timestamp", "1234"],
    ["timestamp", -1],
    ["timestamp", 2.3],
    ["meme_url", "data:text/plain,hello"],
    ["meme_url", "javascript:alert(1)"],
    ["meme_url", "/one.png"],
    ["meme_url", "https://user:pass@cdn.example.test/path"],
    ["meme_url", "https://"],
    ["meme_url", null],
    ["meme_url", "https://example.test/" + "a".repeat(500)]
  ])("rejects invalid %s (%j) without touching D1", async (name, value) => {
    const response = await send({ [String(name)]: value });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ field: name });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(prepare).not.toHaveBeenCalled();
  });

  it("accepts exact field lengths and treats SQL-looking text as data", async () => {
    const author = "it's a test --";
    const response = await send({
      meme_id: "i".repeat(128),
      meme_title: "t".repeat(150),
      source: "s".repeat(50),
      author: author.padEnd(100, "a"),
      details: "d".repeat(300),
      meme_url: payload.meme_url.padEnd(500, "a")
    });
    expect(response.status).toBe(200);
    expect(all()[0].author).toBe(author.padEnd(100, "a"));
  });

  it("returns a correlation ID without leaking database errors or personal fields", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    prepare.mockImplementationOnce(() => {
      throw new Error("D1_ERROR secret table name");
    });
    const response = await send({ details: "private evidence" });
    expect(response.status).toBe(500);
    const data = await response.json<{ request_id: string }>();
    expect(data).toEqual({ error: expect.any(String), request_id: expect.any(String) });
    expect(log).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ requestId: data.request_id }));
    expect(JSON.stringify([data, log.mock.calls])).not.toMatch(/secret table|private evidence|D1_ERROR|aaaaaaa/);
    expect(all()).toHaveLength(0);
  });
});

describe("report retries and quotas", () => {
  it("returns the original ID without reopening, updating or overwriting evidence", async () => {
    await send({ details: "first" });
    sqlite.exec("UPDATE meme_reports SET status='resolved', updated_at=updated_at+500");
    const first = all();
    vi.mocked(Date.now).mockReturnValue(now + 24 * hour - 1);
    const res = await send({
      reason: "INAPPROPRIATE / NSFW CONTENT",
      meme_url: "https://other.test/two",
      details: "changed"
    });
    expect(await res.json()).toEqual({ success: true, report_id: 1, duplicate: true });
    expect(all()).toEqual(first);
    vi.mocked(Date.now).mockReturnValue(now + 24 * hour);
    expect(await (await send()).json()).toMatchObject({ duplicate: false, report_id: 2 });
  });

  it("recognizes pre-upgrade labels but ignores historical reports with a forged future timestamp", async () => {
    await send();
    sqlite.exec("UPDATE meme_reports SET reason='INAPPROPRIATE / NSFW CONTENT'");
    expect(await (await send()).json()).toMatchObject({ report_id: 1, duplicate: true });
    sqlite.exec("UPDATE meme_reports SET created_at=updated_at+3600000");
    expect(await (await send()).json()).toMatchObject({ report_id: 2, duplicate: false });
  });

  it("separates devices, reasons, targets and independent URL-only reports", async () => {
    await send();
    await send({ device_id: "b".repeat(64) });
    await send({ reason: "Harassment" });
    await send({ meme_id: "m-2" });
    await send({ meme_id: null });
    const retry = await send({ meme_id: undefined, meme_url: "https://CDN.example.test:443/one.png#top" });
    expect(await retry.json()).toMatchObject({ duplicate: true, report_id: 5 });
    await send({ meme_id: null, meme_url: "https://cdn.example.test/two.png" });
    expect(all()).toHaveLength(6);
  });

  it("coalesces concurrent submissions into one row", async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, async () => (await send()).json<{ duplicate: boolean; report_id: number }>())
    );
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(new Set(results.map((r) => r.report_id))).toEqual(new Set([1]));
    expect(all()).toHaveLength(1);
  });

  it("enforces the rolling D1 limit across isolate resets and allows idempotent retries at capacity", async () => {
    await send();
    vi.mocked(Date.now).mockReturnValue(now + 600);
    const race = await Promise.all(Array.from({ length: 12 }, (_, i) => send({ meme_id: "unique-" + i })));
    expect(race.filter((r) => r.status === 200)).toHaveLength(9);
    expect(race.filter((r) => r.status === 429)).toHaveLength(3);
    resetMemoryRateLimitsForTest();
    const blocked = await send({ meme_id: "overflow", timestamp: 0 });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBe("3600");
    expect(await (await send()).json()).toMatchObject({ duplicate: true, report_id: 1 });
    expect(all()).toHaveLength(10);
    vi.mocked(Date.now).mockReturnValue(now + hour);
    expect((await send({ meme_id: "overflow" })).status).toBe(200);
    expect((await send({ meme_id: "overflow2" })).headers.get("Retry-After")).toBe("1");
    expect(all()).toHaveLength(11);
  });

  it("bounds attempts by device even when all are retries", async () => {
    for (let i = 0; i < 30; i++) expect((await send()).status).toBe(200);
    prepare.mockClear();
    expect((await send()).status).toBe(429);
    expect(prepare).not.toHaveBeenCalled();
    expect((await send({ device_id: "b".repeat(64) })).status).toBe(200);
    vi.mocked(Date.now).mockReturnValue(now + 60_000);
    expect((await send()).status).toBe(200);
  });

  it("limits bursts before parsing using only the edge IP and resets after a minute", async () => {
    const headers = { "CF-Connecting-IP": "192.0.2.1" };
    for (let i = 0; i < 60; i++) expect((await raw("{", headers)).status).toBe(400);
    const blocked = await send({}, { ...headers, "X-Forwarded-For": "192.0.2.2" });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBe("60");
    expect(prepare).not.toHaveBeenCalled();
    expect((await send({}, { "CF-Connecting-IP": "192.0.2.2" })).status).toBe(200);
    vi.mocked(Date.now).mockReturnValue(now + 60_000);
    expect((await send({}, headers)).status).toBe(200);
    expect(JSON.stringify(all())).not.toContain("192.0.2.");
  });
});

it("reports intake outcomes without copying request data into logs", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  await send({ details: "sensitive" });
  await send();
  await send({ reason: "unknown" });
  expect(log.mock.calls).toEqual([
    [{ event: "report_ingestion", outcome: "accepted", status: 200 }],
    [{ event: "report_ingestion", outcome: "duplicate", status: 200 }],
    [{ event: "report_ingestion", outcome: "rejected", status: 400 }]
  ]);
});
