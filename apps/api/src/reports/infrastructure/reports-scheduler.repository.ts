import { Injectable } from "@nestjs/common";

import { Prisma, ReportStatus } from "../../generated/prisma/client.js";
import { APP_CALENDAR_TIME_ZONE } from "../../analytics/analytics.policy.js";
import { DatabaseService } from "../../database/database.service.js";

export interface ReportReminderCandidate {
  id: string;
  periodEnd: Date;
}

/** `asOf`'s calendar date in the app's zone (Africa/Addis_Ababa), as the
 * value a `@db.Date` column holds for it (that date at UTC midnight). Report
 * periods are Addis Ababa calendar days, so "the period has fully elapsed"
 * means today in Addis Ababa is after `periodEnd`, not today in UTC. */
function todayInAppZone(asOf: Date): Date {
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_CALENDAR_TIME_ZONE,
  }).format(asOf);
  return new Date(`${ymd}T00:00:00.000Z`);
}

@Injectable()
export class ReportsSchedulerRepository {
  constructor(private readonly db: DatabaseService) {}

  /** A report still open (DRAFT or CHANGES_REQUESTED - the same two states
   * `reports.policy.ts`'s own `canEdit()` treats as "not yet finalized")
   * whose period has fully elapsed in Addis Ababa. */
  async findReminderCandidates(asOf: Date): Promise<ReportReminderCandidate[]> {
    return this.db.report.findMany({
      where: {
        status: { in: [ReportStatus.DRAFT, ReportStatus.CHANGES_REQUESTED] },
        periodEnd: { lt: todayInAppZone(asOf) },
      },
      select: { id: true, periodEnd: true },
    });
  }

  async tryClaim(
    tx: Prisma.TransactionClient,
    report: ReportReminderCandidate,
  ): Promise<boolean> {
    try {
      await tx.scheduledOccurrenceClaim.create({
        data: {
          ruleName: "report.reminder",
          ruleVersion: 1,
          resourceId: report.id,
          scheduledFor: report.periodEnd,
        },
        select: { id: true },
      });
      return true;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        return false;
      throw error;
    }
  }
}
