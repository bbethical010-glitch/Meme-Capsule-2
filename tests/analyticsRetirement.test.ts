import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { onRequestPost as legacy } from "../functions/api/events";
import { onRequestPost as android } from "../functions/api/analytics/events";
import { onRequest as dashboard } from "../functions/api/analytics/[[path]]";
import { onRequest as admin } from "../functions/api/admin/analytics/[[path]]";
import { onRequestGet, onRequestPost } from "../functions/api/analytics/deletion";
import worker from "../workers/retiredAnalytics";

describe("deployed analytics retirement", () => {
  it.each([
    ["/api/events", legacy, { inserted: 0 }],
    ["/api/analytics/events", android, { accepted: 0 }],
  ] as const)("acknowledges repeated POSTs to %s without reading the body or accessing any bindings", async (path, handler, counts) => {
    const env = new Proxy({}, { get() { throw Error("Unexpected binding access"); } });
    for (const body of ['{"events":[{"event_id":"private"}]}', "malformed", "x".repeat(100_000)]) {
      const request = new Request("https://example.test" + path, { method: "POST", body });
      const response = Reflect.apply(handler, null, [{ env, request }]);
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toMatchObject({ ...counts, disabled: true });
      expect(request.bodyUsed).toBe(false);
    }
  });

  it("retires dashboard, rebuild, reset and calculation without any service bindings", () => {
    expect(dashboard().status).toBe(410);
    expect(admin().status).toBe(410);
    expect(worker.fetch().status).toBe(410);
    expect(worker).not.toHaveProperty("scheduled");
    const config = readFileSync("workers/wrangler.analytics.toml", "utf8");
    expect(config).toContain('main = "retiredAnalytics.ts"');
    expect(config).toMatch(/^crons = \[\]$/m);
    expect(config).not.toMatch(/d1_databases|kv_namespaces|r2_buckets/);
  });

  it("still protects both privacy deletion and deletion history with superadmin authorization", async () => {
    for (const handler of [onRequestGet, onRequestPost]) {
      const request = new Request("https://example.test/api/analytics/deletion");
      expect((await handler({ request, env: {} } as never)).status).toBe(401);
      const DB = { prepare: () => ({ bind: () => ({ first: async () => ({ role: "judge" }) }) }) };
      request.headers.set("Authorization", "Bearer judge");
      expect((await handler({ request, env: { DB } } as never)).status).toBe(403);
    }
  });
});
