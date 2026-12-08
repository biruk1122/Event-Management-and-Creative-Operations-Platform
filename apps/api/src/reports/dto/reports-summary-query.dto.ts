import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsUUID, Matches } from "class-validator";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ReportsSummaryQueryDto {
  @ApiProperty({
    format: "date",
    description: "First EAT calendar day of the range, inclusive.",
  })
  @Matches(DATE)
  from!: string;
  @ApiProperty({
    format: "date",
    description:
      "Last EAT calendar day of the range, inclusive; at most 366 days after from.",
  })
  @Matches(DATE)
  to!: string;
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  departmentId?: string;
}
