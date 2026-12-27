/**
 * POST /api/admin/send-push
 * Retired in favor of the Notification Control Room (/api/admin/notifications/control)
 * so all pushes enforce emergency stop, quiet hours, and the 2/day routine broadcast cap.
 */
import type { PagesFunction } from "../../_shared/pages";
import { json, requireAdmin, type Env } from "../../_shared/d1r2";

export const onRequestPost: PagesFunction<Env> = ({ request, env }) =>
  requireAdmin(request, env) ||
  json(
    {
      success: false,
      error: "Legacy push endpoint retired. Use the Notification Control Room confirmation flow.",
    },
    { status: 410 }
  );
