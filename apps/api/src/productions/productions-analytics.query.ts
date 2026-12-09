import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import {
  creationCounts,
  departmentScope,
  type ReadPeriod,
} from "../database/read-models.js";
import { Prisma } from "../generated/prisma/client.js";

@Injectable()
export class ProductionsAnalyticsQuery {
  constructor(private readonly db: DatabaseService) {}
  /** Every row, or only one department's when `departmentId` is given. */
  creation(period: ReadPeriod, departmentId?: string) {
    return creationCounts(
      this.db,
      Prisma.sql`productions`,
      period,
      departmentId ? departmentScope(departmentId) : undefined,
    );
  }
}
