import { ApiProperty } from "@nestjs/swagger";

import {
  TaskActivityType,
  TaskPriority,
  TaskReviewOutcome,
  TaskStatus,
  TaskType,
} from "../generated/prisma/client.js";

export class TaskPersonSummary {
  @ApiProperty({ format: "uuid" })
  id!: string;

  @ApiProperty({ format: "email" })
  email!: string;

  @ApiProperty({ type: String, nullable: true })
  firstName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastName!: string | null;
}

export class TaskAssigneeResponse extends TaskPersonSummary {
  @ApiProperty({ format: "date-time" })
  assignedAt!: string;

  @ApiProperty({
    type: String,
    format: "date-time",
    nullable: true,
    description: "When this assignee accepted the task; null until they do.",
  })
  acceptedAt!: string | null;
}

export class TaskChecklistItemResponse {
  @ApiProperty({ format: "uuid" })
  id!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  completed!: boolean;

  @ApiProperty()
  position!: number;

  @ApiProperty({ type: TaskPersonSummary, nullable: true })
  completedBy!: TaskPersonSummary | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  completedAt!: string | null;

  @ApiProperty({ type: TaskPersonSummary, nullable: true })
  createdBy!: TaskPersonSummary | null;

  @ApiProperty({ format: "date-time" })
  createdAt!: string;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

/** Read-only, computed from the parent's current subtasks - never stored,
 * and completing every subtask never auto-transitions the parent. */
export class TaskSubtaskSummaryResponse {
  @ApiProperty({ minimum: 0 })
  total!: number;

  @ApiProperty({ minimum: 0 })
  completed!: number;

  @ApiProperty({ minimum: 0 })
  overdue!: number;

  @ApiProperty({ minimum: 0 })
  remaining!: number;
}

/** A parent task as shown from a subtask: enough to link and label it. */
export class TaskParentSummary {
  @ApiProperty({ format: "uuid" })
  id!: string;

  @ApiProperty({ example: "TSK-007" })
  identifier!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ enum: TaskStatus })
  status!: TaskStatus;
}

/** A related event or campaign, by id and name. */
export class TaskLinkSummary {
  @ApiProperty({ format: "uuid" })
  id!: string;

  @ApiProperty()
  name!: string;
}

export class TaskResponse {
  @ApiProperty({ format: "uuid" })
  id!: string;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      "True when the task has no eligible designated reviewer and needs a Super Admin to name one. Null on lists.",
  })
  reviewerUnresolved!: boolean | null;

  @ApiProperty({ example: "TSK-042" })
  identifier!: string;

  @ApiProperty({
    type: TaskParentSummary,
    nullable: true,
    description:
      "The parent task, when this task is a subtask and the viewer can see the parent. Null otherwise.",
  })
  parentTask!: TaskParentSummary | null;

  @ApiProperty({ type: TaskLinkSummary, nullable: true })
  relatedEvent!: TaskLinkSummary | null;

  @ApiProperty({ type: TaskLinkSummary, nullable: true })
  relatedCampaign!: TaskLinkSummary | null;

  @ApiProperty({ type: String, format: "uuid", nullable: true })
  workspaceId!: string | null;

  @ApiProperty({ type: String, format: "uuid", nullable: true })
  departmentId!: string | null;

  @ApiProperty({
    type: String,
    format: "uuid",
    nullable: true,
    description:
      "The higher-level task this was broken down from, or null for a top-level task.",
  })
  parentTaskId!: string | null;

  @ApiProperty({ example: "Confirm venue permits" })
  title!: string;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;

  @ApiProperty({ enum: TaskPriority })
  priority!: TaskPriority;

  @ApiProperty({ enum: TaskType })
  type!: TaskType;

  @ApiProperty({ enum: TaskStatus })
  status!: TaskStatus;

  @ApiProperty({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 100,
    description:
      "Server-computed from checklist items or, when subtasks exist, " +
      "the mean of direct children's own progress (subtasks always win). " +
      "Null means 'not tracked' - no checklist items and no subtasks. " +
      "Never client-settable, and reaching 100 never implies review approval.",
  })
  progress!: number | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  startAt!: string | null;

  @ApiProperty({ type: String, format: "date-time", nullable: true })
  dueAt!: string | null;

  @ApiProperty({ type: [TaskAssigneeResponse] })
  assignees!: TaskAssigneeResponse[];

  @ApiProperty({ type: [TaskChecklistItemResponse] })
  checklistItems!: TaskChecklistItemResponse[];

  @ApiProperty({ type: TaskPersonSummary, nullable: true })
  createdBy!: TaskPersonSummary | null;

  @ApiProperty({
    type: TaskPersonSummary,
    nullable: true,
    description:
      "Who receives this task's reports and decides its review. Null on " +
      "tasks created before per-task recipients, which keep the earlier " +
      "review rule.",
  })
  reportTo!: TaskPersonSummary | null;

  @ApiProperty({
    description:
      "True when Super Admin explicitly chose the recipient, so a later " +
      "assignment by someone else does not replace it.",
  })
  reportToPinned!: boolean;

  @ApiProperty({
    type: String,
    format: "date-time",
    nullable: true,
    description:
      "When the task was approved as complete. Null until then, and on tasks completed before this was recorded.",
  })
  completedAt!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The assignee's final note submitted with the work.",
  })
  completionNote!: string | null;

  @ApiProperty({ format: "date-time" })
  createdAt!: string;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;

  @ApiProperty({
    type: TaskSubtaskSummaryResponse,
    nullable: true,
    description:
      "Only populated on the single-task detail view, and only when this task has subtasks.",
  })
  subtaskSummary!: TaskSubtaskSummaryResponse | null;
}

