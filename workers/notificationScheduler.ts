import type { Env } from "../functions/_shared/d1r2";
import { runNotifications } from "../functions/_shared/notificationDispatch";

export default {
  async scheduled(_controller: ScheduledController, env: Env) {
    await runNotifications(env);
  },
  async fetch(request: Request, env: Env) {
    if (request.method !== "POST" || !env.NOTIFICATION_WORKER_TOKEN ||
      request.headers.get("X-Notification-Worker-Token") !== env.NOTIFICATION_WORKER_TOKEN) {
      return new Response("Unauthorized",{status:401});
    }
    await runNotifications(env);
    return Response.json({success:true});
  }
};
