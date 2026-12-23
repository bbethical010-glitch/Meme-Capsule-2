import type { PagesFunction } from "../../_shared/pages";
import { handleD1Error, json, requireAdmin, type Env } from "../../_shared/d1r2";
import {
  AppConfigValidationError,
  getAdminAppConfig,
  saveAdminAppConfig,
} from "../../_shared/appConfig";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Token",
};

export const onRequestOptions: PagesFunction<Env> = async () => {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const authError = requireAdmin(request, env);
  if (authError) return authError;

  try {
    const config = await getAdminAppConfig(env);
    return json(config, { headers: CORS_HEADERS });
  } catch (error) {
    return handleD1Error(error, "Failed to load app version config.");
  }
};

const handleUpdate: PagesFunction<Env> = async ({ request, env }) => {
  const authError = requireAdmin(request, env);
  if (authError) return authError;

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Request body must be valid JSON." }, { status: 400, headers: CORS_HEADERS });
    }

    const candidate =
      body && typeof body === "object" && "android" in body
        ? (body as { android: unknown }).android
        : body;
    const playSyncCandidate =
      body && typeof body === "object" && "playSync" in body
        ? (body as { playSync: unknown }).playSync
        : undefined;

    const saved = await saveAdminAppConfig(env, candidate, playSyncCandidate);
    return json({ success: true, ...saved }, { headers: CORS_HEADERS });
  } catch (error) {
    if (error instanceof AppConfigValidationError) {
      return json({ error: error.message }, { status: error.status, headers: CORS_HEADERS });
    }
    return handleD1Error(error, "Failed to save app version config.");
  }
};

export const onRequestPut: PagesFunction<Env> = handleUpdate;
export const onRequestPost: PagesFunction<Env> = handleUpdate;
