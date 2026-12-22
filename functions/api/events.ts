// Older clients retry failed uploads. Acknowledge the request without
// reading, validating, logging, queuing or persisting the payload.
export const onRequestPost = () => Response.json(
  { disabled: true, received: 0, inserted: 0, rejected: 0 },
  { headers: { "Cache-Control": "no-store" } }
);
