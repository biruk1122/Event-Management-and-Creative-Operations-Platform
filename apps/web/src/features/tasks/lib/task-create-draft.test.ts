import { afterEach, describe, expect, it } from "vitest";

import {
  clearTaskDraft,
  readTaskDraft,
  taskDraftStorageKey,
  writeTaskDraft,
  type TaskCreateDraft,
} from "./task-create-draft";

const DRAFT: TaskCreateDraft = {
  values: {
    title: "Book the venue",
    description: "Hold two dates.",
    type: "LOGISTICS",
    priority: "URGENT",
    departmentId: "dept-1",
    assigneeId: "user-1",
    startAt: "",
    relatedEventId: "",
    relatedCampaignId: "",
    dueAt: "2026-12-20",
    reportToId: "",
    checklistItems: ["Call the venue"],
  },
  checklistDraft: "Sign the",
  attachmentCount: 0,
  savedAt: "2026-12-09T08:00:00.000Z",
};

describe("task create drafts", () => {
  afterEach(() => window.localStorage.clear());

  it("keys drafts per user", () => {
    expect(taskDraftStorageKey("a")).not.toBe(taskDraftStorageKey("b"));
    writeTaskDraft(taskDraftStorageKey("a"), DRAFT);
    expect(readTaskDraft(taskDraftStorageKey("b"))).toBeNull();
    expect(readTaskDraft(taskDraftStorageKey("a"))).toEqual(DRAFT);
  });

  it("ignores corrupt or tampered drafts instead of crashing", () => {
    window.localStorage.setItem("k", "{not json");
    expect(readTaskDraft("k")).toBeNull();
    window.localStorage.setItem(
      "k",
      JSON.stringify({ ...DRAFT, values: { ...DRAFT.values, type: "NOPE" } }),
    );
    expect(readTaskDraft("k")).toBeNull();
  });

  it("clears a draft", () => {
    writeTaskDraft("k", DRAFT);
    clearTaskDraft("k");
    expect(readTaskDraft("k")).toBeNull();
  });
});
