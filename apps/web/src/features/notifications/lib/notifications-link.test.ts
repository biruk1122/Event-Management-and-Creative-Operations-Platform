import { describe, expect, it } from "vitest";
import { notificationHref } from "./notifications-link";
import type { NotificationItem } from "./notifications-types";
const item: NotificationItem = {
  id: "notification-1",
  type: "NEW_MESSAGE",
  title: "New message",
  body: "Hello",
  createdAt: "2026-10-19T09:00:00Z",
  readAt: null,
  senderName: null,
  messageId: null,
  taskId: null,
  eventId: null,
  meetingId: null,
  expenseId: null,
  reportId: null,
  partnerId: null,
  letterId: null,
  documentId: null,
  creativeRequestId: null,
};
describe("notification destinations", () => {
  it.each([
    [{ messageId: "message-1" }, "/discuss/dm"],
    [{ meetingId: "meeting-1" }, "/meetings?meetingId=meeting-1"],
    [{ taskId: "task-1" }, "/tasks/task-1"],
    [{ eventId: "event-1" }, "/events"],
    [{ expenseId: "expense-1" }, "/expenses"],
    [{ reportId: "report-1" }, "/reports?report=report-1"],
    [{ letterId: "letter-1" }, "/shared-with-me?tab=letters"],
    [{ documentId: "document-1" }, "/shared-with-me?tab=documents"],
    [
      { type: "CREATIVE_REQUEST_SUBMITTED", creativeRequestId: "request-1" },
      "/creative-requests?request=request-1",
    ],
    [{ type: "TODO_REMINDER" }, "/todos"],
  ] as const)("resolves %j to a shipped route", (overrides, path) => {
    expect(notificationHref({ ...item, ...overrides })).toBe(path);
  });
});
