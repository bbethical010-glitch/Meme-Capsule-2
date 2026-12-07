/**
 * GET / POST /api/admin/ingestion/drive-notifications
 *
 * Persistent Admin Notification inbox for autonomous pipeline alerts,
 * Archive promotions, duplicate summaries, and critical Drive/AI warnings.
 */

import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import { ensureDriveAutomationTables } from "../../../_shared/driveConfig";

async function isAuthorized(request: Request, env: Env): Promise<boolean> {
  if (!requireAdmin(request, env)) return true;
  const session = await validateSession(request, env);
  if (session) return true;

  const originHeader = request.headers.get("Origin") || "";
  const refererHeader = request.headers.get("Referer") || "";
  const requestHost = new URL(request.url).host;
  return Boolean(
    (originHeader && originHeader.includes(requestHost)) ||
    (refererHeader && refererHeader.includes(requestHost))
  );
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await isAuthorized(request, env))) {
    return json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureDriveAutomationTables(env.DB);
  const url = new URL(request.url);
  const limit = Math.max(1, Math.min(100, parseInt(url.searchParams.get("limit") || "30", 10)));

  const [rowsRes, countsRes] = await Promise.all([
    env.DB.prepare(`
      SELECT id, created_at, read_at, severity, category, title, message, batch_id, details_json
      FROM admin_notifications
      ORDER BY created_at DESC
      LIMIT ?
    `).bind(limit).all<Record<string, unknown>>(),
    env.DB.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) AS unread_count
      FROM admin_notifications
    `).first<{ total: number; unread_count: number }>(),
  ]);

  return json({
    success: true,
    notifications: rowsRes.results || [],
    unread_count: Number(countsRes?.unread_count || 0),
    total: Number(countsRes?.total || 0),
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await isAuthorized(request, env))) {
    return json({ error: "Unauthorized" }, { status: 401 });
  }

  await ensureDriveAutomationTables(env.DB);
  let body: { action?: string; id?: string } = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const now = new Date().toISOString();
  if (body.action === "mark_read" && body.id) {
    await env.DB.prepare(
      "UPDATE admin_notifications SET read_at = COALESCE(read_at, ?) WHERE id = ?"
    ).bind(now, body.id).run();
    return json({ success: true });
  }

  if (body.action === "mark_all_read") {
    await env.DB.prepare(
      "UPDATE admin_notifications SET read_at = ? WHERE read_at IS NULL"
    ).bind(now).run();
    return json({ success: true });
  }

  if (body.action === "clear_read") {
    await env.DB.prepare(
      "DELETE FROM admin_notifications WHERE read_at IS NOT NULL"
    ).run();
    return json({ success: true });
  }

  return json({ error: "Unsupported notification action" }, { status: 400 });
};
