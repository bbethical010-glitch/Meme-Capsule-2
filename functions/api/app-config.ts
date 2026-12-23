import type { PagesFunction } from "../_shared/pages";
import { type Env } from "../_shared/d1r2";
import { getPublicAppConfig } from "../_shared/appConfig";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const RESPONSE_HEADERS: Record<string, string> = {
  ...CORS_HEADERS,
  "Content-Type": "application/json",
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export const onRequestOptions: PagesFunction<Env> = async () => {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
};

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const payload = await getPublicAppConfig(env);
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: RESPONSE_HEADERS,
  });
};
