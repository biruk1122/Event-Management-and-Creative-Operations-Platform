import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";

import { ReportStatus, ReportType } from "../../generated/prisma/client.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ListReportsQueryDto {
  @ApiPropertyOptional({ enum: ReportType })
  @IsOptional()
  @IsEnum(ReportType)
  type?: ReportType;
  @ApiPropertyOptional({ enum: ReportStatus })
  @IsOptional()
  @IsEnum(ReportStatus)
  status?: ReportStatus;
  @ApiPropertyOptional({
    enum: ReportStatus,
    isArray: true,
    description:
      "Any of these statuses, comma-separated (e.g. SUBMITTED,UNDER_REVIEW). Takes precedence over status.",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string"
      ? value.split(",").filter(Boolean)
      : Array.isArray(value)
        ? (value as unknown[]).flatMap((item) => String(item).split(","))
        : value,
  )
  @IsEnum(ReportStatus, { each: true })
  statuses?: ReportStatus[];
  @ApiPropertyOptional({
    maxLength: 100,
    description: "Case-insensitive search in report titles.",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;
  @ApiPropertyOptional({
    format: "date",
    description:
      "First EAT day of the activity range, inclusive: a report's latest submission, or its creation for a never-submitted draft. Requires to; at most 366 days.",
  })
  @IsOptional()
  @Matches(DATE)
  from?: string;
  @ApiPropertyOptional({
    format: "date",
    description:
      "Last EAT day of the activity range, inclusive. Requires from.",
  })
  @IsOptional()
  @Matches(DATE)
  to?: string;
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  authorId?: string;
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  departmentId?: string;
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  workspaceId?: string;
  @ApiPropertyOptional({
    type: Boolean,
    description:
      "Only reports addressed to the caller (the review inbox). Combine with status=SUBMITTED for reports awaiting review.",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === "true" || value === true
      ? true
      : value === "false" || value === false
        ? false
        : value,
  )
  @IsBoolean()
  toMe?: boolean;
  @ApiPropertyOptional({
    format: "date",
    description: "Inclusive lower bound on period start; requires periodTo.",
  })
  @IsOptional()
  @Matches(DATE)
  periodFrom?: string;
  @ApiPropertyOptional({
    format: "date",
    description:
      "Inclusive upper bound on period start; requires periodFrom and may be at most 366 days after it.",
  })
  @IsOptional()
  @Matches(DATE)
  periodTo?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 100000, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 25;
}
