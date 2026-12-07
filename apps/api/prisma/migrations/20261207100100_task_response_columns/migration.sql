-- Task response loop: when an assignee accepted, when the task was completed,
-- and the assignee's final note. All nullable and additive; no existing row is
-- rewritten or backfilled. Old rows read as "not recorded".
ALTER TABLE "task_assignments" ADD COLUMN "accepted_at" TIMESTAMPTZ(6);

ALTER TABLE "tasks" ADD COLUMN "completed_at" TIMESTAMPTZ(6);
ALTER TABLE "tasks" ADD COLUMN "completion_note" TEXT;

ALTER TABLE "tasks"
    ADD CONSTRAINT "tasks_completion_note_length"
    CHECK ("completion_note" IS NULL OR char_length("completion_note") <= 5000) NOT VALID;
ALTER TABLE "tasks" VALIDATE CONSTRAINT "tasks_completion_note_length";

-- The new task notification types are muteable (ADR 0003 section 4), like
-- TASK_DUE / TASK_OVERDUE: they are informational progress signals. Widen the
-- application-mirrored CHECK on notification_preferences the same way
-- 20261020150000_letter_document_shared_notifications did.
ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_preferences_type_mutable";
ALTER TABLE "notification_preferences"
    ADD CONSTRAINT "notification_preferences_type_mutable"
    CHECK (
        "type" IN (
            'TASK_DUE', 'TASK_OVERDUE', 'NEW_MESSAGE', 'MEETING_REMINDER',
            'EVENT_REMINDER', 'TODO_REMINDER', 'REPORT_REMINDER', 'PARTNER_FOLLOW_UP_DUE',
            'LETTER_SHARED', 'DOCUMENT_SHARED',
            'TASK_ACCEPTED', 'TASK_STARTED', 'TASK_COMMENTED', 'TASK_PROGRESS_UPDATED'
        )
    );
