import { Injectable } from "@nestjs/common";

import {
  APP_CALENDAR_TIME_ZONE,
  localDayStartUtc,
} from "../analytics/analytics.policy.js";
import { PermissionsService } from "../common/security/permissions.service.js";
import { AuditWriterService } from "../audit/audit-writer.service.js";
import { permissionDenied } from "../common/security/security.errors.js";
import {
  platformRole,
  type PlatformRole,
} from "../common/security/department-access.policy.js";
import { isEligibleExplicitRecipient } from "../tasks/tasks-report-to.domain.js";
import {
  canReviewReport,
  eligibleReportRecipients,
  resolveReportRecipient,
  type ReportRecipientContext,
} from "./reports-recipient.domain.js";
import {
  AuditActorKind,
  AuditOutcome,
  type Prisma,
  type ReportType,
} from "../generated/prisma/client.js";
import { WorkspacesService } from "../workspaces/workspaces.service.js";
import { CampaignsService } from "../campaigns/campaigns.service.js";
import { EventsReportFactsQuery } from "../events/events-report-facts.query.js";
import { ExpensesReportFactsQuery } from "../expenses/expenses-report-facts.query.js";
import { ProjectsReportFactsQuery } from "../projects/projects-report-facts.query.js";
import { TasksReportFactsQuery } from "../tasks/tasks-report-facts.query.js";
import type {
  CreateReportDto,
  ReviewReportDto,
  UpdateReportDto,
} from "./dto/report-input.dto.js";
import type { ListReportsQueryDto } from "./dto/list-reports-query.dto.js";
import type { ReportsSummaryQueryDto } from "./dto/reports-summary-query.dto.js";
import {
  buildReportsSummary,
  summaryWindow,
} from "./reports-summary.domain.js";
import {
  ReportsRepository,
  type ReportRecord,
  type ReportVisibility,
  type ReportWrite,
} from "./infrastructure/reports.repository.js";
import type {
  PaginatedReportsResponse,
  ReportDetailResponse,
  ReportEligibleRecipientsResponse,
  ReportResponse,
  ReportsSummaryResponse,
} from "./reports.contracts.js";
import {
  reportCampaignRequired,
  reportInvalidRange,
  reportInvalidTransition,
  reportNotFound,
  reportRecipientInvalid,
  reportRecipientNotDesignated,
  reportRecipientRequired,
  reportSourceInvalid,
  reportWorkspaceNotFound,
} from "./reports.errors.js";
import {
  canEdit,
  parsePeriod,
  SECTION_KEYS,
  type Sections,
  validateSections,
  validateSubmission,
} from "./reports.policy.js";

function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toResponse(report: ReportRecord): ReportResponse {
  return {
    reportToId: report.reportToId,
    reportTo: report.reportTo,
    author: report.author,
    sources: report.sources.map(({ sourceReport }) => ({
      id: sourceReport.id,
      title: sourceReport.title,
      status: sourceReport.status,
      type: sourceReport.type,
      periodStart: dateOnly(sourceReport.periodStart),
      periodEnd: dateOnly(sourceReport.periodEnd),
      authorId: sourceReport.authorId,
      author: sourceReport.author,
      departmentId: sourceReport.departmentId,
    })),
    id: report.id,
    type: report.type,
    title: report.title,
    periodStart: dateOnly(report.periodStart),
    periodEnd: dateOnly(report.periodEnd),
    authorId: report.authorId,
    departmentId: report.departmentId,
    status: report.status,
    description: report.description,
    problemsEncountered: report.problemsEncountered,
    nextDayPlan: report.nextDayPlan,
    departmentActivities: report.departmentActivities,
    majorAchievements: report.majorAchievements,
    challenges: report.challenges,
    nextWeekPlan: report.nextWeekPlan,
    departmentPerformance: report.departmentPerformance,
    employeePerformance: report.employeePerformance,
    lessonsLearned: report.lessonsLearned,
    recommendations: report.recommendations,
    submittedAt: report.submittedAt?.toISOString() ?? null,
    reviewedAt: report.reviewedAt?.toISOString() ?? null,
    reviewerId: report.reviewerId,
    workspaceIds: report.workspaces.map((link) => link.workspaceId),
    reviews: report.reviews.map((review) => ({
      id: review.id,
      reviewerId: review.reviewerId,
      outcome: review.outcome,
      note: review.note,
      reviewedAt: review.reviewedAt.toISOString(),
    })),
    createdAt: report.createdAt.toISOString(),
    updatedAt: report.updatedAt.toISOString(),
  };
}

