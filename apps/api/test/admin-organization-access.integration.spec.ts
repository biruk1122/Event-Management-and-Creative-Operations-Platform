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
interface TaskBody {
  id: string;
  departmentId: string | null;
  reportTo: { id: string } | null;
  assignees: Array<{ id: string }>;
}
interface Page<T> {
  items: T[];
  total: number;
}
interface AccessBody {
  grants: Array<{ permissionKey: string; scope: string }>;
}

function body<T>(response: request.Response): T {
  return response.body as T;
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

/**
 * An Admin is organization-wide whatever their profile department says. Each
 * case below runs for an Admin with a supported department, with no
 * department, and with a department outside the platform's supported list, to
 * prove the profile field never narrows task or report access and never adds
 * Super Admin authority.
 */
describe("Admin organization-wide access, independent of the profile department", () => {
  let database: IsolatedDatabase;
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let http: ReturnType<NestExpressApplication["getHttpServer"]>;
  let credentialHash: string;

  let production: string;
  let marketing: string;

  let superAdmin: Principal;
  let productionManager: Principal;
  let marketingManager: Principal;
  let productionMember: Principal;
  let marketingMember: Principal;
  let adminWithDepartment: Principal;
  let adminNoDepartment: Principal;
  let adminLegacyDepartment: Principal;
  let admins: Array<[string, () => Principal]>;

  beforeAll(async () => {
    database = await createIsolatedDatabase();
    process.env.DATABASE_URL = database.url;
    process.env.NODE_ENV = "test";
    process.env.AUTH_ACCESS_TOKEN_SECRET ??=
      "admin-org-access-token-secret-at-least-32-characters";
    process.env.AUTH_REFRESH_TOKEN_SECRET ??=
      "admin-org-refresh-token-secret-at-least-32-characters";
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

    const [productionDept, marketingDept, eventOffice, legacy] =
      await Promise.all(
        [
          "Production",
          "Marketing",
          "Manager / Event & Office Manager",
          "Legacy Operations",
        ].map((name) => prisma.department.create({ data: { name } })),
      );
    production = productionDept!.id;
    marketing = marketingDept!.id;

    superAdmin = await createPrincipal("sa@org-access.test", "Super Admin");
    adminWithDepartment = await createPrincipal(
      "admin-dept@org-access.test",
      "Admin",
      eventOffice!.id,
    );
    adminNoDepartment = await createPrincipal(
      "admin-none@org-access.test",
      "Admin",
    );
    adminLegacyDepartment = await createPrincipal(
      "admin-legacy@org-access.test",
      "Admin",
      legacy!.id,
    );
    productionManager = await createPrincipal(
      "prod-manager@org-access.test",
      "Department Manager",
      production,
    );
    marketingManager = await createPrincipal(
      "mkt-manager@org-access.test",
      "Department Manager",
      marketing,
    );
    productionMember = await createPrincipal(
      "prod-member@org-access.test",
      "Department Member",
      production,
    );
    marketingMember = await createPrincipal(
      "mkt-member@org-access.test",
      "Department Member",
      marketing,
    );
    admins = [
      ["with a supported department", () => adminWithDepartment],
      ["with no department", () => adminNoDepartment],
      ["with an unsupported department", () => adminLegacyDepartment],
    ];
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

  async function createTask(
    actor: Principal,
    data: Record<string, unknown>,
  ): Promise<TaskBody> {
    const response = await as(actor, "post", "/api/v1/tasks").send({
      title: `Task ${Math.random().toString(36).slice(2)}`,
      ...data,
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return body<TaskBody>(response);
  }

  it("grants the same organization-scope task and report keys to every Admin and no Super Admin key", async () => {
    const baseline = [...admins].map(async ([, principal]) => {
      const response = await as(
        principal(),
        "get",
        "/api/v1/auth/me/permissions",
      );
      expect(response.status).toBe(200);
      return body<AccessBody>(response)
        .grants.map((grant) => `${grant.permissionKey}:${grant.scope}`)
        .sort();
    });
    const [withDept, none, legacy] = await Promise.all(baseline);
    expect(none).toEqual(withDept);
    expect(legacy).toEqual(withDept);

    const keys = new Set(withDept);
    for (const key of [
      "task.create:ORGANIZATION",
      "task.read:ORGANIZATION",
      "task.assign:ORGANIZATION",
      "task.review:ORGANIZATION",
      "report.read:ORGANIZATION",
      "report.review:ORGANIZATION",
      "report.submit:ORGANIZATION",
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
    const superAdminOnly = [
      "user.read",
      "user.create",
      "user.assign_role",
      "role.read",
      "role.update",
      "settings.update",
      "audit.read",
      "department.create",
      "department.assign_manager",
      "department.assign_reporting_admin",
      "expense.approve",
    ];
    for (const key of superAdminOnly) {
      expect(
        [...keys].filter((entry) => entry.startsWith(`${key}:`)),
        key,
      ).toEqual([]);
    }
  });

  for (const variant of [0, 1, 2]) {
    describe(`an Admin ${["with a supported department", "with no department", "with an unsupported department"][variant]!}`, () => {
      const actor = () => admins[variant]![1]();

      it("sees tasks from every department, not just their own", async () => {
        const productionTask = await createTask(productionManager, {
          departmentId: production,
          assigneeId: productionMember.id,
        });
        const marketingTask = await createTask(marketingManager, {
          departmentId: marketing,
          assigneeId: marketingMember.id,
        });
        const list = await as(actor(), "get", "/api/v1/tasks?pageSize=100");
        expect(list.status).toBe(200);
        const ids = body<Page<{ id: string }>>(list).items.map((t) => t.id);
        expect(ids).toEqual(
          expect.arrayContaining([productionTask.id, marketingTask.id]),
        );
        for (const id of [productionTask.id, marketingTask.id]) {
          expect((await as(actor(), "get", `/api/v1/tasks/${id}`)).status).toBe(
            200,
          );
        }
      });

      it("assigns a task to a Department Manager and a Department Member in any department, reporting back to that Admin", async () => {
        const toManager = await createTask(actor(), {
          departmentId: production,
          assigneeId: productionManager.id,
        });
        const toMember = await createTask(actor(), {
          departmentId: marketing,
          assigneeId: marketingMember.id,
        });
        expect(toManager.assignees.map((a) => a.id)).toEqual([
          productionManager.id,
        ]);
        expect(toManager.reportTo?.id).toBe(actor().id);
        expect(toMember.assignees.map((a) => a.id)).toEqual([
          marketingMember.id,
        ]);
        expect(toMember.reportTo?.id).toBe(actor().id);
      });

      it("gets one organization-wide assignable list of managers and members, never Super Admin or Admins", async () => {
        const response = await as(
          actor(),
          "get",
          "/api/v1/tasks/assignable-people",
        );
        expect(response.status, JSON.stringify(response.body)).toBe(200);
        const items = body<{
          items: Array<{ id: string; departmentName: string; role: string }>;
        }>(response).items;
        const ids = items.map((person) => person.id);
        expect(ids).toEqual(
          expect.arrayContaining([
            productionManager.id,
            marketingManager.id,
            productionMember.id,
            marketingMember.id,
          ]),
        );
        for (const hidden of [
          superAdmin.id,
          adminWithDepartment.id,
          adminNoDepartment.id,
          adminLegacyDepartment.id,
        ]) {
          expect(ids).not.toContain(hidden);
        }
        expect(new Set(items.map((person) => person.departmentName))).toEqual(
          expect.objectContaining({}),
        );
        expect(
          items.find((person) => person.id === marketingMember.id),
        ).toMatchObject({
          departmentName: "Marketing",
          role: "DEPARTMENT_MEMBER",
        });
      });

      it("cannot assign to a Super Admin or to another Admin, and is denied every Super Admin operation", async () => {
        for (const target of [superAdmin, adminWithDepartment]) {
          if (target.id === actor().id) continue;
          const response = await as(actor(), "post", "/api/v1/tasks").send({
            title: "Not allowed",
            departmentId: production,
            assigneeId: target.id,
          });
          expect([400, 403]).toContain(response.status);
        }
        const denied = [
          await as(actor(), "get", "/api/v1/users"),
          await as(actor(), "get", "/api/v1/roles"),
          await as(actor(), "get", "/api/v1/employees"),
        ];
        expect(denied.map((response) => response.status)).toEqual([
          403, 403, 403,
        ]);
      });
    });
  }
  it("keeps the organization-wide assignable list closed to Managers and Members", async () => {
    for (const actor of [productionManager, productionMember]) {
      const response = await as(
        actor,
        "get",
        "/api/v1/tasks/assignable-people",
      );
      expect([403]).toContain(response.status);
    }
  });

  it("lists Admins for Super Admin, with their role, department and the Managers and Members, but never a Super Admin or the caller", async () => {
    const response = await as(
      superAdmin,
      "get",
      "/api/v1/tasks/assignable-people",
    );
    expect(response.status).toBe(200);
    const items = body<{
      items: Array<{ id: string; role: string; departmentName: string }>;
    }>(response).items;
    const ids = items.map((person) => person.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        adminWithDepartment.id,
        adminLegacyDepartment.id,
        productionManager.id,
        marketingMember.id,
      ]),
    );
    expect(ids).not.toContain(superAdmin.id);
    expect(items.find((p) => p.id === adminWithDepartment.id)).toMatchObject({
      role: "ADMIN",
      departmentName: "Manager / Event & Office Manager",
    });
  });

  it("lets Super Admin create a task for an Admin chosen from that list, and nobody else may", async () => {
    const list = await as(superAdmin, "get", "/api/v1/tasks/assignable-people");
    const target = body<{
      items: Array<{ id: string; role: string; departmentId: string }>;
    }>(list).items.find((person) => person.id === adminWithDepartment.id)!;
    const created = await as(superAdmin, "post", "/api/v1/tasks").send({
      title: "Quarterly coordination plan",
      departmentId: target.departmentId,
      assigneeId: target.id,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(
      body<{ assignees: Array<{ id: string }> }>(created).assignees.map(
        (person) => person.id,
      ),
    ).toEqual([adminWithDepartment.id]);

    // The same assignment is refused for an Admin and for a Manager.
    for (const actor of [adminNoDepartment, productionManager]) {
      const refused = await as(actor, "post", "/api/v1/tasks").send({
        title: "Not allowed",
        departmentId: target.departmentId,
        assigneeId: target.id,
      });
      expect([400, 403]).toContain(refused.status);
    }
  });

  it("lets a Department Manager comment on a task in their department, and no one outside it", async () => {
    const task = await createTask(adminWithDepartment, {
      departmentId: production,
      assigneeId: productionMember.id,
    });
    const own = await as(
      productionManager,
      "post",
      `/api/v1/tasks/${task.id}/comments`,
    ).send({ content: "Please share an update by Friday." });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    const other = await as(
      marketingManager,
      "post",
      `/api/v1/tasks/${task.id}/comments`,
    ).send({ content: "Not my department" });
    expect([403, 404]).toContain(other.status);
  });
});
