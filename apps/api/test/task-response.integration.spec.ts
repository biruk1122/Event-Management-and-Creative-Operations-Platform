import { PrismaPg } from "@prisma/adapter-pg";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PrismaClient } from "../src/generated/prisma/client.js";
import { seedRbac } from "../src/rbac/seed-rbac.js";
import { FILE_SCANNER } from "../src/file-management/file-scanner.js";
import {
  FILE_OBJECT_STORAGE,
  type ObjectStorage,
} from "../src/file-management/storage/object-storage.js";
import {
  createIsolatedDatabase,
  type IsolatedDatabase,
} from "./support/database.js";

const PASSWORD = "correct horse battery staple";

const unusedStorage: ObjectStorage = {
  createUploadGrant: () => Promise.reject(new Error("not used")),
  readObject: () => Promise.resolve(null),
  createDownloadGrant: () => Promise.reject(new Error("not used")),
  deleteObject: () => Promise.resolve(),
};

interface Principal {
  id: string;
  email: string;
  cookies: string[];
  csrfToken: string;
}

function setCookies(response: request.Response): string[] {
  const raw = response.headers["set-cookie"] as unknown;
  return Array.isArray(raw) ? (raw as string[]) : [];
}
function cookieValue(cookies: string[], name: string): string {
  const cookie = cookies.find((entry) => entry.startsWith(`${name}=`));
  const value = cookie?.slice(name.length + 1).split(";")[0];
  if (!value) throw new Error(`cookie ${name} not present`);
  return value;
}

async function eventually<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
): Promise<T> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline)
      throw new Error(
        `condition not reached; last value: ${JSON.stringify(value)}`,
      );
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