function sectionsFrom(
  report: ReportRecord | CreateReportDto | UpdateReportDto,
): Sections {
  const sections: Sections = {};
  for (const key of SECTION_KEYS) {
    const value = report[key];
    if (value !== undefined) sections[key] = value;
  }
  return sections;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly repo: ReportsRepository,
    private readonly permissions: PermissionsService,
    private readonly workspaces: WorkspacesService,
    private readonly audit: AuditWriterService,
    private readonly taskFacts: TasksReportFactsQuery,
    private readonly projectFacts: ProjectsReportFactsQuery,
    private readonly eventFacts: EventsReportFactsQuery,
    private readonly expenseFacts: ExpensesReportFactsQuery,
    private readonly campaigns: CampaignsService,
  ) {}

  private async actorRole(userId: string): Promise<PlatformRole | null> {
    return (await this.permissions.getAccessContext(userId)).role;
  }

  private async recipientContext(
    authorRole: PlatformRole | null,
    departmentId: string | null,
  ): Promise<ReportRecipientContext> {
    const routing = await this.repo.getDepartmentRouting(departmentId);
    return {
      authorRole,
      departmentManagerId: routing.managerId,
      overseeingManagerId: routing.overseeingManagerId,
      // Any active Admin is eligible, whatever department their profile names.
      activeAdminIds:
        authorRole === "DEPARTMENT_MEMBER" ||
        authorRole === "DEPARTMENT_MANAGER"
          ? await this.repo.listActiveAdminIds()
          : [],
      activeSuperAdminIds:
        authorRole === "ADMIN" ? await this.repo.listActiveSuperAdminIds() : [],
    };
  }

  /** Who the caller may submit a report to (their own department's routing). */
  async eligibleRecipients(
    userId: string,
    departmentId?: string,
  ): Promise<ReportEligibleRecipientsResponse> {
    const role = await this.actorRole(userId);
    const department =
      departmentId ?? (await this.repo.findUserDepartmentId(userId));
    const ids = eligibleReportRecipients(
      await this.recipientContext(role, department),
    );
    const people = await this.repo.listRecipients(ids);
    return {
      items: people.flatMap(({ roleName, roleIsSystem, ...person }) => {
        const platform =
          roleIsSystem && roleName ? platformRole(roleName) : null;
        return platform === "DEPARTMENT_MANAGER" ||
          platform === "ADMIN" ||
          platform === "SUPER_ADMIN"
          ? [{ ...person, role: platform }]
          : [];
      }),
    };
  }

  /** Super Admin re-routes a submitted, not-yet-reviewed report. */
  async setRecipient(
    userId: string,
    id: string,
    reportToId: string,
    requestId: string,
  ): Promise<ReportResponse> {
    if ((await this.actorRole(userId)) !== "SUPER_ADMIN")
      throw permissionDenied();
    const report = await this.load(userId, id, "report.review");
    if (report.status !== "SUBMITTED") throw reportInvalidTransition();
    const candidate = await this.repo.findRecipientUser(reportToId);
    if (
      !candidate ||
      !isEligibleExplicitRecipient(
        {
          id: candidate.id,
          active: candidate.active,
          role:
            candidate.roleIsSystem && candidate.roleName
              ? platformRole(candidate.roleName)
              : null,
          departmentId: candidate.departmentId,
        },
        report.departmentId,
      ) ||
      candidate.id === report.authorId
    ) {
      throw reportRecipientInvalid();
    }
    return toResponse(
      await this.repo.setRecipient(id, reportToId, userId, requestId),
    );
  }

  private async visibility(
    userId: string,
    key: string,
  ): Promise<ReportVisibility> {
    const grants = await this.permissions.getEffectiveGrants(userId);
    const organization = grants.some(
      (g) => g.permissionKey === key && g.scope === "ORGANIZATION",
    );
    const department = grants.some(
      (g) => g.permissionKey === key && g.scope === "DEPARTMENT",
    );
    const self = grants.some(
      (g) => g.permissionKey === key && g.scope === "SELF",
    );
    if (!organization && !department && !self) throw permissionDenied();
    const departmentId = department
      ? await this.repo.findUserDepartmentId(userId)
      : null;
    // Read-only oversight (EVE-229): reading, and loading a report to review
    // it. `canReviewReport` still limits the review decision to the
    // recipient, so an overseeing manager reviews only reports sent to them.
    const overseenDepartmentIds = organization
      ? []
      : await this.permissions.overseenDepartmentIdsFor(userId, key);
    // An Admin reads organization-wide, except a report routed through another
    // Admin or Super Admin: only the named recipient (and Super Admin) see it.
    const adminUserId =
      organization && (await this.actorRole(userId)) === "ADMIN"
        ? userId
        : undefined;
    return {
      viewerId: userId,
      organization,
      ...(adminUserId ? { adminUserId } : {}),
      ...(departmentId ? { departmentId } : {}),
      ...(overseenDepartmentIds.length > 0 ? { overseenDepartmentIds } : {}),
      ...(self ? { selfUserId: userId } : {}),
    };
  }

  private authorized(
    report: ReportRecord,
    visibility: ReportVisibility,
  ): boolean {
    // A draft belongs to its author until it is submitted.
    if (report.status === "DRAFT" && report.authorId !== visibility.viewerId)
      return false;
    return (
      visibility.organization ||
      (!!visibility.departmentId &&
        report.departmentId === visibility.departmentId) ||
      (!!report.departmentId &&
        (visibility.overseenDepartmentIds ?? []).includes(
          report.departmentId,
        )) ||
      (!!visibility.selfUserId && report.authorId === visibility.selfUserId)
    );
  }

  private async load(
    userId: string,
    id: string,
    key: string,
  ): Promise<ReportRecord> {
    const visibility = await this.visibility(userId, key);
    const report = await this.repo.findById(id);
    if (!report) {
      if (!visibility.organization) throw permissionDenied();
      throw reportNotFound();
    }
    if (!this.authorized(report, visibility)) throw permissionDenied();
    if (
      visibility.adminUserId &&
      !(await this.repo.isVisible(report.id, visibility))
    )
      throw permissionDenied();
    return report;
  }

  private async checkWorkspaces(userId: string, ids: string[]): Promise<void> {
    for (const id of ids) {
      try {
        await this.workspaces.get(userId, id);
      } catch (error) {
        if (error instanceof Error && error.name === "NotFoundException")
          throw reportWorkspaceNotFound();
        throw error;
      }
    }
  }

  /** EVE-234: a completion report links exactly one campaign workspace, and
   * the author must be able to read that campaign. The campaign check is
   * department-aware (CampaignsService), so a Promotion manager can link
   * their own department's campaign. */
  private async checkCompletionCampaign(
    userId: string,
    ids: string[],
  ): Promise<void> {
    if (ids.length !== 1) throw reportCampaignRequired();
    const campaignId = await this.repo.findCampaignIdByWorkspace(ids[0]!);
    if (!campaignId) throw reportCampaignRequired();
    try {
      await this.campaigns.get(userId, campaignId);
    } catch (error) {
      if (error instanceof Error && error.name === "NotFoundException")
        throw reportWorkspaceNotFound();
      throw error;
    }
  }

  private async writeData(
    userId: string,
    input: CreateReportDto | UpdateReportDto,
    existing?: ReportRecord,
  ): Promise<ReportWrite> {
    const type = (input.type ?? existing?.type) as ReportType;
    const start =
      input.periodStart ?? (existing ? dateOnly(existing.periodStart) : "");
    const end =
      input.periodEnd ?? (existing ? dateOnly(existing.periodEnd) : "");
    const { from, to } = parsePeriod(type, start, end);
    const departmentId =
      input.departmentId ??
      (existing
        ? existing.departmentId
        : await this.repo.findUserDepartmentId(userId));
    const visibility = await this.visibility(userId, "report.create");
    if (
      !visibility.organization &&
      !(
        (visibility.departmentId && departmentId === visibility.departmentId) ||
        (visibility.selfUserId === userId &&
          (departmentId === (await this.repo.findUserDepartmentId(userId)) ||
            (existing?.authorId === userId &&
              departmentId === existing.departmentId)))
      )
    )
      throw permissionDenied();
    if (departmentId && !(await this.repo.departmentExists(departmentId)))
      throw permissionDenied();
    const workspaceIds =
      input.workspaceIds ??
      existing?.workspaces.map((link) => link.workspaceId) ??
      [];
    if (type === "CAMPAIGN_COMPLETION")
      await this.checkCompletionCampaign(userId, workspaceIds);
    else await this.checkWorkspaces(userId, workspaceIds);
    const sections: Sections = {
      ...(existing && existing.type === type
        ? sectionsFrom(existing)
        : Object.fromEntries(SECTION_KEYS.map((key) => [key, null]))),
      ...sectionsFrom(input),
    };
    validateSections(type, sections);
    let sourceReportIds: string[] | undefined;
    if (input.sourceReportIds !== undefined) {
      sourceReportIds = input.sourceReportIds;
      if (sourceReportIds.length) {
        if ((await this.actorRole(userId)) !== "ADMIN")
          throw permissionDenied();
        const found = await this.repo.findSourceCandidates(sourceReportIds);
        const valid =
          found.length === sourceReportIds.length &&
          found.every(
            (source) =>
              source.status === "REVIEWED" &&
              source.id !== existing?.id &&
              source.authorRoleIsSystem &&
              source.authorRoleName !== null &&
              platformRole(source.authorRoleName) === "DEPARTMENT_MANAGER",
          );
        if (!valid) throw reportSourceInvalid();
      }
    }
    const description =
      input.description !== undefined
        ? input.description.trim()
        : (existing?.description ?? null);
    return {
      type,
      title: (input.title ?? existing?.title ?? "").trim(),
      description,
      periodStart: from,
      periodEnd: to,
      departmentId: departmentId ?? null,
      workspaceIds,
      sections,
      ...(sourceReportIds !== undefined ? { sourceReportIds } : {}),
    };
  }

  async list(
    userId: string,
    query: ListReportsQueryDto,
  ): Promise<PaginatedReportsResponse> {
    const visibility = await this.visibility(userId, "report.read");
    let periodFrom: Date | undefined;
    let periodTo: Date | undefined;
    if (query.periodFrom) periodFrom = parseDate(query.periodFrom);
    if (query.periodTo) periodTo = parseDate(query.periodTo);
    if (!!periodFrom !== !!periodTo) throw reportInvalidRange();
    if (
      periodFrom &&
      periodTo &&
      (periodTo < periodFrom ||
        periodTo.getTime() - periodFrom.getTime() > 366 * 86_400_000)
    )
      throw reportInvalidRange();
    if (!!query.from !== !!query.to) throw reportInvalidRange();
    const activity =
      query.from && query.to ? summaryWindow(query.from, query.to) : null;
    if (query.from && !activity) throw reportInvalidRange();
    const result = await this.repo.list({
      visibility,
      ...(activity
        ? { activity: { from: activity.start, to: activity.endExclusive } }
        : {}),
      ...(query.statuses?.length ? { statuses: query.statuses } : {}),
      ...(query.q ? { search: query.q } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.authorId ? { authorId: query.authorId } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
      ...(query.toMe ? { reportToId: userId } : {}),
      ...(periodFrom ? { periodFrom } : {}),
      ...(periodTo ? { periodTo } : {}),
      page: query.page,
      pageSize: query.pageSize,
    });
    return {
      items: result.items.map(toResponse),
      page: query.page,
      pageSize: query.pageSize,
      total: result.total,
    };
  }

  /**
   * Reports dashboard summary over the reports the caller may read - the same
   * visibility as `list` - for an EAT date range and an optional department.
   */
  async summary(
    userId: string,
    query: ReportsSummaryQueryDto,
  ): Promise<ReportsSummaryResponse> {
    const visibility = await this.visibility(userId, "report.read");
    const window = summaryWindow(query.from, query.to);
    if (!window) throw reportInvalidRange();
    const rows = await this.repo.summaryRows({
      visibility,
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      from: window.previousStart,
      to: window.endExclusive,
    });
    const summary = buildReportsSummary(window, rows);
    // Filter options: every department at organization scope; otherwise the
    // caller's own and overseen departments, never another department's name.
    const own = visibility.organization
      ? []
      : [
          ...(visibility.departmentId ? [visibility.departmentId] : []),
          ...(visibility.overseenDepartmentIds ?? []),
        ];
    if (!visibility.organization && visibility.selfUserId) {
      const ownDepartment = await this.repo.findUserDepartmentId(userId);
      if (ownDepartment) own.push(ownDepartment);
    }
    const known = await this.repo.departmentNames(
      visibility.organization
        ? "all"
        : [
            ...new Set([
              ...own,
              ...summary.byDepartment.map((entry) => entry.departmentId),
            ]),
          ],
    );
    const names = new Map(known.map((entry) => [entry.id, entry.name]));
    const options = visibility.organization
      ? known
      : known.filter((entry) => own.includes(entry.id));
    return {
      ...summary,
      byDepartment: summary.byDepartment.map((entry) => ({
        ...entry,
        name: names.get(entry.departmentId) ?? "Unknown department",
      })),
      departments: options,
      asOf: new Date().toISOString(),
    };
  }

  async get(userId: string, id: string): Promise<ReportDetailResponse> {
    const report = await this.load(userId, id, "report.read");
    const asOf = new Date();
    // Report periods are Addis Ababa calendar days. The stored dates are
    // midnight UTC, so the task window starts at local midnight in that zone.
    const windowStart = localDayStartUtc(
      dateOnly(report.periodStart),
      APP_CALENDAR_TIME_ZONE,
    );
    const endExclusive = localDayStartUtc(
      dateOnly(new Date(report.periodEnd.getTime() + 86_400_000)),
      APP_CALENDAR_TIME_ZONE,
    );
    // A post-event report's event is the workspace it links, resolved
    // live through the existing ReportWorkspace join - never a stored
    // snapshot (EOM-01).
    const eventWorkspaceId =
      report.type === "POST_EVENT"
        ? (report.workspaces[0]?.workspaceId ?? null)
        : null;
    const [tasks, projects, event, expense] = await Promise.all([
      this.taskFacts.forAuthor(
        report.authorId,
        windowStart,
        endExclusive,
        asOf,
      ),
      report.type === "MONTHLY"
        ? this.projectFacts.forAuthor(report.authorId)
        : Promise.resolve(null),
      eventWorkspaceId
        ? this.eventFacts.forWorkspace(eventWorkspaceId)
        : Promise.resolve(null),
      eventWorkspaceId
        ? this.expenseFacts.forWorkspace(eventWorkspaceId)
        : Promise.resolve(null),
    ]);
    return {
      ...toResponse(report),
      facts: {
        asOf: asOf.toISOString(),
        completedTasksInPeriod: tasks.completedInPeriod,
        inProgressTasksNow: tasks.inProgressNow,
        pendingTasksNow: tasks.pendingNow,
        overdueTasksNow: tasks.overdueNow,
        totalProjectsNow: projects?.totalNow ?? null,
        completedProjectsNow: projects?.completedNow ?? null,
        activeProjectsNow: projects?.activeNow ?? null,
        eventTotalTasksNow: event?.totalTasksNow ?? null,
        eventCompletedTasksNow: event?.completedTasksNow ?? null,
        eventIncompleteTasksNow: event?.incompleteTasksNow ?? null,
        eventPlannedAmount: expense?.plannedAmount ?? null,
        eventBudgetCurrency: expense?.currency ?? null,
        eventActualApproved: expense?.actualApproved ?? null,
        eventActualPending: expense?.actualPending ?? null,
      },
    };
  }

  async create(
    userId: string,
    input: CreateReportDto,
  ): Promise<ReportResponse> {
    const data = await this.writeData(userId, input);
    return toResponse(await this.repo.create(userId, data));
  }

  async update(
    userId: string,
    id: string,
    input: UpdateReportDto,
  ): Promise<ReportResponse> {
    const report = await this.load(userId, id, "report.create");
    if (report.authorId !== userId) throw permissionDenied();
    if (!canEdit(report.status)) throw reportInvalidTransition();
    const data = await this.writeData(userId, input, report);
    return toResponse(await this.repo.updateDraft(id, report.updatedAt, data));
  }

  async submit(
    userId: string,
    id: string,
    requestId: string,
    explicitReportToId?: string,
  ): Promise<ReportResponse> {
    const report = await this.load(userId, id, "report.submit");
    if (report.authorId !== userId) throw permissionDenied();
    if (report.status !== "DRAFT") throw reportInvalidTransition();
    validateSubmission(report.type, sectionsFrom(report));
    const department =
      report.departmentId ?? (await this.repo.findUserDepartmentId(userId));
    const resolution = resolveReportRecipient(
      await this.recipientContext(await this.actorRole(userId), department),
      explicitReportToId,
    );
    if (!resolution.ok) {
      if (resolution.reason === "not_designated")
        throw reportRecipientNotDesignated();
      if (resolution.reason === "selection_required")
        throw reportRecipientRequired();
      throw reportRecipientInvalid();
    }
    return toResponse(
      await this.repo.submit(
        id,
        report.updatedAt,
        userId,
        requestId,
        resolution.reportToId,
      ),
    );
  }

  /** Optional: marks a submitted report "Under Review" before the final
   * decision (EOM-01). Every report type may still go straight from
   * SUBMITTED to review() without ever calling this. */
  async startReview(
    userId: string,
    id: string,
    requestId: string,
  ): Promise<ReportResponse> {
    const report = await this.load(userId, id, "report.review");
    if (report.status !== "SUBMITTED") throw reportInvalidTransition();
    if (report.authorId === userId) throw permissionDenied();
    if (
      !canReviewReport({
        actorId: userId,
        actorRole: await this.actorRole(userId),
        reportToId: report.reportToId,
      })
    )
      throw permissionDenied();
    return toResponse(
      await this.repo.startReview(id, report.updatedAt, userId, requestId),
    );
  }

  async review(
    userId: string,
    id: string,
    input: ReviewReportDto,
    requestId: string,
  ): Promise<ReportResponse> {
    const report = await this.load(userId, id, "report.review");
    if (report.status !== "SUBMITTED" && report.status !== "UNDER_REVIEW")
      throw reportInvalidTransition();
    if (report.authorId === userId) throw permissionDenied();
    if (
      !canReviewReport({
        actorId: userId,
        actorRole: await this.actorRole(userId),
        reportToId: report.reportToId,
      })
    )
      throw permissionDenied();
    return toResponse(
      await this.repo.review(
        id,
        report.updatedAt,
        userId,
        input.outcome,
        requestId,
        input.note,
      ),
    );
  }

  /** Internal authorization boundary reused by the explicit report-file
   * surface (mirrors `ExpensesService.authorize`). */
  async authorize(
    actingUserId: string,
    reportId: string,
    permissionKey: string,
  ): Promise<ReportRecord> {
    return this.load(actingUserId, reportId, permissionKey);
  }

  /** Rechecks report attachment scope while the shared unit of work is open
   * (mirrors `ExpensesService.lockAttachmentFinalization`). */
  async lockAttachmentFinalization(
    tx: Prisma.TransactionClient,
    input: { actingUserId: string; reportId: string },
  ): Promise<void> {
    const visibility = await this.visibility(
      input.actingUserId,
      "report.attachment.create",
    );
    const access = await this.repo.lockAttachmentAccess(
      tx,
      input.reportId,
      visibility,
    );
    if (access === "forbidden" || access === "not_found") {
      if (access === "forbidden" || !visibility.organization)
        throw permissionDenied();
      throw reportNotFound();
    }
  }

  /** Persists only the report-owned attachment association. */
  async recordAttachment(
    tx: Prisma.TransactionClient,
    input: { actingUserId: string; reportId: string; fileId: string },
  ): Promise<void> {
    await this.repo.createAttachment(tx, {
      attachedById: input.actingUserId,
      reportId: input.reportId,
      fileId: input.fileId,
    });
  }

  async listAttachmentFileIds(
    actingUserId: string,
    reportId: string,
    pageNumber: number,
    pageSize: number,
  ): Promise<{ fileIds: string[]; total: number }> {
    await this.authorize(actingUserId, reportId, "report.read");
    return this.repo.listAttachmentFileIds(reportId, pageNumber, pageSize);
  }

  async readAttachmentContext(
    actingUserId: string,
    reportId: string,
    fileId: string,
  ): Promise<Record<string, never> | null> {
    await this.authorize(actingUserId, reportId, "report.read");
    return (await this.repo.hasAttachment(reportId, fileId)) ? {} : null;
  }

  async export(userId: string, id: string, requestId: string): Promise<string> {
    const report = await this.get(userId, id);
    await this.audit.record({
      action: "report.exported",
      actorKind: AuditActorKind.USER,
      actorUserId: userId,
      requestId,
      resourceType: "report",
      resourceId: id,
      outcome: AuditOutcome.SUCCEEDED,
    });
    return JSON.stringify(report, null, 2);
  }
}

function parseDate(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || dateOnly(date) !== value)
    throw reportInvalidRange();
  return date;
}
