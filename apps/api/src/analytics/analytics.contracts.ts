import { ApiProperty } from "@nestjs/swagger";
import { PromotionChannel } from "../generated/prisma/client.js";

export class AnalyticsMeta {
  @ApiProperty({
    format: "date-time",
    description: "Server refresh time, not a historical snapshot guarantee.",
  })
  asOf!: string;
  @ApiProperty({
    enum: ["live-current-state"],
    description: "Composed source reads may observe separate commits.",
  })
  freshness!: "live-current-state";
}
export class AnalyticsProgress {
  @ApiProperty({ type: Number, minimum: 0 }) total!: number;
  @ApiProperty({ type: Number, minimum: 0 }) completed!: number;
  @ApiProperty({ type: Number, nullable: true, minimum: 0, maximum: 100 })
  percent!: number | null;
}
export class AnalyticsWorkCounts extends AnalyticsProgress {
  @ApiProperty({ type: Number, minimum: 0 }) pending!: number;
  @ApiProperty({ type: Number, minimum: 0 }) overdue!: number;
}
export class TaskAnalyticsResponse extends AnalyticsMeta {
  @ApiProperty({ format: "date" }) from!: string;
  @ApiProperty({ format: "date" }) toExclusive!: string;
  @ApiProperty({ type: AnalyticsWorkCounts }) counts!: AnalyticsWorkCounts;
}
export class EntityWorkCounts extends AnalyticsWorkCounts {
  @ApiProperty({ format: "uuid" }) id!: string;
}
export class EntityProgress extends AnalyticsProgress {
  @ApiProperty({ format: "uuid" }) id!: string;
}
export class AnalyticsPageResponse extends AnalyticsMeta {
  @ApiProperty({ type: Number, minimum: 0 }) total!: number;
  @ApiProperty({ type: Number, minimum: 1 }) page!: number;
  @ApiProperty({ type: Number, minimum: 1, maximum: 100 }) pageSize!: number;
}
export class WorkAnalyticsPageResponse extends AnalyticsPageResponse {
  @ApiProperty({ format: "date" }) from!: string;
  @ApiProperty({ format: "date" }) toExclusive!: string;
  @ApiProperty({ type: [EntityWorkCounts] }) items!: EntityWorkCounts[];
}
export class ProgressAnalyticsPageResponse extends AnalyticsPageResponse {
  @ApiProperty({ type: [EntityProgress] }) items!: EntityProgress[];
}
export class PromotionChannelProgress extends AnalyticsProgress {
  @ApiProperty({ enum: PromotionChannel }) channel!: PromotionChannel;
}
export class PromotionAnalyticsResponse extends AnalyticsMeta {
  @ApiProperty({ format: "uuid" }) campaignId!: string;
  @ApiProperty({ type: [PromotionChannelProgress], maxItems: 7 })
  items!: PromotionChannelProgress[];
}
export class MonthlyAnalyticsItem {
  @ApiProperty({ example: "2026-09" }) month!: string;
  @ApiProperty({ type: Number, minimum: 0 }) tasksCreated!: number;
  @ApiProperty({ type: Number, minimum: 0 }) eventsCreated!: number;
  @ApiProperty({ type: Number, minimum: 0 }) projectsCreated!: number;
  @ApiProperty({ type: Number, minimum: 0 }) productionsCreated!: number;
  @ApiProperty({ type: Number, minimum: 0 }) campaignsCreated!: number;
  @ApiProperty({ type: Number, minimum: 0 }) tasksCompleted!: number;
}
/** One calendar month of the overview. A measure the caller's scope cannot
 * attribute (projects have no owning department) is null, not zero. */
export class AnalyticsOverviewMonth {
  @ApiProperty({ example: "2026-09" }) month!: string;
  @ApiProperty({ type: Number, minimum: 0 }) tasksCreated!: number;
  @ApiProperty({ type: Number, minimum: 0 }) tasksCompleted!: number;
  @ApiProperty({ type: Number, nullable: true, minimum: 0 })
  eventsCreated!: number | null;
  @ApiProperty({ type: Number, nullable: true, minimum: 0 })
  projectsCreated!: number | null;
  @ApiProperty({ type: Number, nullable: true, minimum: 0 })
  productionsCreated!: number | null;
  @ApiProperty({ type: Number, nullable: true, minimum: 0 })
  campaignsCreated!: number | null;
}
export class AnalyticsOverviewResponse extends AnalyticsMeta {
  @ApiProperty({
    enum: ["organization", "department", "self"],
    description:
      "What the server limited this read to: every department, the caller's own department, or the caller's own assigned tasks.",
  })
  scope!: "organization" | "department" | "self";
  @ApiProperty({
    type: String,
    format: "uuid",
    nullable: true,
    description: "The department a department-scoped read covers.",
  })
  departmentId!: string | null;
  @ApiProperty({ enum: ["UTC", "Africa/Addis_Ababa"] })
  timeZone!: "UTC" | "Africa/Addis_Ababa";
  @ApiProperty({ format: "date" }) from!: string;
  @ApiProperty({ format: "date" }) toExclusive!: string;
  @ApiProperty({
    type: AnalyticsWorkCounts,
    description: "Tasks created in the period (cancelled excluded), now.",
  })
  counts!: AnalyticsWorkCounts;
  @ApiProperty({ type: [AnalyticsOverviewMonth], maxItems: 12 })
  months!: AnalyticsOverviewMonth[];
}
export class MonthlyAnalyticsResponse extends AnalyticsMeta {
  @ApiProperty({ format: "date" }) from!: string;
  @ApiProperty({ format: "date" }) toExclusive!: string;
  @ApiProperty({ type: [MonthlyAnalyticsItem], maxItems: 12 })
  items!: MonthlyAnalyticsItem[];
}
