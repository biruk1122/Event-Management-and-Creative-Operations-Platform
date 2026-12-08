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

/**
 * The reporting chain across all four roles: a draft is its author's alone,
 * submission hands it to the chosen reviewer, a return gives it back, and a
 * resubmission reaches the reviewer again with the review history kept.
 */

const PASSWORD = "correct horse battery staple";
const RANGE = "from=2025-03-01&to=2025-03-31";

interface Principal {
  id: string;
  cookies: string[];
  csrfToken: string;
}
interface ReportBody {
  id: string;
  status: string;
  reportToId: string | null;
  reviews: { outcome: string; reviewerId: string }[];
}
interface Listed {
  total: number;
  items: { id: string; status: string }[];
}
interface Summary {
  submitted: { current: number };
  awaitingReview: { current: number };
  pipeline: { draft: number; awaitingReview: number };
}

function body<T>(response: request.Response): T {
  return response.body as T;
}
function cookies(response: request.Response): string[] {
  const value: unknown = response.headers["set-cookie"];
  return Array.isArray(value) ? (value as string[]) : [];
}

describe("report review workflow", () => {
  let database: IsolatedDatabase;
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let http: ReturnType<NestExpressApplication["getHttpServer"]>;
  let member: Principal;
  let manager: Principal;
  let admin: Principal;
  let otherAdmin: Principal;
  let superAdmin: Principal;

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
      .useValue({})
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
    async function principal(
      email: string,
      roleName: string,
      departmentId?: string,
    ): Promise<Principal> {
      const role = await prisma.role.findUniqueOrThrow({
        where: { name: roleName },
      });
      const user = await prisma.user.create({
        data: {
          email,
          ...(departmentId ? { departmentId } : {}),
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
    member = await principal(
      "member@workflow.test",
      "Department Member",
      department.id,
    );
    manager = await principal(
      "manager@workflow.test",
      "Department Manager",
      department.id,
    );
    admin = await principal("admin@workflow.test", "Admin");
    otherAdmin = await principal("admin2@workflow.test", "Admin");
    superAdmin = await principal("super@workflow.test", "Super Admin");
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

  /** A complete daily report: saving it is not submitting it. */
  async function draft(
    author: Principal,
    title: string,
    day = "2025-03-10",
  ): Promise<string> {
    const created = await as(author, "post", "/api/v1/reports").send({
      type: "DAILY",
      title,
      periodStart: day,
      periodEnd: day,
      problemsEncountered: "None",
      nextDayPlan: "Carry on",
    });
    expect(created.status).toBe(201);
    expect(body<ReportBody>(created).status).toBe("DRAFT");
    // Backdate the draft so the March range covers it.
    const { id } = body<ReportBody>(created);
    await prisma.report.update({
      where: { id },
      data: { createdAt: new Date(`${day}T06:00:00.000Z`) },
    });
    return id;
  }

  async function submit(author: Principal, id: string, reportToId: string) {
    const submitted = await as(
      author,
      "post",
      `/api/v1/reports/${id}/submit`,
    ).send({ reportToId });
    expect(submitted.status).toBe(200);
    await prisma.report.update({
      where: { id },
      data: { submittedAt: new Date("2025-03-10T18:00:00.000Z") },
    });
    return body<ReportBody>(submitted);
  }

  const read = async (viewer: Principal, id: string) =>
    (await as(viewer, "get", `/api/v1/reports/${id}`)).status;
  const listed = async (viewer: Principal, query = RANGE) =>
    body<Listed>(await as(viewer, "get", `/api/v1/reports?${query}`)).items.map(
      (item) => item.id,
    );
  const summary = async (viewer: Principal) =>
    body<Summary>(await as(viewer, "get", `/api/v1/reports/summary?${RANGE}`));

  it("keeps each draft to its author and hands it to the chosen reviewer on submit", async () => {
    // 1. A Member's draft: only the Member sees it, in detail, lists and counts.
    const memberReport = await draft(member, "Member daily");
    expect(await read(member, memberReport)).toBe(200);
    for (const viewer of [manager, admin, otherAdmin, superAdmin]) {
      expect(await read(viewer, memberReport)).toBe(403);
      expect(await listed(viewer)).not.toContain(memberReport);
      expect((await summary(viewer)).pipeline.draft).toBe(0);
    }
    expect(await listed(member)).toContain(memberReport);
    expect((await summary(member)).pipeline.draft).toBe(1);
    // Nobody can review or start reviewing a draft they cannot read.
    expect(
      (
        await as(
          superAdmin,
          "post",
          `/api/v1/reports/${memberReport}/reviews`,
        ).send({
          outcome: "REVIEWED",
        })
      ).status,
    ).toBe(403);

    // The server validates the reviewer: a Member may not skip to Super Admin.
    const skipped = await as(
      member,
      "post",
      `/api/v1/reports/${memberReport}/submit`,
    ).send({ reportToId: superAdmin.id });
    expect(skipped.status).toBe(400);
    expect(body<{ code: string }>(skipped).code).toBe(
      "REPORT_RECIPIENT_INVALID",
    );

    // 2. Submitted to an Admin: that Admin sees it in the list, the review
    // inbox and the awaiting-review counts; another Admin does not.
    const sent = await submit(member, memberReport, admin.id);
    expect(sent).toMatchObject({ status: "SUBMITTED", reportToId: admin.id });
    expect(await read(admin, memberReport)).toBe(200);
    expect(await listed(admin, `${RANGE}&toMe=true`)).toEqual([memberReport]);
    expect((await summary(admin)).pipeline.awaitingReview).toBe(1);
    expect(await read(otherAdmin, memberReport)).toBe(403);
    expect(await listed(otherAdmin)).not.toContain(memberReport);
    // Reports follow the chain: sent to an Admin, it is neither the
    // member's manager's nor Super Admin's.
    for (const viewer of [manager, superAdmin]) {
      expect(await read(viewer, memberReport)).toBe(403);
      expect(await listed(viewer)).not.toContain(memberReport);
    }
    // Only the addressed reviewer (or Super Admin) decides.
    expect(
      (
        await as(
          otherAdmin,
          "post",
          `/api/v1/reports/${memberReport}/reviews`,
        ).send({
          outcome: "REVIEWED",
        })
      ).status,
    ).toBe(403);

    // 3. A Department Manager's report reaches an Admin only once submitted.
    const managerReport = await draft(manager, "Manager daily");
    expect(await read(admin, managerReport)).toBe(403);
    const managerToMember = await as(
      manager,
      "post",
      `/api/v1/reports/${managerReport}/submit`,
    ).send({ reportToId: member.id });
    expect(body<{ code: string }>(managerToMember).code).toBe(
      "REPORT_RECIPIENT_INVALID",
    );
    await submit(manager, managerReport, admin.id);
    expect(await read(admin, managerReport)).toBe(200);
    expect(await read(superAdmin, managerReport)).toBe(403);
    expect((await listed(admin, `${RANGE}&toMe=true`)).sort()).toEqual(
      [memberReport, managerReport].sort(),
    );

    // 4. An Admin's report reaches Super Admin only once submitted.
    const adminReport = await draft(admin, "Admin daily");
    expect(await read(superAdmin, adminReport)).toBe(403);
    expect((await summary(superAdmin)).pipeline.draft).toBe(0);
    const adminToManager = await as(
      admin,
      "post",
      `/api/v1/reports/${adminReport}/submit`,
    ).send({ reportToId: manager.id });
    expect(body<{ code: string }>(adminToManager).code).toBe(
      "REPORT_RECIPIENT_INVALID",
    );
    await submit(admin, adminReport, superAdmin.id);
    expect(await read(superAdmin, adminReport)).toBe(200);
    expect(await listed(superAdmin, `${RANGE}&toMe=true`)).toEqual([
      adminReport,
    ]);
    // Super Admin's whole page is what Admins sent them: one report.
    expect(await listed(superAdmin)).toEqual([adminReport]);
    expect((await summary(superAdmin)).submitted.current).toBe(1);
    // Admin: their own report plus the two sent to them.
    expect((await summary(admin)).submitted.current).toBe(3);
    // Manager: their own report only (the member's went to an Admin).
    expect((await summary(manager)).submitted.current).toBe(1);
    // "Awaiting review" counts what waits for the viewer's own decision: the
    // Admin's own pending report is listed but is Super Admin's to decide.
    const awaiting = async (viewer: Principal) => {
      const result = await summary(viewer);
      return [result.awaitingReview.current, result.pipeline.awaitingReview];
    };
    expect(await awaiting(superAdmin)).toEqual([1, 1]);
    expect(await awaiting(admin)).toEqual([2, 2]);
    expect(await awaiting(manager)).toEqual([0, 0]);
    // A Member reviews nothing: their own pending report still counts.
    expect(await awaiting(member)).toEqual([1, 1]);

    // Super Admin receives reports and never writes one.
    const superAdminDraft = await as(
      superAdmin,
      "post",
      "/api/v1/reports",
    ).send({
      type: "DAILY",
      title: "Super Admin daily",
      periodStart: "2025-03-10",
      periodEnd: "2025-03-10",
    });
    expect(superAdminDraft.status).toBe(403);

    // 5. Super Admin still sees no one's draft.
    const laterDraft = await draft(
      manager,
      "Manager second daily",
      "2025-03-11",
    );
    expect(await read(superAdmin, laterDraft)).toBe(403);
    expect(await listed(superAdmin)).not.toContain(laterDraft);

    // 6. Returned: the author can see and revise it; revising makes it a
    // draft again, out of the reviewer's reach.
    const returned = await as(
      admin,
      "post",
      `/api/v1/reports/${memberReport}/reviews`,
    ).send({ outcome: "CHANGES_REQUESTED", note: "Add the venue" });
    expect(body<ReportBody>(returned).status).toBe("CHANGES_REQUESTED");
    expect(await read(member, memberReport)).toBe(200);
    expect(await read(admin, memberReport)).toBe(200);
    const revised = await as(
      member,
      "patch",
      `/api/v1/reports/${memberReport}`,
    ).send({ nextDayPlan: "Carry on at the venue" });
    expect(revised.status).toBe(200);
    expect(body<ReportBody>(revised).status).toBe("DRAFT");
    expect(await read(admin, memberReport)).toBe(403);
    expect(await listed(admin)).not.toContain(memberReport);

    // 7. Resubmitted: back to the reviewer, with the review history kept.
    const again = await submit(member, memberReport, admin.id);
    expect(again).toMatchObject({ status: "SUBMITTED", reportToId: admin.id });
    const history = body<ReportBody>(
      await as(admin, "get", `/api/v1/reports/${memberReport}`),
    );
    expect(history.reviews).toEqual([
      expect.objectContaining({
        outcome: "CHANGES_REQUESTED",
        reviewerId: admin.id,
      }),
    ]);
    expect(
      await prisma.auditRecord.count({
        where: { action: "report.submitted", resourceId: memberReport },
      }),
    ).toBe(2);

    // An Admin consolidates only the reviewed manager reports sent to them.
    const approved = await as(
      admin,
      "post",
      `/api/v1/reports/${managerReport}/reviews`,
    ).send({ outcome: "REVIEWED" });
    expect(body<ReportBody>(approved).status).toBe("REVIEWED");
    const consolidate = (author: Principal, day: string) =>
      as(author, "post", "/api/v1/reports").send({
        type: "DAILY",
        title: `Consolidated ${day}`,
        periodStart: day,
        periodEnd: day,
        sourceReportIds: [managerReport],
      });
    const foreign = await consolidate(otherAdmin, "2025-03-12");
    expect(foreign.status).toBe(400);
    expect(body<{ code: string }>(foreign).code).toBe("REPORT_SOURCE_INVALID");
    expect((await consolidate(admin, "2025-03-12")).status).toBe(201);

    // 8. Counts follow the same rules: the manager's open draft is counted
    // for the manager only.
    expect((await summary(manager)).pipeline.draft).toBe(1);
    expect((await summary(admin)).pipeline.draft).toBe(0);
    expect((await summary(superAdmin)).pipeline.draft).toBe(0);
  });
});