describe("task response loop: accept, completion note and date, assigner notifications", () => {
  let database: IsolatedDatabase;
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let http: ReturnType<NestExpressApplication["getHttpServer"]>;
  let credentialHash: string;
  let production: string;
  let marketing: string;
  let admin: Principal;
  let otherAdmin: Principal;
  let productionManager: Principal;
  let productionMember: Principal;
  let marketingMember: Principal;

  beforeAll(async () => {
    database = await createIsolatedDatabase();
    process.env.DATABASE_URL = database.url;
    process.env.NODE_ENV = "test";
    process.env.AUTH_ACCESS_TOKEN_SECRET ??=
      "task-response-access-token-secret-at-least-32-characters";
    process.env.AUTH_REFRESH_TOKEN_SECRET ??=
      "task-response-refresh-token-secret-at-least-32-characters";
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
    const [{ Test }, appModule, appSetup, hasherModule] = await Promise.all([
      import("@nestjs/testing"),
      import("../src/app.module.js"),
      import("../src/app.setup.js"),
      import("../src/auth/domain/password-hasher.js"),
    ]);
    credentialHash = await new hasherModule.PasswordHasher().hash(PASSWORD);
    const moduleRef = await Test.createTestingModule({
      imports: [appModule.AppModule],
    })
      .overrideProvider(FILE_OBJECT_STORAGE)
      .useValue(unusedStorage)
      .overrideProvider(FILE_SCANNER)
      .useValue({ scan: () => Promise.resolve("clean") })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    appSetup.configureApplication(app);
    await app.init();
    http = app.getHttpServer();
    const [p, m] = await Promise.all(
      ["Production", "Marketing"].map((name) =>
        prisma.department.create({ data: { name } }),
      ),
    );
    production = p!.id;
    marketing = m!.id;
    admin = await createPrincipal("admin@response.test", "Admin", marketing);
    otherAdmin = await createPrincipal("admin2@response.test", "Admin");
    productionManager = await createPrincipal(
      "manager@response.test",
      "Department Manager",
      production,
    );
    productionMember = await createPrincipal(
      "member@response.test",
      "Department Member",
      production,
    );
    marketingMember = await createPrincipal(
      "mkt@response.test",
      "Department Member",
      marketing,
    );
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await database?.drop();
  });

  async function createPrincipal(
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
        credential: { create: { passwordHash: credentialHash } },
        roleAssignment: { create: { roleId: role.id } },
      },
    });
    const response = await request(http)
      .post("/api/v1/auth/login")
      .send({ email, password: PASSWORD });
    expect(response.status).toBe(200);
    const cookies = setCookies(response);
    return {
      id: user.id,
      email,
      cookies,
      csrfToken: cookieValue(cookies, "csrf_token"),
    };
  }

  function as(
    principal: Principal,
    method: "get" | "post" | "put" | "patch" | "delete",
    path: string,
  ) {
    const call = request(http)[method](path).set("Cookie", principal.cookies);
    return method === "get"
      ? call
      : call.set("x-csrf-token", principal.csrfToken);
  }

  async function newTask(): Promise<string> {
    const response = await as(admin, "post", "/api/v1/tasks").send({
      title: `Task ${Math.random().toString(36).slice(2)}`,
      departmentId: production,
      assigneeId: productionMember.id,
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return (response.body as { id: string }).id;
  }

  const notificationsFor = (userId: string, taskId: string, type: string) =>
    prisma.notification.findMany({
      where: { recipientUserId: userId, taskId, type: type as never },
    });

  it("records acceptance once and tells the assigner exactly once, never the assignee", async () => {
    const taskId = await newTask();
    for (const outsider of [marketingMember, productionManager, otherAdmin]) {
      expect([403, 404]).toContain(
        (await as(outsider, "post", `/api/v1/tasks/${taskId}/accept`)).status,
      );
    }
    const first = await as(
      productionMember,
      "post",
      `/api/v1/tasks/${taskId}/accept`,
    );
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const acceptedAt = (
      first.body as { assignees: Array<{ acceptedAt: string | null }> }
    ).assignees[0]!.acceptedAt;
    expect(acceptedAt).not.toBeNull();
    // The admin is both the assigner and the reviewer: still one notification.
    await eventually(
      () => notificationsFor(admin.id, taskId, "TASK_ACCEPTED"),
      (rows) => rows.length >= 1,
    );
    const again = await as(
      productionMember,
      "post",
      `/api/v1/tasks/${taskId}/accept`,
    );
    expect(again.status).toBe(200);
    expect(
      (again.body as { assignees: Array<{ acceptedAt: string | null }> })
        .assignees[0]!.acceptedAt,
    ).toBe(acceptedAt);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(
      await notificationsFor(admin.id, taskId, "TASK_ACCEPTED"),
    ).toHaveLength(1);
    expect(
      await notificationsFor(productionMember.id, taskId, "TASK_ACCEPTED"),
    ).toHaveLength(0);
    expect(
      await prisma.taskActivity.count({ where: { taskId, type: "ACCEPTED" } }),
    ).toBe(1);
  });

  it("treats starting work as acceptance and notifies the assigner", async () => {
    const taskId = await newTask();
    const started = await as(
      productionMember,
      "post",
      `/api/v1/tasks/${taskId}/transition`,
    ).send({ status: "IN_PROGRESS" });
    expect(started.status).toBe(200);
    expect(
      (started.body as { assignees: Array<{ acceptedAt: string | null }> })
        .assignees[0]!.acceptedAt,
    ).not.toBeNull();
    await eventually(
      () => notificationsFor(admin.id, taskId, "TASK_STARTED"),
      (rows) => rows.length === 1,
    );
  });

  it("notifies the right side of a comment and never the commenter", async () => {
    const taskId = await newTask();
    const byAssignee = await as(
      productionMember,
      "post",
      `/api/v1/tasks/${taskId}/comments`,
    ).send({ content: "Started the draft." });
    expect(byAssignee.status).toBe(201);
    await eventually(
      () => notificationsFor(admin.id, taskId, "TASK_COMMENTED"),
      (rows) => rows.length === 1,
    );
    expect(
      await notificationsFor(productionMember.id, taskId, "TASK_COMMENTED"),
    ).toHaveLength(0);

    const byAdmin = await as(
      admin,
      "post",
      `/api/v1/tasks/${taskId}/comments`,
    ).send({ content: "Thanks, please add the budget." });
    expect(byAdmin.status).toBe(201);
    await eventually(
      () => notificationsFor(productionMember.id, taskId, "TASK_COMMENTED"),
      (rows) => rows.length === 1,
    );
    // The admin commented last, so still only the assignee comment reached them.
    expect(
      await notificationsFor(admin.id, taskId, "TASK_COMMENTED"),
    ).toHaveLength(1);
  });

  it("lets a recipient mute the new task notification types", async () => {
    const mute = await as(
      admin,
      "put",
      "/api/v1/notifications/preferences/TASK_COMMENTED",
    );
    expect(mute.status, JSON.stringify(mute.body)).toBeLessThan(300);
    const taskId = await newTask();
    await as(productionMember, "post", `/api/v1/tasks/${taskId}/comments`).send(
      { content: "Muted for admin." },
    );
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(
      await notificationsFor(admin.id, taskId, "TASK_COMMENTED"),
    ).toHaveLength(0);
    await as(
      admin,
      "delete",
      "/api/v1/notifications/preferences/TASK_COMMENTED",
    );
    // Assignment and review notifications stay non-mutable.
    expect(
      (
        await as(
          admin,
          "put",
          "/api/v1/notifications/preferences/TASK_ASSIGNED",
        )
      ).status,
    ).toBeGreaterThanOrEqual(400);
  });

  it("notifies only at the 50% and 100% progress milestones", async () => {
    const taskId = await newTask();
    const items: string[] = [];
    for (const description of ["Outline", "Draft"]) {
      const created = await as(
        admin,
        "post",
        `/api/v1/tasks/${taskId}/checklist-items`,
      ).send({ description });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      items.push((created.body as { id: string }).id);
    }
    await as(
      productionMember,
      "post",
      `/api/v1/tasks/${taskId}/transition`,
    ).send({ status: "IN_PROGRESS" });
    const toggle = (id: string, completed: boolean) =>
      as(
        productionMember,
        "patch",
        `/api/v1/tasks/${taskId}/checklist-items/${id}/completion`,
      ).send({ completed });
    expect((await toggle(items[0]!, true)).status).toBe(200); // 50%
    await eventually(
      () => notificationsFor(admin.id, taskId, "TASK_PROGRESS_UPDATED"),
      (rows) => rows.length === 1,
    );
    expect((await toggle(items[0]!, false)).status).toBe(200); // back to 0%: silent
    expect((await toggle(items[0]!, true)).status).toBe(200); // 50% again
    expect((await toggle(items[1]!, true)).status).toBe(200); // 100%
    await eventually(
      () => notificationsFor(admin.id, taskId, "TASK_PROGRESS_UPDATED"),
      (rows) => rows.length >= 3,
    );
    expect(
      await notificationsFor(
        productionMember.id,
        taskId,
        "TASK_PROGRESS_UPDATED",
      ),
    ).toHaveLength(0);
  });

  it("saves the completion note on submit, sets the date on approval and clears it when reopened", async () => {
    const taskId = await newTask();
    await as(
      productionMember,
      "post",
      `/api/v1/tasks/${taskId}/transition`,
    ).send({ status: "IN_PROGRESS" });
    expect(
      (
        await as(
          productionMember,
          "post",
          `/api/v1/tasks/${taskId}/submit`,
        ).send({ completionNote: "x".repeat(5001) })
      ).status,
    ).toBe(400);
    const submitted = await as(
      productionMember,
      "post",
      `/api/v1/tasks/${taskId}/submit`,
    ).send({ completionNote: "  Final poster delivered.  " });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect(submitted.body).toMatchObject({
      status: "UNDER_REVIEW",
      completionNote: "Final poster delivered.",
      completedAt: null,
    });

    const reopened = await as(
      admin,
      "post",
      `/api/v1/tasks/${taskId}/reviews`,
    ).send({ outcome: "CHANGES_REQUESTED", note: "Add the logo." });
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(201);
    expect(
      (await as(admin, "get", `/api/v1/tasks/${taskId}`)).body,
    ).toMatchObject({ status: "IN_PROGRESS", completedAt: null });

    await as(productionMember, "post", `/api/v1/tasks/${taskId}/submit`).send(
      {},
    );
    const approved = await as(
      admin,
      "post",
      `/api/v1/tasks/${taskId}/reviews`,
    ).send({ outcome: "APPROVED" });
    expect(approved.status).toBe(201);
    const done = (await as(admin, "get", `/api/v1/tasks/${taskId}`)).body as {
      status: string;
      completedAt: string | null;
    };
    expect(done.status).toBe("COMPLETED");
    expect(done.completedAt).not.toBeNull();
    // Another Admin cannot approve it, so completion stays with the assigner.
    const other = await newTask();
    await as(
      productionMember,
      "post",
      `/api/v1/tasks/${other}/transition`,
    ).send({ status: "IN_PROGRESS" });
    await as(productionMember, "post", `/api/v1/tasks/${other}/submit`).send(
      {},
    );
    expect(
      (
        await as(otherAdmin, "post", `/api/v1/tasks/${other}/reviews`).send({
          outcome: "APPROVED",
        })
      ).status,
    ).toBe(403);
  });

  it("leaves tasks that were never accepted or completed with empty values", async () => {
    const taskId = await newTask();
    expect(
      (await as(admin, "get", `/api/v1/tasks/${taskId}`)).body,
    ).toMatchObject({
      completedAt: null,
      completionNote: null,
      assignees: [{ acceptedAt: null }],
    });
  });
});
