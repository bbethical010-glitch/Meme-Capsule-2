import type { PagesFunction } from "../_shared/pages";
import { json, type Env } from "../_shared/d1r2";

/**
 * GET /api/health
 * Lightweight uptime & binding readiness check for external monitors and smoke tests.
 */
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const startedAt = Date.now();
  let dbOk = false;
  let dbError: string | null = null;

  try {
    const row = await env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    dbOk = Number(row?.ok) === 1;
  } catch (err) {
    dbOk = false;
    dbError = err instanceof Error ? err.message : "Database check failed";
  }

  const latencyMs = Math.max(0, Date.now() - startedAt);
  const status = dbOk ? 200 : 503;

  return json(
    {
      ok: dbOk,
      status: dbOk ? "healthy" : "degraded",
      timestamp: new Date().toISOString(),
      latency_ms: latencyMs,
      bindings: {
        db: dbOk,
        r2: Boolean(env.MEMES_BUCKET),
        kv: Boolean(env.ANALYTICS_KV),
      },
      ...(dbError ? { error: dbError } : {}),
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
};
