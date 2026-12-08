import { ApiProperty } from "@nestjs/swagger";

import {
  ReportReviewOutcome,
  ReportStatus,
  ReportType,
} from "../generated/prisma/client.js";

export class ReportReviewResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) reviewerId!: string;
  @ApiProperty({ enum: ReportReviewOutcome }) outcome!: ReportReviewOutcome;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ format: "date-time" }) reviewedAt!: string;
}

export class ReportPersonSummary {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty() email!: string;
  @ApiProperty({ type: String, nullable: true }) firstName!: string | null;
  @ApiProperty({ type: String, nullable: true }) lastName!: string | null;
}

export class ReportSourceSummary {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: ReportStatus }) status!: ReportStatus;
  @ApiProperty({ enum: ReportType }) type!: ReportType;
  @ApiProperty({ format: "date" }) periodStart!: string;
  @ApiProperty({ format: "date" }) periodEnd!: string;
  @ApiProperty({ format: "uuid" }) authorId!: string;
  @ApiProperty({ type: ReportPersonSummary, nullable: true })
  author!: ReportPersonSummary | null;
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) departmentId!:
    string | null;
}

export class ReportEligibleRecipient extends ReportPersonSummary {
  @ApiProperty({
    enum: ["DEPARTMENT_MANAGER", "ADMIN", "SUPER_ADMIN"],
    description: "The recipient's role, shown beside their name in the picker.",
  })
  role!: "DEPARTMENT_MANAGER" | "ADMIN" | "SUPER_ADMIN";
}

export class ReportEligibleRecipientsResponse {
  @ApiProperty({ type: [ReportEligibleRecipient] })
  items!: ReportEligibleRecipient[];
}

export class ReportResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ enum: ReportType }) type!: ReportType;
  @ApiProperty() title!: string;
  @ApiProperty({ format: "date" }) periodStart!: string;
  @ApiProperty({ format: "date" }) periodEnd!: string;
  @ApiProperty({ format: "uuid" }) authorId!: string;
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) departmentId!:
    string | null;
  @ApiProperty({ enum: ReportStatus }) status!: ReportStatus;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "A free-text summary, independent of the type-specific sections below.",
  })
  description!: string | null;
  @ApiProperty({ type: String, nullable: true }) problemsEncountered!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) nextDayPlan!: string | null;
  @ApiProperty({ type: String, nullable: true }) departmentActivities!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) majorAchievements!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) challenges!: string | null;
  @ApiProperty({ type: String, nullable: true }) nextWeekPlan!: string | null;
  @ApiProperty({ type: String, nullable: true }) departmentPerformance!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) employeePerformance!:
    string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "Post-event only.",
  })
  lessonsLearned!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "Post-event only.",
  })
  recommendations!: string | null;
  @ApiProperty({ type: String, nullable: true, format: "date-time" })
  submittedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: "date-time" })
  reviewedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: "uuid" }) reviewerId!:
    string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    format: "uuid",
    description:
      "Who this report is submitted to and who may review it. Null on reports from before per-report recipients (Super Admin reviews those).",
  })
  reportToId!: string | null;
  @ApiProperty({ type: ReportPersonSummary, nullable: true })
  reportTo!: ReportPersonSummary | null;
  @ApiProperty({ type: ReportPersonSummary, nullable: true })
  author!: ReportPersonSummary | null;
  @ApiProperty({
    type: [ReportSourceSummary],
    description: "The department reports an Admin consolidated into this one.",
  })
  sources!: ReportSourceSummary[];
  @ApiProperty({ type: [String], format: "uuid" }) workspaceIds!: string[];
  @ApiProperty({ type: [ReportReviewResponse] })
  reviews!: ReportReviewResponse[];
  @ApiProperty({ format: "date-time" }) createdAt!: string;
  @ApiProperty({ format: "date-time" }) updatedAt!: string;
}

