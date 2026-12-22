// Deploy to the existing Worker name at cutover to retire the manual trigger
// and remove its cron schedule without touching the other Workers.
export default {
  fetch: () => Response.json({ error: "Analytics disabled" }, { status: 410 }),
};
