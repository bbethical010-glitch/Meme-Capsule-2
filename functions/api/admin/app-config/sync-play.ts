import type { PagesFunction } from "../../../_shared/pages";
import { handleD1Error, json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { syncPlayConsoleRelease } from "../../../_shared/appConfig";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Token",
};

export const onRequestOptions: PagesFunction<Env> = async () => {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const authError = requireAdmin(request, env);
  if (authError) return authError;

  try {
    let body: { dryRun?: boolean; force?: boolean } = {};
    const rawText = await request.text();
    if (rawText.trim()) {
      try {
        body = JSON.parse(rawText) as { dryRun?: boolean; force?: boolean };
      } catch {
        return json({ error: "Request body must be valid JSON." }, { status: 400, headers: CORS_HEADERS });
      }
    }

    const result = await syncPlayConsoleRelease(env, {
      dryRun: Boolean(body.dryRun),
      force: Boolean(body.force),
    });

    return json(result, { headers: CORS_HEADERS });
  } catch (error) {
    return handleD1Error(error, "Play Console sync failed.");
  }
};
