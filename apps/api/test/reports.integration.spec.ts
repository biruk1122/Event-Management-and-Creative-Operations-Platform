import { PrismaPg } from "@prisma/adapter-pg";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FILE_SCANNER } from "../src/file-management/file-scanner.js";
import { FILE_OBJECT_STORAGE } from "../src/file-management/storage/object-storage.js";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { seedRbac } from "../src/rbac/seed-rbac.js";
import {
  createIsolatedDatabase,
  type IsolatedDatabase,
} from "./support/database.js";

const PASSWORD = "correct horse battery staple";
interface Principal {
  id: string;
  cookies: string[];
  csrfToken: string;
}
interface ReportBody {
  id: string;
  authorId: string;
  status: string;
  reviews: Array<{ outcome: string }>;
}
function body<T>(response: request.Response): T {
  return response.body as T;
}
function cookies(response: request.Response): string[] {
  const value: unknown = response.headers["set-cookie"];
  return Array.isArray(value) ? (value as string[]) : [];
}

interface StoredObject {
  bytes: Buffer;
  sizeBytes: number;
}

class ReportFileStorage {
  readonly objects = new Map<string, StoredObject>();

  createUploadGrant(input: { key: string; mediaType: string }) {
    this.objects.set(input.key, {
      bytes: Buffer.from("report attachment contents"),
      sizeBytes: Buffer.byteLength("report attachment contents"),
    });
    return Promise.resolve({
      fields: { "Content-Type": input.mediaType, key: input.key },
      url: "https://storage.test/upload",
    });
  }

  readObject(key: string): Promise<StoredObject | null> {
    return Promise.resolve(this.objects.get(key) ?? null);
  }

  createDownloadGrant() {
    return Promise.resolve({
      expiresAt: new Date("2030-01-01T00:05:00.000Z"),
      url: "https://storage.test/download",
    });
  }

  deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }
}

