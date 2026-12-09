import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from "class-validator";

import { TaskPriority, TaskStatus } from "../../generated/prisma/client.js";

export enum TaskSort {
  UPDATED = "UPDATED",
  DUE_AT = "DUE_AT",
  START_AT = "START_AT",
  /** Urgent first, then by deadline. */
  PRIORITY = "PRIORITY",
  /** Newest created first. */
  CREATED = "CREATED",
}

export class ListTasksQueryDto {
  @ApiPropertyOptional({ enum: TaskStatus })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskPriority })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  workspaceId?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @ApiPropertyOptional({
    format: "uuid",
    description: 'Only tasks created by this user ("Created by Me").',
  })
  @IsOptional()
  @IsUUID()
  createdById?: string;

  @ApiPropertyOptional({
    format: "uuid",
    description: 'Only tasks that report to this user ("Reporting to me").',
  })
  @IsOptional()
  @IsUUID()
  reportToId?: string;

  @ApiPropertyOptional({
    format: "uuid",
    description: "Only subtasks created from this higher-level task.",
  })
  @IsOptional()
  @IsUUID()
  parentTaskId?: string;

  @ApiPropertyOptional({
    maxLength: 200,
    description:
      "Matches the title, description, TSK-### identifier, or an assignee's name or email.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ format: "date-time" })
  @IsOptional()
  @IsISO8601({ strict: true })
  scheduledFrom?: string;

  @ApiPropertyOptional({ format: "date-time" })
  @IsOptional()
  @IsISO8601({ strict: true })
  scheduledTo?: string;

  @ApiPropertyOptional({
    type: Boolean,
    description: "Only overdue open tasks.",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === "true" ? true : value === "false" ? false : value,
  )
  @IsBoolean()
  overdue?: boolean;

  @ApiPropertyOptional({
    format: "uuid",
    description: "Only tasks linked to this event.",
  })
  @IsOptional()
  @IsUUID()
  relatedEventId?: string;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      "Only open tasks that need attention: overdue, blocked, under review, or high or urgent priority.",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === "true" ? true : value === "false" ? false : value,
  )
  @IsBoolean()
  needsAttention?: boolean;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'Only tasks with no eligible designated reviewer ("Reviewer needed"). Super Admin resolves them with the reviewer change action.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === "true" ? true : value === "false" ? false : value,
  )
  @IsBoolean()
  reviewerUnresolved?: boolean;

  @ApiPropertyOptional({ enum: TaskSort, default: TaskSort.UPDATED })
  @IsOptional()
  @IsEnum(TaskSort)
  sort: TaskSort = TaskSort.UPDATED;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 25;
}