export class PaginatedTasksResponse {
  @ApiProperty({ type: [TaskResponse] })
  items!: TaskResponse[];

  @ApiProperty({ minimum: 1 })
  page!: number;

  @ApiProperty({ minimum: 1 })
  pageSize!: number;

  @ApiProperty({ minimum: 0 })
  total!: number;
}

/** Task counts per status, as shown on the task list overview. */
export class TaskStatusCounts {
  @ApiProperty({ minimum: 0 }) TODO!: number;
  @ApiProperty({ minimum: 0 }) IN_PROGRESS!: number;
  @ApiProperty({ minimum: 0 }) UNDER_REVIEW!: number;
  @ApiProperty({ minimum: 0 }) BLOCKED!: number;
  @ApiProperty({ minimum: 0 }) COMPLETED!: number;
  @ApiProperty({ minimum: 0 }) CANCELLED!: number;
}

/**
 * Overview counts for the task list, over every task the caller may read
 * (the same visibility as the list), regardless of the list's filters.
 */
export class TaskSummaryResponse {
  @ApiProperty({ minimum: 0 })
  total!: number;

  @ApiProperty({ type: TaskStatusCounts })
  byStatus!: TaskStatusCounts;

  @ApiProperty({
    minimum: 0,
    description: "Open tasks whose deadline has passed.",
  })
  overdue!: number;

  @ApiProperty({
    minimum: 0,
    description:
      "Open tasks due from now until the end of this week (Sunday, East Africa Time).",
  })
  dueThisWeek!: number;

  @ApiProperty({
    minimum: 0,
    description: "Distinct departments among the counted tasks.",
  })
  departments!: number;
}

export class TaskCommentResponse {
  @ApiProperty({ format: "uuid" })
  id!: string;

  @ApiProperty({ example: "The permit was submitted." })
  content!: string;

  @ApiProperty({ type: TaskPersonSummary, nullable: true })
  author!: TaskPersonSummary | null;

  @ApiProperty({ type: [TaskPersonSummary] })
  mentionedUsers!: TaskPersonSummary[];

  @ApiProperty({ format: "date-time" })
  createdAt!: string;

  @ApiProperty({ format: "date-time" })
  updatedAt!: string;
}

export class PaginatedTaskCommentsResponse {
  @ApiProperty({ type: [TaskCommentResponse] })
  items!: TaskCommentResponse[];

  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class TaskReviewResponse {
  @ApiProperty({ format: "uuid" })
  id!: string;

  @ApiProperty({ enum: TaskReviewOutcome })
  outcome!: TaskReviewOutcome;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: TaskPersonSummary, nullable: true })
  reviewer!: TaskPersonSummary | null;

  @ApiProperty({ format: "date-time" })
  reviewedAt!: string;
}

export class PaginatedTaskReviewsResponse {
  @ApiProperty({ type: [TaskReviewResponse] })
  items!: TaskReviewResponse[];

  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class TaskActivityResponse {
  @ApiProperty({ format: "uuid" })
  id!: string;

  @ApiProperty({ enum: TaskActivityType })
  type!: TaskActivityType;

  @ApiProperty({ type: TaskPersonSummary, nullable: true })
  actor!: TaskPersonSummary | null;

  @ApiProperty({
    type: "object",
    additionalProperties: true,
    description: "Structured before/after values for this activity type.",
  })
  details!: Record<string, unknown>;

  @ApiProperty({ format: "date-time" })
  occurredAt!: string;
}

export class PaginatedTaskActivitiesResponse {
  @ApiProperty({ type: [TaskActivityResponse] })
  items!: TaskActivityResponse[];

  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

export class TaskAssignablePerson extends TaskPersonSummary {
  @ApiProperty({ format: "uuid" })
  departmentId!: string;

  @ApiProperty()
  departmentName!: string;

  @ApiProperty({ enum: ["ADMIN", "DEPARTMENT_MANAGER", "DEPARTMENT_MEMBER"] })
  role!: "ADMIN" | "DEPARTMENT_MANAGER" | "DEPARTMENT_MEMBER";
}

export class TaskAssignablePeopleResponse {
  @ApiProperty({ type: [TaskAssignablePerson] })
  items!: TaskAssignablePerson[];
}

export class TaskEligibleAssigneesResponse {
  @ApiProperty({ type: [TaskPersonSummary] })
  items!: TaskPersonSummary[];
}
