import { describe, expect, it } from "vitest";

import { endOfEatWeek } from "../src/tasks/tasks.service.js";

describe("endOfEatWeek", () => {
  it("ends the week at the start of Monday, East Africa Time", () => {
    // Tuesday 8 Dec 2026, 10:00 EAT -> Monday 14 Dec 2026, 00:00 EAT.
    expect(
      endOfEatWeek(new Date("2026-12-08T07:00:00.000Z")).toISOString(),
    ).toBe("2026-12-13T21:00:00.000Z");
    // Sunday 13 Dec, 23:30 EAT is still this week.
    expect(
      endOfEatWeek(new Date("2026-12-13T20:30:00.000Z")).toISOString(),
    ).toBe("2026-12-13T21:00:00.000Z");
    // Monday 14 Dec, 00:30 EAT starts the next week.
    expect(
      endOfEatWeek(new Date("2026-12-13T21:30:00.000Z")).toISOString(),
    ).toBe("2026-12-20T21:00:00.000Z");
  });
});
