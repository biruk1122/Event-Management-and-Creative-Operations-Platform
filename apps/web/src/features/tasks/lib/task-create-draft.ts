// `zod/mini` keeps the same validation as `zod` at a fraction of the size
// (full `zod` here added ~70 KiB to the client bundle).
import * as z from "zod/mini";

import { TASK_TYPES, type TaskPriority, type TaskType } from "./tasks-types";

/**
 * "Save as draft" in the New task dialog keeps the unfinished form in this
 * browser only (there is no server-side task draft). Drafts are keyed per
 * signed-in user so one person never sees another's, and attachments are not
 * kept: a File cannot be stored, so only how many there were is remembered.
 */
const draftSchema = z.object({
  values: z.object({
    title: z.string(),
    description: z.string(),
    type: z.enum(TASK_TYPES as [TaskType, ...TaskType[]]),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"] satisfies [
      TaskPriority,
      ...TaskPriority[],
    ]),
    departmentId: z.string(),
    assigneeId: z.string(),
    startAt: z.string(),
    relatedEventId: z.string(),
    relatedCampaignId: z.string(),
    dueAt: z.string(),
    reportToId: z.optional(z.string()),
    checklistItems: z.array(z.string()),
  }),
  checklistDraft: z.string(),
  attachmentCount: z.int().check(z.minimum(0)),
  savedAt: z.string(),
});

export type TaskCreateDraft = z.infer<typeof draftSchema>;

export function taskDraftStorageKey(userId: string): string {
  return `lela:task-create-draft:${userId}`;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readTaskDraft(key: string): TaskCreateDraft | null {
  const raw = storage()?.getItem(key);
  if (!raw) return null;
  try {
    const parsed = draftSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Returns false when the browser refuses to store it (private mode, quota). */
export function writeTaskDraft(key: string, draft: TaskCreateDraft): boolean {
  try {
    const target = storage();
    if (!target) return false;
    target.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearTaskDraft(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}
