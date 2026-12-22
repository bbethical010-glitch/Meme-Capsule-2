// Terminal response for existing APK queues. No token or payload is read.
export const onRequestPost = () => Response.json(
  { success: true, disabled: true, accepted: 0, rejected: 0, message: "Analytics disabled" },
  { headers: { "Cache-Control": "no-store" } }
);
