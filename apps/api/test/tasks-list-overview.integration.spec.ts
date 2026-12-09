import { PrismaPg } from "@prisma/adapter-pg";
import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PrismaClient } from "../src/generated/prisma/client.js";
import type {
  TaskPriority,
  TaskStatus,
} from "../src/generated/prisma/client.js";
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

/**
 * The Tasks page reads: the overview counts (`GET /tasks/summary`) and the
 * list's search and sorts, checked for every role against one known data set.
 */
const PASSWORD = "correct horse battery staple";
const DAY = 24 * 60 * 60 * 1000;

const unusedStorage: ObjectStorage = {
  createUploadGrant: () => Promise.reject(new Error("not used")),
  readObject: () => Promise.resolve(null),
  createDownloadGrant: () => Promise.reject(new Error("not used")),
  deleteObject: () => Promise.resolve(),
};

interface Principal {
  id: string;
  cookies: string[];
}

interface SummaryBody {
  total: number;
  byStatus: Record<TaskStatus, number>;
  overdue: number;
  dueThisWeek: number;
  departments: number;
}

interface ListBody {
  items: Array<{ id: string; identifier: string; title: string }>;
  total: number;
}

function setCookies(response: request.Response): string[] {
  const raw = response.headers["set-cookie"] as unknown;
  return Array.isArray(raw) ? (raw as string[]) : [];
}