describe("report API", () => {
  let database: IsolatedDatabase;
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let http: ReturnType<NestExpressApplication["getHttpServer"]>;
  let manager: Principal;
  let admin: Principal;
  let reviewer: Principal;
  let member: Principal;
  let outsider: Principal;
  let departmentId: string;

  beforeAll(async () => {
    database = await createIsolatedDatabase();
    process.env.DATABASE_URL = database.url;
    process.env.NODE_ENV = "test";
    process.env.AUTH_ACCESS_TOKEN_SECRET ??=
      "reports-access-token-secret-at-least-32-characters";
    process.env.AUTH_REFRESH_TOKEN_SECRET ??=
      "reports-refresh-token-secret-at-least-32-characters";
    process.env.AUTH_LOGIN_RATE_LIMIT_MAX = "10000";
    process.env.API_RATE_LIMIT_MAX = "100000";
    process.env.FILE_SCANNER_MODE = "test";

    prisma = new PrismaClient({
      adapter: new PrismaPg(
        { connectionString: database.url },
        { schema: database.schema },
      ),
    });
    await seedRbac(prisma);
    const [
      { Test },
      { AppModule },
      { configureApplication },
      { PasswordHasher },
    ] = await Promise.all([
      import("@nestjs/testing"),
      import("../src/app.module.js"),
      import("../src/app.setup.js"),
      import("../src/auth/domain/password-hasher.js"),
    ]);
    const hash = await new PasswordHasher().hash(PASSWORD);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FILE_OBJECT_STORAGE)
      .useValue(new ReportFileStorage())
      .overrideProvider(FILE_SCANNER)
      .useValue({ scan: () => Promise.resolve("clean") })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApplication(app);
    await app.init();
    http = app.getHttpServer();

    const department = await prisma.department.create({
      data: { name: "Production" },
    });
    const other = await prisma.department.create({
      data: { name: "Marketing" },
    });
    departmentId = department.id;
    async function principal(
      email: string,
      roleName: string,
      userDepartmentId?: string,
    ): Promise<Principal> {
      const role = await prisma.role.findUniqueOrThrow({
        where: { name: roleName },
      });
      const user = await prisma.user.create({
        data: {
          email,
          ...(userDepartmentId ? { departmentId: userDepartmentId } : {}),
          credential: { create: { passwordHash: hash } },
          roleAssignment: { create: { roleId: role.id } },
        },
      });
      const response = await request(http)
        .post("/api/v1/auth/login")
        .send({ email, password: PASSWORD });
      expect(response.status).toBe(200);
      const jar = cookies(response);
      const csrfToken = jar
        .find((value) => value.startsWith("csrf_token="))
        ?.split(";")[0]
        ?.split("=")[1];
      if (!csrfToken) throw new Error("missing CSRF token");
      return { id: user.id, cookies: jar, csrfToken };
    }
    manager = await principal(
      "manager@reports.test",
      "Department Manager",
      department.id,
    );
    admin = await principal("admin@reports.test", "Admin");
    reviewer = await principal("reviewer@reports.test", "Super Admin");
    member = await principal(
      "member@reports.test",
      "Department Member",
      department.id,
    );
    outsider = await principal(
      "outsider@reports.test",
      "Department Member",
      other.id,
    );
    // Members report to their department's manager; submit resolves it from
    // the department record, so the manager must be assigned.
    await prisma.department.update({
      where: { id: department.id },
      data: { managerId: manager.id },
    });
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await database?.drop();
  });

  function as(
    principal: Principal,
    method: "get" | "post" | "patch",
    path: string,
  ) {
    const call = request(http)[method](path).set("Cookie", principal.cookies);
    return method === "get"
      ? call
      : call.set("x-csrf-token", principal.csrfToken);
  }

  it("enforces author, period, review, export, and scoped access", async () => {
    const invalid = await as(member, "post", "/api/v1/reports").send({
      type: "WEEKLY",
      title: "Bad period",
      periodStart: "2026-09-01",
      periodEnd: "2026-09-08",
    });
    expect(invalid.status).toBe(400);
    expect(body<{ code: string }>(invalid).code).toBe("REPORT_INVALID_PERIOD");

    const created = await as(member, "post", "/api/v1/reports").send({
      type: "DAILY",
      title: "Daily activity",
      periodStart: "2026-09-30",
      periodEnd: "2026-09-30",
    });
    expect(created.status).toBe(201);
    const report = body<ReportBody>(created);
    expect(report).toMatchObject({ authorId: member.id, status: "DRAFT" });
    const path = `/api/v1/reports/${report.id}`;
    const completed = await prisma.task.create({
      data: {
        title: "Completed report work",
        createdById: member.id,
        departmentId,
        status: "COMPLETED",
      },
    });
    await prisma.taskActivity.create({
      data: {
        taskId: completed.id,
        actorId: member.id,
        type: "STATUS_CHANGED",
        details: { from: "IN_PROGRESS", to: "COMPLETED" },
        occurredAt: new Date("2026-09-30T11:00:00.000Z"),
      },
    });
    await prisma.task.create({
      data: {
        title: "Ongoing report work",
        createdById: member.id,
        departmentId,
        status: "IN_PROGRESS",
        dueAt: new Date("2026-09-29T10:00:00.000Z"),
      },
    });
    const detail = await as(member, "get", path);
    expect(
      body<{
        facts: {
          completedTasksInPeriod: number;
          inProgressTasksNow: number;
          pendingTasksNow: number;
          overdueTasksNow: number;
        };
      }>(detail).facts,
    ).toMatchObject({
      completedTasksInPeriod: 1,
      inProgressTasksNow: 1,
      pendingTasksNow: 1,
      overdueTasksNow: 1,
    });
    expect((await as(outsider, "get", path)).status).toBe(403);
    // A draft is its author's alone: no scope, however wide, reads it.
    expect((await as(manager, "get", path)).status).toBe(403);
    expect((await as(reviewer, "get", path)).status).toBe(403);

    const incomplete = await as(member, "post", `${path}/submit`);
    expect(incomplete.status).toBe(400);
    expect(body<{ code: string }>(incomplete).code).toBe(
      "REPORT_INVALID_SECTIONS",
    );

    const edited = await as(member, "patch", path).send({
      problemsEncountered: "None",
      nextDayPlan: "Prepare venue",
    });
    expect(edited.status).toBe(200);
    const submitted = await as(member, "post", `${path}/submit`).send({
      reportToId: manager.id,
    });
    expect(body<ReportBody>(submitted).status).toBe("SUBMITTED");
    // Submitted, it reaches the chosen reviewer.
    expect((await as(manager, "get", path)).status).toBe(200);
    expect(
      (
        await as(outsider, "post", `${path}/reviews`).send({
          outcome: "REVIEWED",
        })
      ).status,
    ).toBe(403);
    // Sent to the manager, it is not Super Admin's to read or review.
    expect((await as(reviewer, "get", path)).status).toBe(403);
    const reviewed = await as(manager, "post", `${path}/reviews`).send({
      outcome: "CHANGES_REQUESTED",
      note: "More detail",
    });
    expect(body<ReportBody>(reviewed)).toMatchObject({
      status: "CHANGES_REQUESTED",
      reviews: [{ outcome: "CHANGES_REQUESTED" }],
    });
    expect(
      (
        await as(member, "post", `${path}/submit`).send({
          reportToId: manager.id,
        })
      ).status,
    ).toBe(409);

    // Returned, the report stays readable by its reviewer and editable by
    // its author.
    expect((await as(manager, "get", path)).status).toBe(200);
    expect(
      (
        await as(member, "patch", path).send({
          nextDayPlan: "Prepare updated venue",
        })
      ).status,
    ).toBe(200);
    // Revising makes it a draft again, back in the author's hands only.
    expect((await as(manager, "get", path)).status).toBe(403);
    expect(
      (
        await as(member, "post", `${path}/submit`).send({
          reportToId: manager.id,
        })
      ).status,
    ).toBe(200);
    expect((await as(manager, "get", path)).status).toBe(200);
    expect(
      body<ReportBody>(
        await as(manager, "post", `${path}/reviews`).send({
          outcome: "REVIEWED",
        }),
      ).status,
    ).toBe("REVIEWED");
    expect(
      (await as(member, "patch", path).send({ title: "Too late" })).status,
    ).toBe(409);

    const exported = await as(member, "get", `${path}/export`);
    expect(exported.status).toBe(200);
    expect(body<{ id: string }>(exported).id).toBe(report.id);
    expect(
      await prisma.auditRecord.count({
        where: { action: "report.exported", resourceId: report.id },
      }),
    ).toBe(1);
    expect(
      await prisma.auditRecord.count({
        where: { action: "report.submitted", resourceId: report.id },
      }),
    ).toBe(2);
    // Submission and review both notify (ADR 0001 §1): each durably appends
    // its own outbox event rather than relying on the audit trail alone.
    expect(
      await prisma.outboxEvent.count({
        where: { name: "report.submitted", resourceId: report.id },
      }),
    ).toBe(2);
    expect(
      await prisma.outboxEvent.count({
        where: { name: "report.reviewed", resourceId: report.id },
      }),
    ).toBe(2);
    const duplicate = await as(member, "post", "/api/v1/reports").send({
      type: "DAILY",
      title: "Duplicate",
      periodStart: "2026-09-30",
      periodEnd: "2026-09-30",
    });
    expect(duplicate.status).toBe(409);
  });

  it("filters only within the caller's report scope and rejects inverted ranges", async () => {
    const listed = await as(
      manager,
      "get",
      `/api/v1/reports?departmentId=${departmentId}&pageSize=1`,
    );
    expect(listed.status).toBe(200);
    expect(body<{ total: number; items: ReportBody[] }>(listed).total).toBe(1);
    const invalid = await as(
      manager,
      "get",
      "/api/v1/reports?periodFrom=2026-09-30&periodTo=2026-09-01",
    );
    expect(invalid.status).toBe(400);
    expect(body<{ code: string }>(invalid).code).toBe("REPORT_INVALID_RANGE");
  });

  it("derives monthly project counts from the Projects owner", async () => {
    const workspace = await prisma.workspace.create({
      data: { kind: "PROJECT", managerId: member.id },
    });
    await prisma.project.create({
      data: {
        workspaceId: workspace.id,
        name: "Author project",
        createdById: member.id,
        status: "ACTIVE",
      },
    });
    const created = await as(member, "post", "/api/v1/reports").send({
      type: "MONTHLY",
      title: "September",
      periodStart: "2026-09-01",
      periodEnd: "2026-09-30",
    });
    expect(created.status).toBe(201);
    const detail = await as(
      member,
      "get",
      `/api/v1/reports/${body<ReportBody>(created).id}`,
    );
    expect(
      body<{
        facts: {
          totalProjectsNow: number;
          completedProjectsNow: number;
          activeProjectsNow: number;
        };
      }>(detail).facts,
    ).toMatchObject({
      totalProjectsNow: 1,
      completedProjectsNow: 0,
      activeProjectsNow: 1,
    });
  });

  it("persists and filters authorized workspace links", async () => {
    const workspace = await prisma.workspace.create({
      data: { kind: "EVENT" },
    });
    const created = await as(admin, "post", "/api/v1/reports").send({
      type: "DAILY",
      title: "Workspace-linked",
      periodStart: "2026-09-29",
      periodEnd: "2026-09-29",
      workspaceIds: [workspace.id],
    });
    expect(created.status).toBe(201);
    const reportId = body<ReportBody>(created).id;
    expect(
      body<{ workspaceIds: string[] }>(
        await as(admin, "get", `/api/v1/reports/${reportId}`),
      ).workspaceIds,
    ).toEqual([workspace.id]);
    expect(
      body<{ total: number }>(
        await as(admin, "get", `/api/v1/reports?workspaceId=${workspace.id}`),
      ).total,
    ).toBe(1);
    expect(
      (
        await as(member, "post", "/api/v1/reports").send({
          type: "DAILY",
          title: "Unauthorized link",
          periodStart: "2026-09-29",
          periodEnd: "2026-09-29",
          workspaceIds: [workspace.id],
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await as(admin, "patch", `/api/v1/reports/${reportId}`).send({
          workspaceIds: [],
        })
      ).status,
    ).toBe(200);
    expect(
      body<{ total: number }>(
        await as(admin, "get", `/api/v1/reports?workspaceId=${workspace.id}`),
      ).total,
    ).toBe(0);
  });

  it("saves a description and lets the author attach and read back a file", async () => {
    const created = await as(manager, "post", "/api/v1/reports").send({
      type: "DAILY",
      title: "Daily with a description",
      description: "A quick summary of today's work.",
      periodStart: "2026-10-05",
      periodEnd: "2026-10-05",
    });
    expect(created.status).toBe(201);
    const report = body<{ id: string; description: string | null }>(created);
    expect(report.description).toBe("A quick summary of today's work.");

    const contents = "report attachment contents";
    const intent = await as(
      manager,
      "post",
      `/api/v1/reports/${report.id}/files/upload-intents`,
    ).send({
      filename: "notes.txt",
      mediaType: "text/plain",
      sizeBytes: Buffer.byteLength(contents),
    });
    expect(intent.status).toBe(201);
    const fileId = body<{ id: string }>(intent).id;

    const finalized = await as(
      manager,
      "post",
      `/api/v1/reports/${report.id}/files/${fileId}/finalize`,
    );
    expect(finalized.status).toBe(200);
    expect(body<{ filename: string }>(finalized).filename).toBe("notes.txt");

    const listed = await as(
      manager,
      "get",
      `/api/v1/reports/${report.id}/files`,
    );
    expect(listed.status).toBe(200);
    expect(body<{ items: Array<{ filename: string }> }>(listed).items).toEqual([
      expect.objectContaining({ filename: "notes.txt" }),
    ]);
  });

  it("keeps report attachments out of reach for a caller outside the report's scope", async () => {
    const created = await as(member, "post", "/api/v1/reports").send({
      type: "DAILY",
      title: "Member's own report",
      periodStart: "2026-10-06",
      periodEnd: "2026-10-06",
    });
    expect(created.status).toBe(201);
    const report = body<{ id: string }>(created);

    const deniedIntent = await as(
      outsider,
      "post",
      `/api/v1/reports/${report.id}/files/upload-intents`,
    ).send({
      filename: "notes.txt",
      mediaType: "text/plain",
      sizeBytes: 10,
    });
    expect(deniedIntent.status).toBe(403);

    const deniedList = await as(
      outsider,
      "get",
      `/api/v1/reports/${report.id}/files`,
    );
    expect(deniedList.status).toBe(403);
  });

  it("starts a review on a submitted report and records the decision", async () => {
    const created = await as(member, "post", "/api/v1/reports").send({
      type: "DAILY",
      title: "Review start",
      periodStart: "2026-09-27",
      periodEnd: "2026-09-27",
    });
    expect(created.status).toBe(201);
    const path = `/api/v1/reports/${body<ReportBody>(created).id}`;
    expect(
      (
        await as(member, "patch", path).send({
          problemsEncountered: "None",
          nextDayPlan: "Prepare venue",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await as(member, "post", `${path}/submit`).send({
          reportToId: manager.id,
        })
      ).status,
    ).toBe(200);

    expect((await as(member, "post", `${path}/start-review`)).status).toBe(403);
    const started = await as(manager, "post", `${path}/start-review`);
    expect(started.status).toBe(200);
    expect(body<ReportBody>(started).status).toBe("UNDER_REVIEW");

    const decided = await as(manager, "post", `${path}/reviews`).send({
      outcome: "REVIEWED",
    });
    expect(body<ReportBody>(decided).status).toBe("REVIEWED");
  });

  it("counts a task finished just after Addis Ababa midnight toward that calendar day", async () => {
    // 2026-09-28T22:30Z is 01:30 on 29 September in Addis Ababa (UTC+3).
    const task = await prisma.task.create({
      data: {
        title: "Finished after midnight",
        createdById: member.id,
        departmentId,
        status: "COMPLETED",
      },
    });
    await prisma.taskActivity.create({
      data: {
        taskId: task.id,
        actorId: member.id,
        type: "STATUS_CHANGED",
        details: { from: "IN_PROGRESS", to: "COMPLETED" },
        occurredAt: new Date("2026-09-28T22:30:00.000Z"),
      },
    });
    const created = await as(member, "post", "/api/v1/reports").send({
      type: "DAILY",
      title: "Early morning",
      periodStart: "2026-09-29",
      periodEnd: "2026-09-29",
    });
    expect(created.status).toBe(201);
    const detail = await as(
      member,
      "get",
      `/api/v1/reports/${body<ReportBody>(created).id}`,
    );
    expect(
      body<{ facts: { completedTasksInPeriod: number } }>(detail).facts
        .completedTasksInPeriod,
    ).toBe(1);
  });
  it("summarizes only the reports each caller may read", async () => {
    const outsiderDepartmentId = (
      await prisma.user.findUniqueOrThrow({
        where: { id: outsider.id },
        select: { departmentId: true },
      })
    ).departmentId!;
    // Mid-2025, away from every other test's dates. Submitted on time (same
    // EAT day), late (a day after the period), and a draft created in range.
    const seed = (
      authorId: string,
      dept: string | null,
      day: string,
      submittedAt: string | null,
      status: "DRAFT" | "SUBMITTED" | "REVIEWED",
      reportToId: string | null = null,
    ) =>
      prisma.report.create({
        data: {
          authorId,
          departmentId: dept,
          type: "DAILY",
          title: `Summary ${day}`,
          periodStart: new Date(`${day}T00:00:00.000Z`),
          periodEnd: new Date(`${day}T00:00:00.000Z`),
          status,
          reportToId,
          submittedAt: submittedAt ? new Date(submittedAt) : null,
          // Drafts are dated by creation; give them a mid-2025 one too.
          createdAt: new Date(`${day}T06:00:00.000Z`),
          ...(status === "REVIEWED"
            ? {
                reviewedAt: new Date("2025-06-04T09:00:00.000Z"),
                reviewerId: manager.id,
              }
            : {}),
        },
      });
    await seed(
      member.id,
      departmentId,
      "2025-06-02",
      "2025-06-02T08:00:00.000Z",
      "REVIEWED",
      manager.id,
    );
    await seed(
      member.id,
      departmentId,
      "2025-06-03",
      "2025-06-05T08:00:00.000Z",
      "SUBMITTED",
      manager.id,
    );
    await seed(member.id, departmentId, "2025-06-04", null, "DRAFT");
    await seed(
      outsider.id,
      outsiderDepartmentId,
      "2025-06-02",
      "2025-06-02T08:00:00.000Z",
      "SUBMITTED",
    );
    // An Admin's report, sent up to Super Admin.
    await seed(
      admin.id,
      null,
      "2025-06-02",
      "2025-06-02T08:00:00.000Z",
      "SUBMITTED",
      reviewer.id,
    );

    const path = "/api/v1/reports/summary?from=2025-06-01&to=2025-06-07";
    type Summary = {
      submitted: { current: number };
      onTimeRate: { current: number | null };
      pipeline: Record<string, number>;
      byDepartment: {
        departmentId: string;
        name: string;
        onTimeRate: number;
      }[];
      departments: { id: string }[];
      buckets: unknown[];
    };

    // Super Admin counts only what was sent to them: the Admin's report,
    // not the Members' reports sent to the manager or nobody.
    const superAdmin = body<Summary>(await as(reviewer, "get", path));
    expect(superAdmin.submitted.current).toBe(1);
    expect(superAdmin.pipeline.awaitingReview).toBe(1);
    expect(superAdmin.buckets).toHaveLength(7);
    expect(superAdmin.departments).toEqual([]);
    // The Admin counts their own report, and nothing they were not sent; it
    // waits for Super Admin's decision, not theirs.
    const adminSummary = body<Summary>(await as(admin, "get", path));
    expect(adminSummary.submitted.current).toBe(1);
    expect(adminSummary.pipeline.awaitingReview).toBe(0);

    const managed = await as(manager, "get", path);
    expect(managed.status).toBe(200);
    const scoped = body<Summary>(managed);
    expect(scoped.submitted.current).toBe(2);
    expect(scoped.onTimeRate.current).toBe(50);
    // The member's draft stays out of the manager's counts.
    expect(scoped.pipeline).toEqual({
      draft: 0,
      awaitingReview: 1,
      approved: 1,
      returned: 0,
    });
    // Its author still counts it.
    const authored = body<Summary>(await as(member, "get", path));
    expect(authored.pipeline.draft).toBe(1);
    expect(scoped.byDepartment).toEqual([
      expect.objectContaining({
        departmentId,
        name: "Production",
        onTimeRate: 50,
      }),
    ]);
    expect(scoped.departments.map((d) => d.id)).toEqual([departmentId]);

    // Asking for another department never widens the caller's scope.
    const widened = body<Summary>(
      await as(manager, "get", `${path}&departmentId=${outsiderDepartmentId}`),
    );
    expect(widened.submitted.current).toBe(0);

    const own = body<Summary>(await as(outsider, "get", path));
    expect(own.submitted.current).toBe(1);
    expect(own.departments.map((d) => d.id)).toEqual([outsiderDepartmentId]);
    expect(own.byDepartment.map((d) => d.departmentId)).toEqual([
      outsiderDepartmentId,
    ]);

    // The report list takes the same activity range, before pagination.
    type Listed = { total: number; items: { title: string; status: string }[] };
    const range = "from=2025-06-01&to=2025-06-07";
    const all = body<Listed>(
      await as(manager, "get", `/api/v1/reports?${range}&pageSize=1`),
    );
    // Two submitted reports; the member's draft is not the manager's to see.
    expect(all.total).toBe(2);
    expect(all.items).toHaveLength(1);
    const awaitingOrApproved = body<Listed>(
      await as(
        manager,
        "get",
        `/api/v1/reports?${range}&statuses=SUBMITTED,UNDER_REVIEW,REVIEWED`,
      ),
    );
    expect(awaitingOrApproved.items.map((item) => item.status).sort()).toEqual([
      "REVIEWED",
      "SUBMITTED",
    ]);
    const oneDay = body<Listed>(
      await as(manager, "get", "/api/v1/reports?from=2025-06-05&to=2025-06-05"),
    );
    expect(oneDay.items.map((item) => item.title)).toEqual([
      "Summary 2025-06-03",
    ]);
    const searched = body<Listed>(
      await as(
        manager,
        "get",
        `/api/v1/reports?${range}&q=summary%202025-06-04`,
      ),
    );
    expect(searched.items).toEqual([]);
    const searchedByAuthor = body<Listed>(
      await as(
        member,
        "get",
        `/api/v1/reports?${range}&q=summary%202025-06-04`,
      ),
    );
    expect(searchedByAuthor.items.map((item) => item.status)).toEqual([
      "DRAFT",
    ]);
    const otherDepartment = body<Listed>(
      await as(
        manager,
        "get",
        `/api/v1/reports?${range}&departmentId=${outsiderDepartmentId}`,
      ),
    );
    expect(otherDepartment.total).toBe(0);
    const ownOnly = body<Listed>(
      await as(outsider, "get", `/api/v1/reports?${range}`),
    );
    expect(ownOnly.total).toBe(1);
    const halfRange = await as(
      manager,
      "get",
      "/api/v1/reports?from=2025-06-01",
    );
    expect(halfRange.status).toBe(400);
    const badStatus = await as(
      manager,
      "get",
      `/api/v1/reports?${range}&statuses=NOPE`,
    );
    expect(badStatus.status).toBe(400);

    const inverted = await as(
      manager,
      "get",
      "/api/v1/reports/summary?from=2025-06-07&to=2025-06-01",
    );
    expect(inverted.status).toBe(400);
    expect(body<{ code: string }>(inverted).code).toBe("REPORT_INVALID_RANGE");
  });
});
