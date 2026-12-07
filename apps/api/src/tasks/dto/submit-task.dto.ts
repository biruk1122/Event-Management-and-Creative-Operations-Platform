import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength } from "class-validator";

export class SubmitTaskDto {
  @ApiPropertyOptional({
    maxLength: 5000,
    description:
      "The assignee's final note for the reviewer, saved with the submission.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  completionNote?: string;
}
