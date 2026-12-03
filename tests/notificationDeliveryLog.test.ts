import { afterEach, describe, expect, it, vi } from "vitest";
import notificationScheduler from "../workers/notificationScheduler";
import { onRequestGet as getSchedules } from "../functions/api/admin/notifications/schedules";

vi.mock("../functions/_shared/fcmAuth", () => ({
  getFcmAuth: async () => ({ accessToken: "test-access-token", projectId: "test-project" }),
}));

vi.mock("../functions/api/notifications/_fcm", () => ({
  sendFcmMessage: async () => ({ success: true }),
}));

type BoundQuery = { sql: string; values: unknown[] };

afterEach(() => {
  vi.useRealTimers();
});

describe("notification delivery log snapshots", () => {
  it("persists the exact selected content with the delivery run", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T08:30:30.000Z"));
    const writes: BoundQuery[] = [];
    const schedule = {
      id: "schedule-1",
      message_id: "message-1",
      time_local: "08:30",
      timezone: "UTC",
      days_of_week: "4",
      target: "all",
      topic: null,
      content_file_id: "file-1",
      content_file_path: "notifications/library.json",
      title: "Fallback title",
      body: "Fallback body",
      screen: "drop",
    };
    const DB = {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            return {
              first: async <T>() => {
                if (sql.includes("notification_content_rotation_state")) return null as T | null;
                if (sql.includes("COUNT(1) AS totalSelections")) return { totalSelections: 0 } as T;
                return null as T | null;
              },
              run: async () => {
                writes.push({ sql, values });
                return { meta: { changes: 1 } };
              },
              all: async <T>() => ({ results: [] as T[] }),
            };
          },
          all: async <T>() => {
            if (sql.includes("FROM notification_schedules")) return { results: [schedule] as T[] };
            if (sql.includes("FROM notification_tokens")) return { results: [{ token: "test-token" }] as T[] };
            return { results: [] as T[] };
          },
        };
      },
    };
    const bucket = {
      get: async () => ({
        text: async () => JSON.stringify([{ title: "Snapshot title", body: "Snapshot body" }]),
      }),
    };
    const env = {
      DB,
      MEMES_BUCKET: bucket,
      NOTIFICATION_WORKER_TOKEN: "worker-token",
    } as unknown as Parameters<NonNullable<typeof notificationScheduler.fetch>>[1];
    const request = new Request("https://worker.test/run", {
      method: "POST",
      headers: { "X-Notification-Worker-Token": "worker-token" },
    });

    await notificationScheduler.fetch?.(request, env);

    const deliveryUpdate = writes.find((write) =>
      write.sql.includes("UPDATE notification_delivery_runs") && write.sql.includes("selected_title = ?")
    );
    const rotationInsert = writes.find((write) =>
      write.sql.includes("INSERT INTO notification_content_rotation_state")
    );
    const completedUpdate = writes.find((write) =>
      write.sql.includes("SET status = ?, total_attempted = ?, total_sent = ?")
    );
    expect(deliveryUpdate).toBeDefined();
    expect(deliveryUpdate?.sql).toContain("selected_body = ?");
    expect(deliveryUpdate?.values).toContain("Snapshot title");
    expect(deliveryUpdate?.values).toContain("Snapshot body");
    expect(rotationInsert?.values[0]).toBe("schedule-1");
    expect(rotationInsert?.values[1]).toBe("file-1");
    expect(rotationInsert?.values[3]).toBe(1);
    expect(completedUpdate?.values).toContain("Snapshot title");
    expect(completedUpdate?.values).toContain("Snapshot body");
  });

  it("returns saved content and detailed status fields from the authenticated log API", async () => {
    const deliveryRun = {
      id: "run-1",
      schedule_id: "schedule-1",
      occurrence_key: "2026-12-03T08:30",
      status: "partial",
      total_attempted: 4,
      total_sent: 3,
      stale_pruned: 1,
      error: "One device rejected the notification",
      started_at: "2026-12-03 08:30:00",
      completed_at: "2026-12-03 08:30:04",
      selected_title: "Snapshot title",
      selected_body: "Snapshot body",
      selected_entry_index: 2,
      selected_entry_cycle: 1,
      selected_entry_position: 3,
      total_content_entries: 50,
      selection_order: 3,
      is_repeat: 0,
      repeat_gap_occurrences: null,
    };
    const queries: string[] = [];
    const DB = {
      prepare(sql: string) {
        queries.push(sql);
        return {
          all: async <T>() => ({
            results: sql.includes("FROM notification_delivery_runs")
              ? [deliveryRun] as T[]
              : [],
          }),
        };
      },
    };
    const env = { DB, ADMIN_API_TOKEN: "admin-token" } as unknown as Parameters<typeof getSchedules>[0]["env"];
    const request = new Request("https://example.test/api/admin/notifications/schedules", {
      headers: {
        Authorization: "Bearer admin-token",
        "X-Admin-Token": "admin-token",
      },
    });

    const response = await getSchedules({
      request,
      env,
      params: {},
      data: {},
      waitUntil: () => undefined,
      next: async () => new Response(),
    });
    const payload = await response.json() as { runs: Array<Record<string, unknown>> };

    expect(response.status).toBe(200);
    expect(queries.join("\n")).toContain("selected_title, selected_body");
    expect(payload.runs[0]).toMatchObject({
      status: "partial",
      total_attempted: 4,
      total_sent: 3,
      stale_pruned: 1,
      selected_title: "Snapshot title",
      selected_body: "Snapshot body",
    });
  });
});