describe("task list overview, search and sorts", () => {
  let database: IsolatedDatabase;
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let http: ReturnType<NestExpressApplication["getHttpServer"]>;
  let credentialHash: string;
  let production: string;
  let marketing: string;
  let superAdmin: Principal;
  let admin: Principal;
  let productionManager: Principal;
  let productionMember: Principal;
  let marketingMember: Principal;
  const titles = new Map<string, { id: string; taskNumber: number }>();

  beforeAll(async () => {
    database = await createIsolatedDatabase();
    process.env.DATABASE_URL = database.url;
    process.env.NODE_ENV = "test";
    process.env.AUTH_ACCESS_TOKEN_SECRET ??=
      "overview-access-token-secret-at-least-32-characters";
    process.env.AUTH_REFRESH_TOKEN_SECRET ??=
      "overview-refresh-token-secret-at-least-32-characters";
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

    [production, marketing] = (
      await Promise.all(
        ["Production", "Marketing"].map((name) =>
          prisma.department.create({ data: { name } }),
        ),
      )
    ).map((department) => department.id) as [string, string];

    superAdmin = await createPrincipal("sa@overview.test", "Super Admin");
    admin = await createPrincipal("admin@overview.test", "Admin", marketing);
    productionManager = await createPrincipal(
      "manager@overview.test",
      "Department Manager",
      production,
      ["Hana", "Tesfaye"],
    );
    productionMember = await createPrincipal(
      "member@overview.test",
      "Department Member",
      production,
      ["Robin", "Doer"],
    );
    marketingMember = await createPrincipal(
      "marketing@overview.test",
      "Department Member",
      marketing,
      ["Meron", "Haile"],
    );

    const now = Date.now();
    // Production: 4 tasks, 2 assigned to the member; Marketing: 3 tasks.
    await seed("Stage design concept", production, {
      status: "IN_PROGRESS",
      priority: "HIGH",
      dueAt: new Date(now - 3 * DAY),
      assignee: productionMember.id,
    });
    await seed("LED screen quotes", production, {
      status: "TODO",
      priority: "MEDIUM",
      dueAt: new Date(now + 1000 * DAY),
      assignee: productionMember.id,
    });
    await seed("Rigging safety check", production, {
      status: "UNDER_REVIEW",
      priority: "URGENT",
      dueAt: null,
      assignee: productionManager.id,
    });
    await seed("Lighting plot", production, {
      status: "COMPLETED",
      priority: "LOW",
      dueAt: new Date(now - 10 * DAY),
    });
    await seed("Press kit", marketing, {
      status: "TODO",
      priority: "HIGH",
      dueAt: new Date(now - DAY),
      assignee: marketingMember.id,
    });
    await seed("Social calendar", marketing, {
      status: "BLOCKED",
      priority: "LOW",
      dueAt: null,
    });
    await seed("Sponsor deck", marketing, {
      status: "CANCELLED",
      priority: "MEDIUM",
      dueAt: new Date(now - 5 * DAY),
    });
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
    name?: [string, string],
  ): Promise<Principal> {
    const role = await prisma.role.findUniqueOrThrow({
      where: { name: roleName },
    });
    const user = await prisma.user.create({
      data: {
        email,
        ...(name ? { firstName: name[0], lastName: name[1] } : {}),
        ...(departmentId ? { departmentId } : {}),
        credential: { create: { passwordHash: credentialHash } },
        roleAssignment: { create: { roleId: role.id } },
      },
    });
    const response = await request(http)
      .post("/api/v1/auth/login")
      .send({ email, password: PASSWORD });
    expect(response.status).toBe(200);
    return { id: user.id, cookies: setCookies(response) };
  }

  async function seed(
    title: string,
    departmentId: string,
    input: {
      status: TaskStatus;
      priority: TaskPriority;
      dueAt: Date | null;
      assignee?: string;
    },
  ) {
    const task = await prisma.task.create({
      data: {
        title,
        departmentId,
        status: input.status,
        priority: input.priority,
        dueAt: input.dueAt,
        createdById: superAdmin.id,
        reportToId: superAdmin.id,
        ...(input.status === "COMPLETED" ? { completedAt: new Date() } : {}),
        ...(input.assignee
          ? {
              assignments: {
                create: { userId: input.assignee, assignedById: superAdmin.id },
              },
            }
          : {}),
      },
    });
    titles.set(title, { id: task.id, taskNumber: task.taskNumber });
  }

  function get(principal: Principal, path: string) {
    return request(http).get(path).set("Cookie", principal.cookies);
  }

  async function summary(principal: Principal, query = "") {
    const response = await get(principal, `/api/v1/tasks/summary${query}`);
    expect(response.status).toBe(200);
    return response.body as SummaryBody;
  }

  async function list(principal: Principal, query: string) {
    const response = await get(principal, `/api/v1/tasks?${query}`);
    expect(response.status).toBe(200);
    return response.body as ListBody;
  }

  it("counts every task for Super Admin and Admin, by status, overdue and department", async () => {
    for (const principal of [superAdmin, admin]) {
      const body = await summary(principal);
      expect(body).toMatchObject({
        total: 7,
        byStatus: {
          TODO: 2,
          IN_PROGRESS: 1,
          UNDER_REVIEW: 1,
          BLOCKED: 1,
          COMPLETED: 1,
          CANCELLED: 1,
        },
        // Open and past due: Stage design and Press kit; completed and
        // cancelled work is never overdue.
        overdue: 2,
        departments: 2,
      });
      // Nothing is due between now and the end of this week in the data set.
      expect(body.dueThisWeek).toBe(0);
    }
  });

  it("narrows the counts to one department when asked", async () => {
    const body = await summary(superAdmin, `?departmentId=${marketing}`);
    expect(body).toMatchObject({ total: 3, overdue: 1, departments: 1 });
  });

  it("counts only the Department Manager's own department", async () => {
    const body = await summary(productionManager);
    expect(body).toMatchObject({
      total: 4,
      byStatus: { TODO: 1, IN_PROGRESS: 1, UNDER_REVIEW: 1, COMPLETED: 1 },
      overdue: 1,
      departments: 1,
    });
    const listed = await list(productionManager, "pageSize=100");
    expect(listed.items.map((task) => task.title).sort()).toEqual([
      "LED screen quotes",
      "Lighting plot",
      "Rigging safety check",
      "Stage design concept",
    ]);
  });

  it("counts and lists only the Department Member's own assigned tasks", async () => {
    const body = await summary(productionMember);
    expect(body).toMatchObject({
      total: 2,
      byStatus: { TODO: 1, IN_PROGRESS: 1 },
      overdue: 1,
    });
    const listed = await list(productionMember, "pageSize=100");
    expect(listed.items.map((task) => task.title).sort()).toEqual([
      "LED screen quotes",
      "Stage design concept",
    ]);
    const other = await summary(marketingMember);
    expect(other.total).toBe(1);
  });

  it("lists every task for Super Admin and Admin", async () => {
    for (const principal of [superAdmin, admin]) {
      const listed = await list(principal, "pageSize=100");
      expect(listed.total).toBe(7);
    }
  });

  it("requires task.read for the counts", async () => {
    const response = await request(http).get("/api/v1/tasks/summary");
    expect(response.status).toBe(401);
  });

  it("finds a task by its TSK identifier, with or without the prefix", async () => {
    const target = titles.get("Press kit")!;
    const identifier = `TSK-${String(target.taskNumber).padStart(3, "0")}`;
    for (const search of [identifier, String(target.taskNumber)]) {
      const listed = await list(
        superAdmin,
        `search=${encodeURIComponent(search)}&pageSize=100`,
      );
      expect(listed.items.map((task) => task.id)).toContain(target.id);
    }
  });

  it("finds tasks by an assignee's name, and still only within the caller's reach", async () => {
    const byName = await list(superAdmin, "search=Robin%20Doer&pageSize=100");
    expect(byName.items.map((task) => task.title).sort()).toEqual([
      "LED screen quotes",
      "Stage design concept",
    ]);
    const byFirstName = await list(superAdmin, "search=meron&pageSize=100");
    expect(byFirstName.items.map((task) => task.title)).toEqual(["Press kit"]);
    // The marketing member's task is out of the production manager's reach.
    const outOfReach = await list(
      productionManager,
      "search=meron&pageSize=100",
    );
    expect(outOfReach.total).toBe(0);
  });

  it("sorts by priority (urgent first, then deadline) and by newest", async () => {
    const byPriority = await list(superAdmin, "sort=PRIORITY&pageSize=100");
    expect(byPriority.items.map((task) => task.title)).toEqual([
      "Rigging safety check",
      "Stage design concept",
      "Press kit",
      "Sponsor deck",
      "LED screen quotes",
      "Lighting plot",
      "Social calendar",
    ]);
    const newest = await list(superAdmin, "sort=CREATED&pageSize=100");
    expect(newest.items[0]?.title).toBe("Sponsor deck");
    expect(newest.items.at(-1)?.title).toBe("Stage design concept");
  });
});
