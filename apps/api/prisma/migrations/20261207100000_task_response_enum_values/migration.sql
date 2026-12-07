-- Additive enum labels for the task response loop (assignee accepts, starts,
-- comments and makes progress; the assigner is told). Enum values only:
-- PostgreSQL cannot use a freshly added label in the same transaction, so the
-- constraint that relies on them lives in the next migration.
ALTER TYPE "notification_type" ADD VALUE IF NOT EXISTS 'TASK_ACCEPTED';
ALTER TYPE "notification_type" ADD VALUE IF NOT EXISTS 'TASK_STARTED';
ALTER TYPE "notification_type" ADD VALUE IF NOT EXISTS 'TASK_COMMENTED';
ALTER TYPE "notification_type" ADD VALUE IF NOT EXISTS 'TASK_PROGRESS_UPDATED';

ALTER TYPE "task_activity_type" ADD VALUE IF NOT EXISTS 'ACCEPTED';