export class PaginatedReportsResponse {
  @ApiProperty({ type: [ReportResponse] }) items!: ReportResponse[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
}

/** Live, author-scoped counts from Tasks and Projects, never copied into
 * reports. The `event*`/`budget*` fields are live for POST_EVENT reports
 * only (null otherwise) - the event this report covers, resolved through
 * the existing ReportWorkspace join, never a stored snapshot. */
export class ReportFactsResponse {
  @ApiProperty({ format: "date-time" }) asOf!: string;
  @ApiProperty() completedTasksInPeriod!: number;
  @ApiProperty() inProgressTasksNow!: number;
  @ApiProperty() pendingTasksNow!: number;
  @ApiProperty() overdueTasksNow!: number;
  @ApiProperty({ type: Number, nullable: true }) totalProjectsNow!:
    number | null;
  @ApiProperty({ type: Number, nullable: true }) completedProjectsNow!:
    number | null;
  @ApiProperty({ type: Number, nullable: true }) activeProjectsNow!:
    number | null;
  @ApiProperty({ type: Number, nullable: true }) eventTotalTasksNow!:
    number | null;
  @ApiProperty({ type: Number, nullable: true }) eventCompletedTasksNow!:
    number | null;
  @ApiProperty({ type: Number, nullable: true }) eventIncompleteTasksNow!:
    number | null;
  @ApiProperty({ type: String, nullable: true }) eventPlannedAmount!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) eventBudgetCurrency!:
    string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "Never includes pending (SUBMITTED) expenses.",
  })
  eventActualApproved!: string | null;
  @ApiProperty({ type: String, nullable: true }) eventActualPending!:
    string | null;
}

export class ReportDetailResponse extends ReportResponse {
  @ApiProperty({ type: ReportFactsResponse }) facts!: ReportFactsResponse;
}

export class ReportsSummaryComparison {
  @ApiProperty({ type: Number, nullable: true }) current!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: "The same measure for the equally long range just before.",
  })
  previous!: number | null;
}

export class ReportsSummaryBucket {
  @ApiProperty({ format: "date-time" }) start!: string;
  @ApiProperty({ format: "date-time", description: "Exclusive." }) end!: string;
  @ApiProperty() submitted!: number;
  @ApiProperty() onTime!: number;
  @ApiProperty({ type: Number, nullable: true }) avgReviewHours!: number | null;
  @ApiProperty() awaitingReview!: number;
}

export class ReportsSummaryTypeCount {
  @ApiProperty({ enum: ReportType }) type!: ReportType;
  @ApiProperty() count!: number;
}

export class ReportsSummaryDepartment {
  @ApiProperty({ format: "uuid" }) departmentId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() submitted!: number;
  @ApiProperty() onTime!: number;
  @ApiProperty({ description: "Whole percent, 0-100." }) onTimeRate!: number;
}

export class ReportsSummaryPipeline {
  @ApiProperty() draft!: number;
  @ApiProperty({ description: "Submitted or under review." })
  awaitingReview!: number;
  @ApiProperty({ description: "Reviewed (accepted)." }) approved!: number;
  @ApiProperty({ description: "Changes requested." }) returned!: number;
}

export class ReportsSummaryDepartmentOption {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty() name!: string;
}

export class ReportsSummaryResponse {
  @ApiProperty({ format: "date", description: "Inclusive EAT date." })
  from!: string;
  @ApiProperty({ format: "date", description: "Inclusive EAT date." })
  to!: string;
  @ApiProperty({ format: "date" }) previousFrom!: string;
  @ApiProperty({ format: "date" }) previousTo!: string;
  @ApiProperty({ enum: ["HOUR2", "DAY", "WEEK", "MONTH"] })
  unit!: "HOUR2" | "DAY" | "WEEK" | "MONTH";
  @ApiProperty({ type: [ReportsSummaryBucket] })
  buckets!: ReportsSummaryBucket[];
  @ApiProperty({
    type: ReportsSummaryComparison,
    description: "Reports submitted in the range (EAT).",
  })
  submitted!: ReportsSummaryComparison;
  @ApiProperty({
    type: ReportsSummaryComparison,
    description:
      "Whole percent of reports submitted before the end of their period's last EAT day.",
  })
  onTimeRate!: ReportsSummaryComparison;
  @ApiProperty({
    type: ReportsSummaryComparison,
    description: "Mean hours from submission to the review decision.",
  })
  avgReviewHours!: ReportsSummaryComparison;
  @ApiProperty({
    type: ReportsSummaryComparison,
    description:
      "Reports submitted in the range (EAT) that still await review.",
  })
  awaitingReview!: ReportsSummaryComparison;
  @ApiProperty({ type: [ReportsSummaryTypeCount] })
  byType!: ReportsSummaryTypeCount[];
  @ApiProperty({ type: [ReportsSummaryDepartment] })
  byDepartment!: ReportsSummaryDepartment[];
  @ApiProperty({ type: ReportsSummaryPipeline })
  pipeline!: ReportsSummaryPipeline;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: "Mean hours from submission to approval, approved reports.",
  })
  avgApprovalHours!: number | null;
  @ApiProperty({
    type: [ReportsSummaryDepartmentOption],
    description: "Departments the caller may filter the summary by.",
  })
  departments!: ReportsSummaryDepartmentOption[];
  @ApiProperty({ format: "date-time" }) asOf!: string;
}
