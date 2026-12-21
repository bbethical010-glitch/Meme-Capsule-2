import type { PagesFunction } from "../_shared/pages";
import { consumeMemoryRateLimit } from "../_shared/rateLimitMemory";
import { parseReport, recordReport, ReportInputError } from "../_shared/reportIngestion";

export interface Env {
  DB: D1Database;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Expose-Headers": "Retry-After",
  "Cache-Control": "no-store"
};

const respond = (body: object, status = 200, headers: Record<string, string> = {}) => {
  const outcome = status === 429 ? "limited" : status >= 500 ? "failed" : status >= 400 ? "rejected" :
    "duplicate" in body && body.duplicate === true ? "duplicate" : "accepted";
  // Only fixed outcome labels and status codes cross the logging boundary.
  console.info({ event: "report_ingestion", outcome, status });
  return Response.json(body, { status, headers: { ...corsHeaders, ...headers } });
};
const rateLimited = (seconds: number) =>
  respond({ error: "Too many reports. Try again later." }, 429, { "Retry-After": String(seconds) });

export const onRequestOptions: PagesFunction = async () => new Response(null, { headers: corsHeaders });

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    // Bound bursts before parsing. Use only Cloudflare's address header, never
    // group clients with no edge address under a shared "unknown" key.
    const ip = request.headers.get("CF-Connecting-IP");
    if (ip) {
      const burst = consumeMemoryRateLimit("report:ip:" + ip, 60, 60);
      if (!burst.allowed) return rateLimited(burst.retryAfterSeconds);
    }

    const report = await parseReport(request);
    const attempts = consumeMemoryRateLimit("report:device:" + report.deviceId, 30, 60);
    if (!attempts.allowed) return rateLimited(attempts.retryAfterSeconds);
    const result = await recordReport(env.DB, report, Date.now());
    if (result.retryAfter !== undefined) return rateLimited(result.retryAfter);
    return respond({ success: true, report_id: result.reportId, duplicate: result.duplicate });
  } catch (error) {
    if (error instanceof ReportInputError) return respond({ error: error.message, field: error.field }, error.status);
    const requestId = crypto.randomUUID();
    console.error("Report submission failed", { requestId });
    return respond({ error: "Unable to submit report. Try again later.", request_id: requestId }, 500);
  }
};
