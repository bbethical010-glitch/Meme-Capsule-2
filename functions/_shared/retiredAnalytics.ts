// Keep retired API URLs from falling through to the Pages SPA.
export const retiredAnalytics = () => Response.json(
  { error: "Analytics disabled" },
  { status: 410, headers: { "Cache-Control": "no-store" } }
);
