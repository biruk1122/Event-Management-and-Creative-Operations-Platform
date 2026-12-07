import { beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/browser", () => ({ browserApi: { POST: post } }));
vi.mock("@/lib/api/csrf", () => ({ readCsrfToken: () => "token" }));

import { addSchedule } from "./talent-gateway";

describe("talent schedule times", () => {
  beforeEach(() => {
    post.mockReset().mockResolvedValue({
      data: { id: "talent-1" },
      response: { ok: true, status: 201 },
    });
  });

  it("saves a time typed in Ethiopian time (UTC+3) as the matching UTC instant", async () => {
    await addSchedule("talent-1", {
      title: "Sound check",
      startAt: "2026-06-01T10:00",
      endAt: "2026-06-01T11:30",
    });
    expect(post).toHaveBeenCalledWith(
      "/api/v1/talents/{id}/schedules",
      expect.objectContaining({
        body: {
          title: "Sound check",
          startAt: "2026-06-01T07:00:00.000Z",
          endAt: "2026-06-01T08:30:00.000Z",
        },
      }),
    );
  });

  it("moves an early-morning Ethiopian time to the previous UTC day", async () => {
    await addSchedule("talent-1", {
      title: "Load in",
      startAt: "2026-06-01T01:00",
      endAt: "2026-06-01T02:00",
    });
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      body: {
        startAt: "2026-05-31T22:00:00.000Z",
        endAt: "2026-05-31T23:00:00.000Z",
      },
    });
  });
});
