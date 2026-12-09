import { HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { CampaignsAnalyticsQuery } from "../campaigns/campaigns-analytics.query.js";
import { PermissionsService } from "../common/security/permissions.service.js";
import { permissionDenied } from "../common/security/security.errors.js";
import { DepartmentsAnalyticsQuery } from "../departments/departments-analytics.query.js";
import { EventsAnalyticsQuery } from "../events/events-analytics.query.js";
import { CampaignType } from "../generated/prisma/client.js";
import { ProductionsAnalyticsQuery } from "../productions/productions-analytics.query.js";
import { ProjectsAnalyticsQuery } from "../projects/projects-analytics.query.js";
import { PromotionAnalyticsQuery } from "../promotion/promotion-analytics.query.js";
import {
  TasksAnalyticsQuery,
  type TaskReadScope,
} from "../tasks/tasks-analytics.query.js";
import { UsersAnalyticsQuery } from "../users/users-analytics.query.js";
import type {
  AnalyticsOverviewDto,
  CampaignAnalyticsDto,
  DepartmentAnalyticsDto,
  EmployeeAnalyticsDto,
  EventAnalyticsDto,
  PromotionAnalyticsDto,
} from "./analytics.dto.js";
import type {
  AnalyticsMeta,
  AnalyticsOverviewResponse,
  MonthlyAnalyticsItem,
  MonthlyAnalyticsResponse,
  ProgressAnalyticsPageResponse,
  PromotionAnalyticsResponse,
  TaskAnalyticsResponse,
  WorkAnalyticsPageResponse,
} from "./analytics.contracts.js";
import {
  analyticsScope,
  analyticsPeriod,
  type AnalyticsPeriodInput,
  analyticsPage,
} from "./analytics.policy.js";
import { analyticsUnavailable } from "./analytics.errors.js";

/** The app's calendar: the overview reads dates and months in EAT. */
const OVERVIEW_TIME_ZONE = "Africa/Addis_Ababa";

/** "YYYY-MM" for each calendar month from `from` up to `toExclusive`. */
function calendarMonths(from: string, toExclusive: string): string[] {
  const [startYear = 0, startMonth = 0] = from.split("-").map(Number);
  const [endYear = 0, endMonth = 0] = toExclusive.split("-").map(Number);
  const count = (endYear - startYear) * 12 + (endMonth - startMonth);
  return Array.from({ length: count }, (_, index) => {
    const monthIndex = startMonth - 1 + index;
    return `${startYear + Math.floor(monthIndex / 12)}-${String((monthIndex % 12) + 1).padStart(2, "0")}`;
  });
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly permissions: PermissionsService,
    private readonly tasks: TasksAnalyticsQuery,
    private readonly departments: DepartmentsAnalyticsQuery,
    private readonly users: UsersAnalyticsQuery,
    private readonly events: EventsAnalyticsQuery,
    private readonly campaigns: CampaignsAnalyticsQuery,
    private readonly promotion: PromotionAnalyticsQuery,
    private readonly projects: ProjectsAnalyticsQuery,
    private readonly productions: ProductionsAnalyticsQuery,
  ) {}

  private async execute<T>(
    userId: string,
    key: string,
    allowDepartment: boolean,
    read: (
      scope: "organization" | "department",
      meta: AnalyticsMeta,
    ) => Promise<T>,
  ): Promise<T> {
    try {
      const scope = analyticsScope(
        await this.permissions.getEffectiveGrants(userId),
        key,
        allowDepartment,
      );
      return await read(scope, {
        asOf: new Date().toISOString(),
        freshness: "live-current-state",
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // ProblemDetailsFilter supplies safe structured logs and the request ID.
      // Never turn a failed/timed-out projection into successful zero counts.
      throw analyticsUnavailable();
    }
  }

  taskCompletion(
    userId: string,
    dto: AnalyticsPeriodInput,
  ): Promise<TaskAnalyticsResponse> {
    return this.execute(
      userId,
      "analytics.management.read",
      false,
      async (_scope, meta) => {
        const period = analyticsPeriod(dto);
        return {
          ...meta,
          from: dto.from,
          toExclusive: dto.toExclusive,
          counts: await this.tasks.organization(period, new Date(meta.asOf)),
        };
      },
    );
  }
  departmentPerformance(
    userId: string,
    dto: DepartmentAnalyticsDto,
  ): Promise<WorkAnalyticsPageResponse> {
    return this.execute(
      userId,
      "analytics.department_performance.read",
      true,
      async (scope, meta) => {
        const period = analyticsPeriod(dto),
          page = analyticsPage(dto);
        const ownDepartment =
          scope === "department"
            ? await this.users.departmentOf(userId)
            : undefined;
        const selected = await this.departments.page(
          page,
          dto.departmentId,
          ownDepartment,
        );
        const items = await this.tasks.departments(
          selected.items.map((row) => row.id),
          period,
          new Date(meta.asOf),
        );
        return {
          ...meta,
          from: dto.from,
          toExclusive: dto.toExclusive,
          total: selected.total,
          ...page,
          items,
        };
      },
    );
  }
  employeePerformance(
    userId: string,
    dto: EmployeeAnalyticsDto,
  ): Promise<WorkAnalyticsPageResponse> {
    return this.execute(
      userId,
      "analytics.employee_performance.read",
      false,
      async (_scope, meta) => {
        const period = analyticsPeriod(dto),
          page = analyticsPage(dto);
        const selected = await this.users.page(page, dto.employeeId);
        const items = await this.tasks.employees(
          selected.items.map((row) => row.id),
          period,
          new Date(meta.asOf),
        );
        return {
          ...meta,
          from: dto.from,
          toExclusive: dto.toExclusive,
          total: selected.total,
          ...page,
          items,
        };
      },
    );
  }
  eventProgress(
    userId: string,
    dto: EventAnalyticsDto,
  ): Promise<ProgressAnalyticsPageResponse> {
    return this.execute(
      userId,
      "analytics.management.read",
      false,
      async (_scope, meta) => {
        const page = analyticsPage(dto),
          selected = await this.events.page(page, dto.eventId);
        const counts = await this.tasks.workspaceProgress(
          selected.items.map((row) => row.workspaceId),
        );
        const items = selected.items.map((event) => {
          const count = counts.find((row) => row.id === event.workspaceId)!;
          return {
            id: event.id,
            total: count.total,
            completed: count.completed,
            percent: count.percent,
          };
        });
        return { ...meta, total: selected.total, ...page, items };
      },
    );
  }
  campaignProgress(
    userId: string,
    dto: CampaignAnalyticsDto,
  ): Promise<ProgressAnalyticsPageResponse> {
    return this.execute(
      userId,
      "analytics.management.read",
      false,
      async (_scope, meta) => {
        const page = analyticsPage(dto),
          selected = await this.campaigns.page(
            page,
            dto.campaignType,
            dto.campaignId,
          );
        return {
          ...meta,
          total: selected.total,
          ...page,
          items: await this.campaigns.progress(
            selected.items.map((row) => row.id),
          ),
        };
      },
    );
  }
  promotionPerformance(
    userId: string,
    dto: PromotionAnalyticsDto,
  ): Promise<PromotionAnalyticsResponse> {
    return this.execute(
      userId,
      "analytics.management.read",
      false,
      async (_scope, meta) => {
        const selected = await this.campaigns.page(
          { page: 1, pageSize: 1 },
          CampaignType.PROMOTION,
          dto.campaignId,
        );
        if (!selected.items.length)
          throw new NotFoundException({
            code: "ANALYTICS_SUBJECT_NOT_FOUND",
            detail: "No promotion campaign exists with that id.",
          });
        return {
          ...meta,
          campaignId: dto.campaignId,
          items: await this.promotion.channels(dto.campaignId),
        };
      },
    );
  }
  monthlyActivity(
    userId: string,
    dto: AnalyticsPeriodInput,
  ): Promise<MonthlyAnalyticsResponse> {
    return this.execute(
      userId,
      "analytics.management.read",
      false,
      async (_scope, meta) => {
        const period = analyticsPeriod(dto, true);
        const sources = await Promise.all([
          this.tasks.creation(period),
          this.events.creation(period),
          this.projects.creation(period),
          this.productions.creation(period),
          this.campaigns.creation(period),
          this.tasks.completions(period),
        ]);
        const items: MonthlyAnalyticsItem[] = [];
        // Calendar months come from the requested dates, so zone offsets cannot shift a bucket.
        const [startYear = 0, startMonth = 0] = dto.from.split("-").map(Number);
        const [endYear = 0, endMonth = 0] = dto.toExclusive
          .split("-")
          .map(Number);
        const monthCount = (endYear - startYear) * 12 + (endMonth - startMonth);
        for (let index = 0; index < monthCount; index += 1) {
          const monthIndex = startMonth - 1 + index;
          const month = `${startYear + Math.floor(monthIndex / 12)}-${String((monthIndex % 12) + 1).padStart(2, "0")}`;
          const counts = sources.map(
            (rows) => rows.find((row) => row.month === month)?.total ?? 0,
          );
          items.push({
            month,
            tasksCreated: counts[0]!,
            eventsCreated: counts[1]!,
            projectsCreated: counts[2]!,
            productionsCreated: counts[3]!,
            campaignsCreated: counts[4]!,
            tasksCompleted: counts[5]!,
          });
        }
        return { ...meta, from: dto.from, toExclusive: dto.toExclusive, items };
      },
    );
  }

  /**
   * The Analytics page's overview: task KPIs and monthly activity, limited
   * by the server to what the caller may see.
   *
   * - `analytics.management.read` (organization) reads every department.
   * - `analytics.department_performance.read` alone (a Department Manager)
   *   reads the caller's own department; with none, nothing.
   * - `task.read` alone (a Department Member) reads the caller's own
   *   assigned tasks: the tasks they can already open.
   * - Anyone else is refused.
   *
   * Dates and months are EAT calendar days.
   */
  async overview(
    userId: string,
    dto: AnalyticsOverviewDto,
  ): Promise<AnalyticsOverviewResponse> {
    const grants = await this.permissions.getEffectiveGrants(userId);
    const holds = (key: string, scopes?: readonly string[]) =>
      grants.some(
        (grant) =>
          grant.permissionKey === key &&
          (!scopes || scopes.includes(grant.scope)),
      );
    let scope: AnalyticsOverviewResponse["scope"];
    if (holds("analytics.management.read", ["ORGANIZATION", "MANAGEMENT"]))
      scope = "organization";
    else if (holds("analytics.department_performance.read"))
      scope = "department";
    else if (holds("task.read")) scope = "self";
    else throw permissionDenied();
    try {
      const meta: AnalyticsMeta = {
        asOf: new Date().toISOString(),
        freshness: "live-current-state",
      };
      const period = analyticsPeriod(
        { ...dto, timeZone: OVERVIEW_TIME_ZONE },
        true,
      );
      let departmentId =
        scope === "department" ? await this.users.departmentOf(userId) : null;
      if (dto.departmentId) {
        // Organization readers may narrow to any department; a department
        // reader only to their own; a member's view has no department.
        if (scope === "organization") {
          scope = "department";
          departmentId = dto.departmentId;
        } else if (scope === "self" || dto.departmentId !== departmentId)
          throw permissionDenied();
      }
      const months = calendarMonths(dto.from, dto.toExclusive);
      const base = {
        ...meta,
        scope,
        departmentId,
        timeZone: OVERVIEW_TIME_ZONE,
        from: dto.from,
        toExclusive: dto.toExclusive,
      } as const;
      // A manager with no department reads nothing, never the organization.
      if (scope === "department" && !departmentId)
        return {
          ...base,
          counts: {
            total: 0,
            completed: 0,
            pending: 0,
            overdue: 0,
            percent: null,
          },
          months: months.map((month) => ({
            month,
            tasksCreated: 0,
            tasksCompleted: 0,
            eventsCreated: null,
            projectsCreated: null,
            productionsCreated: null,
            campaignsCreated: null,
          })),
        };
      const tasks: TaskReadScope =
        scope === "organization"
          ? { kind: "organization" }
          : scope === "department"
            ? { kind: "department", departmentId: departmentId! }
            : { kind: "assignee", userId };
      const owner = departmentId ?? undefined;
      // A member's view is their own tasks; events, projects, productions
      // and campaigns are not theirs to count. Projects have no owning
      // department, so only the organization view counts them.
      const none = Promise.resolve(null);
      const [
        counts,
        created,
        completed,
        events,
        projects,
        productions,
        campaigns,
      ] = await Promise.all([
        this.tasks.scoped(tasks, period, new Date(meta.asOf)),
        this.tasks.creation(period, tasks),
        this.tasks.completions(period, tasks),
        scope === "self" ? none : this.events.creation(period, owner),
        scope === "organization" ? this.projects.creation(period) : none,
        scope === "self" ? none : this.productions.creation(period, owner),
        scope === "self" ? none : this.campaigns.creation(period, owner),
      ]);
      const at = (
        rows: { month: string; total: number }[] | null,
        month: string,
      ) =>
        rows === null
          ? null
          : (rows.find((row) => row.month === month)?.total ?? 0);
      return {
        ...base,
        counts,
        months: months.map((month) => ({
          month,
          tasksCreated: at(created, month)!,
          tasksCompleted: at(completed, month)!,
          eventsCreated: at(events, month),
          projectsCreated: at(projects, month),
          productionsCreated: at(productions, month),
          campaignsCreated: at(campaigns, month),
        })),
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // Never turn a failed projection into successful zero counts.
      throw analyticsUnavailable();
    }
  }
}
